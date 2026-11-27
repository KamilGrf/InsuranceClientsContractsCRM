# Программа: АИС учёта клиентов и договоров страховой компании

Исходный код проекта. Документация лежит рядом, в папке [../docs](../docs/README.md). Все пути вида `src/…`, `scripts/…`, `tests/…` в документации отсчитываются от этой папки (`program/`).

## Быстрый старт

Нужен Node.js 20 или новее (проверено на 24). Docker и отдельная установка PostgreSQL не требуются: по умолчанию используется встроенный PostgreSQL (PGlite) с хранением в папке `data/`.

```bash
cd program
npm install
npm run seed      # демо-данные: 4 пользователя, 24 клиента, 48 договоров
npm start         # http://localhost:3000
npm test          # 41 автотест
```

- Веб-интерфейс: `http://localhost:3000/`
- Документация API (Swagger UI): `http://localhost:3000/api/docs`
- Демо-учётки (логины и пароли) лежат в `scripts/seed.js`, константа `DEMO_USERS`. Роли: admin, head (руководитель), manager1 и manager2 (менеджеры). Только для локальной работы.
- Настройки — в файле `.env` (образец: `.env.example`). Без `.env` всё работает с настройками по умолчанию.

Реальный PostgreSQL: запустите Docker Desktop, выполните `docker compose up -d`, задайте `DATABASE_URL` в `.env` (см. `.env.example`), затем `npm run migrate`.

## Структура


| Путь | Назначение |
|---|---|
| `src/server.js`, `src/app.js` | запуск и сборка Express-приложения |
| `src/routes/` | REST-маршруты (auth, users, clients, contracts, inquiries, notifications, reports, misc) |
| `src/services/` | бизнес-логика: напоминания и истечение договоров, проверки доступа |
| `src/db/` | подключение к БД (PGlite или PostgreSQL) и миграции |
| `migrations/` | SQL-миграции схемы |
| `src/openapi.js` | описание API для Swagger UI |
| `public/` | веб-интерфейс (HTML, CSS, JS без сборки) |
| `tests/` | автотесты (`node:test` + supertest) |
| `scripts/` | миграции, демо-данные, создание администратора |
