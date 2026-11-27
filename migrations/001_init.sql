-- Initial schema: users, clients, dictionaries, contracts, payments, inquiries, notifications, audit.

CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  login         TEXT NOT NULL UNIQUE,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'head')),
  password_hash TEXT NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE clients (
  id            SERIAL PRIMARY KEY,
  type          TEXT NOT NULL CHECK (type IN ('person', 'company')),
  name          TEXT NOT NULL,
  birth_date    DATE,
  inn           TEXT,
  phone         TEXT,
  email         TEXT,
  address       TEXT,
  notes         TEXT,
  consent_pd_at TIMESTAMPTZ,
  manager_id    INTEGER NOT NULL REFERENCES users (id),
  archived      BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (type <> 'company' OR inn IS NOT NULL)
);
CREATE INDEX clients_manager_idx ON clients (manager_id);
CREATE INDEX clients_name_idx ON clients (lower(name));

CREATE TABLE insurance_types (
  id     SERIAL PRIMARY KEY,
  code   TEXT NOT NULL UNIQUE,
  name   TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE SEQUENCE contract_number_seq START 1;

CREATE TABLE contracts (
  id                   SERIAL PRIMARY KEY,
  number               TEXT NOT NULL UNIQUE,
  client_id            INTEGER NOT NULL REFERENCES clients (id),
  insurance_type_id    INTEGER NOT NULL REFERENCES insurance_types (id),
  manager_id           INTEGER NOT NULL REFERENCES users (id),
  status               TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('draft', 'active', 'expired', 'terminated')),
  start_date           DATE NOT NULL,
  end_date             DATE NOT NULL,
  premium              NUMERIC(12, 2) NOT NULL CHECK (premium >= 0),
  sum_insured          NUMERIC(14, 2) NOT NULL CHECK (sum_insured >= 0),
  insured_object       JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_contract_id INTEGER REFERENCES contracts (id),
  terminated_at        DATE,
  termination_reason   TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date > start_date)
);
CREATE INDEX contracts_client_idx ON contracts (client_id);
CREATE INDEX contracts_end_idx ON contracts (end_date) WHERE status = 'active';
CREATE INDEX contracts_manager_idx ON contracts (manager_id);

CREATE TABLE payments (
  id          SERIAL PRIMARY KEY,
  contract_id INTEGER NOT NULL REFERENCES contracts (id) ON DELETE CASCADE,
  due_date    DATE NOT NULL,
  amount      NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  paid_at     DATE
);
CREATE INDEX payments_contract_idx ON payments (contract_id);

CREATE TABLE inquiries (
  id          SERIAL PRIMARY KEY,
  client_id   INTEGER NOT NULL REFERENCES clients (id),
  contract_id INTEGER REFERENCES contracts (id),
  type        TEXT NOT NULL CHECK (type IN ('question', 'renewal', 'claim', 'complaint')),
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_progress', 'resolved', 'rejected')),
  subject     TEXT NOT NULL,
  description TEXT,
  assignee_id INTEGER NOT NULL REFERENCES users (id),
  created_by  INTEGER NOT NULL REFERENCES users (id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ
);
CREATE INDEX inquiries_client_idx ON inquiries (client_id);
CREATE INDEX inquiries_assignee_idx ON inquiries (assignee_id);

CREATE TABLE inquiry_comments (
  id         SERIAL PRIMARY KEY,
  inquiry_id INTEGER NOT NULL REFERENCES inquiries (id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users (id),
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notifications (
  id            SERIAL PRIMARY KEY,
  contract_id   INTEGER NOT NULL REFERENCES contracts (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,
  recipient     TEXT NOT NULL CHECK (recipient IN ('client', 'manager')),
  channel       TEXT NOT NULL CHECK (channel IN ('inapp', 'email', 'log')),
  user_id       INTEGER REFERENCES users (id),
  scheduled_for DATE NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  error         TEXT,
  sent_at       TIMESTAMPTZ,
  read_at       TIMESTAMPTZ,
  message       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (contract_id, kind, recipient)
);
CREATE INDEX notifications_user_idx ON notifications (user_id, read_at);

CREATE TABLE audit_log (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INTEGER REFERENCES users (id),
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  INTEGER,
  details    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_log (entity, entity_id);

INSERT INTO insurance_types (code, name) VALUES
  ('OSAGO', 'ОСАГО'),
  ('KASKO', 'КАСКО'),
  ('DMS', 'Добровольное медицинское страхование'),
  ('PROPERTY', 'Страхование имущества'),
  ('LIFE', 'Страхование жизни'),
  ('TRAVEL', 'Страхование путешествий');
