// DOM helpers. All dynamic text goes through textContent, never innerHTML.
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const LABELS = {
  status: { draft: 'Черновик', active: 'Действует', expired: 'Истёк', terminated: 'Расторгнут' },
  inquiryStatus: { new: 'Новое', in_progress: 'В работе', resolved: 'Решено', rejected: 'Отклонено' },
  inquiryType: { question: 'Вопрос', renewal: 'Продление', claim: 'Страховой случай', complaint: 'Жалоба' },
  role: { admin: 'Администратор', head: 'Руководитель', manager: 'Менеджер' },
  clientType: { person: 'Физлицо', company: 'Юрлицо' },
};

const TONE = { active: 'green', expired: 'gray', terminated: 'red', draft: 'blue', new: 'blue', in_progress: 'amber', resolved: 'green', rejected: 'gray' };
export const badge = (text, key) => h('span', { class: `badge ${TONE[key] || 'gray'}` }, text);

export const fmtDate = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('.') : '—');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtMoney = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₽');

export function toast(message, kind = 'ok') {
  const box = document.getElementById('toasts');
  const t = h('div', { class: `toast ${kind}`, role: 'status' }, message);
  box.append(t);
  setTimeout(() => t.remove(), kind === 'error' ? 6000 : 3000);
}

export function table(columns, rows, { empty = 'Нет данных', onRow } = {}) {
  if (!rows.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, columns.map((c) => h('th', { class: c.class }, c.title)))),
    h('tbody', {}, rows.map((r) => {
      const tr = h('tr', { class: onRow ? 'clickable' : '' }, columns.map((c) => h('td', { class: c.class, 'data-label': c.title }, c.render ? c.render(r) : r[c.key] ?? '—')));
      if (onRow) tr.addEventListener('click', () => onRow(r));
      return tr;
    })),
  ));
}

export function pager(state, onChange) {
  const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
  if (pages === 1) return h('div');
  return h('div', { class: 'pager' },
    h('button', { class: 'btn small', disabled: state.page <= 1, onclick: () => onChange(state.page - 1) }, '← Назад'),
    h('span', {}, `Страница ${state.page} из ${pages} · всего ${state.total}`),
    h('button', { class: 'btn small', disabled: state.page >= pages, onclick: () => onChange(state.page + 1) }, 'Вперёд →'),
  );
}

// Generic modal form. fields: [{ name, label, type, required, options:[{value,label}], value, hint }]
export function formModal({ title, fields, submitText = 'Сохранить', onSubmit }) {
  return new Promise((resolve) => {
    const err = h('div', { class: 'form-error', role: 'alert' });
    const inputs = {};
    const rows = fields.map((f) => {
      let input;
      if (f.type === 'select') {
        input = h('select', { name: f.name, required: f.required }, f.options.map((o) => h('option', { value: o.value }, o.label)));
        input.value = f.value ?? f.options[0]?.value ?? '';
      } else if (f.type === 'textarea') {
        input = h('textarea', { name: f.name, rows: 3, required: f.required }); input.value = f.value ?? '';
      } else if (f.type === 'checkbox') {
        input = h('input', { type: 'checkbox', name: f.name }); input.checked = Boolean(f.value);
      } else {
        input = h('input', { type: f.type || 'text', name: f.name, required: f.required, step: f.step, min: f.min, autocomplete: 'off' }); input.value = f.value ?? '';
      }
      inputs[f.name] = input;
      return h('label', { class: f.type === 'checkbox' ? 'field check' : 'field' }, h('span', {}, f.label + (f.required ? ' *' : '')), input, f.hint ? h('small', {}, f.hint) : null);
    });
    const close = (v) => { overlay.remove(); resolve(v); };
    const form = h('form', { class: 'modal-form', novalidate: false },
      h('h2', {}, title), rows, err,
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Отмена'),
        h('button', { type: 'submit', class: 'btn primary' }, submitText)),
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const values = {};
      for (const f of fields) {
        const el = inputs[f.name];
        values[f.name] = f.type === 'checkbox' ? el.checked : el.value.trim();
      }
      err.textContent = '';
      try { await onSubmit(values); close(values); } catch (ex) { err.textContent = ex.message; }
    });
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(null); } }, h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, form));
    document.body.append(overlay);
    form.querySelector('input,select,textarea')?.focus();
  });
}

export const confirmBox = (message) => new Promise((resolve) => {
  const close = (v) => { overlay.remove(); resolve(v); };
  const overlay = h('div', { class: 'overlay' }, h('div', { class: 'modal', role: 'alertdialog' },
    h('p', {}, message),
    h('div', { class: 'actions' },
      h('button', { class: 'btn', onclick: () => close(false) }, 'Отмена'),
      h('button', { class: 'btn danger', onclick: () => close(true) }, 'Подтвердить'))));
  document.body.append(overlay);
});

// Strips empty strings so optional fields are omitted from API payloads.
export const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== '' && v !== undefined && v !== null));

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
