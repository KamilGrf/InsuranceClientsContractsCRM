import { api, get, isAdmin, patch, post, qs, ApiError } from '../api.js';
import { bus } from '../bus.js';
import { badge, fmtDate, fmtDateTime, fmtMoney, formModal, h, LABELS, pager, table, toast } from '../ui.js';

export function loginPage(onLoggedIn) {
  const err = h('div', { class: 'form-error', role: 'alert' });
  const login = h('input', { name: 'login', autocomplete: 'username', required: true, autofocus: true });
  const password = h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true });
  const form = h('form', { class: 'card login' },
    h('h1', {}, 'АИС «Страхование»'),
    h('label', { class: 'field' }, h('span', {}, 'Логин'), login),
    h('label', { class: 'field' }, h('span', {}, 'Пароль'), password),
    err,
    h('button', { class: 'btn primary', type: 'submit', style: 'width:100%' }, 'Войти'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    try {
      const data = await api('POST', '/auth/login', { login: login.value.trim(), password: password.value });
      await onLoggedIn(data.token);
    } catch (ex) { err.textContent = ex instanceof ApiError ? ex.message : 'Нет связи с сервером'; }
  });
  return h('div', { class: 'login-wrap' }, form);
}

export async function notificationsPage() {
  const state = { page: 1, pageSize: 20, total: 0 };
  const body = h('div');
  async function load() {
    const data = await get(`/notifications${qs({ page: state.page, pageSize: state.pageSize })}`);
    state.total = data.total;
    body.replaceChildren(
      data.items.length ? data.items.map((n) => h('div', { class: `notice ${n.readAt ? 'read' : ''}` },
        h('small', {}, fmtDateTime(n.createdAt), ' · договор ', h('a', { href: `#/contracts/${n.contractId}` }, n.contractNumber)),
        h('div', {}, n.message))) : h('div', { class: 'empty' }, 'Уведомлений нет'),
      pager(state, (p) => { state.page = p; load(); }),
    );
  }
  await load();
  return h('div', {},
    h('div', { class: 'toolbar' }, h('h1', { style: 'margin:0' }, 'Уведомления'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: async () => { await post('/notifications/read-all'); bus.refresh(); } }, 'Прочитать все'),
      isAdmin() ? h('button', { class: 'btn', title: 'Закрыть истёкшие договоры, создать и разослать напоминания', onclick: async () => {
        try { const r = await post('/notifications/run'); toast(`Создано: ${r.created}, отправлено: ${r.sent}, истёкших договоров: ${r.expired}`); bus.refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Запустить проверку сроков') : null),
    body);
}

export async function reportsPage() {
  const [s, m] = await Promise.all([get('/reports/summary'), get('/reports/managers')]);
  const pct = (v) => (v === null ? '—' : `${Math.round(v * 100)}%`);
  return h('div', {},
    h('h1', {}, 'Отчёты'),
    h('div', { class: 'grid' },
      h('div', { class: 'stat' }, h('div', { class: 'value' }, s.contracts.active?.count ?? 0), h('div', { class: 'label' }, 'Действующих договоров')),
      h('div', { class: 'stat' }, h('div', { class: 'value' }, fmtMoney(s.activePremium)), h('div', { class: 'label' }, 'Премия по действующим')),
      h('div', { class: 'stat' }, h('div', { class: 'value' }, pct(s.renewal.rate)), h('div', { class: 'label' }, `Продлено: ${s.renewal.renewed} из ${s.renewal.ended90Days} (за 90 дней)`)),
      h('div', { class: 'stat' }, h('div', { class: 'value' }, s.expiringIn30Days), h('div', { class: 'label' }, 'Истекают за 30 дней'))),
    h('h2', {}, 'Показатели менеджеров'),
    table([
      { title: 'Менеджер', key: 'fullName' },
      { title: 'Клиентов', class: 'num', key: 'clients' },
      { title: 'Действ. договоров', class: 'num', key: 'activeContracts' },
      { title: 'Премия', class: 'num', render: (r) => fmtMoney(r.activePremium) },
      { title: 'Истекают за 30 дн.', class: 'num', key: 'expiringIn30Days' },
      { title: 'Открытых обращений', class: 'num', key: 'openInquiries' },
      { title: 'Продления за 90 дн.', class: 'num', render: (r) => `${r.renewed}/${r.ended90Days} (${pct(r.renewalRate)})` },
    ], m.items, { empty: 'Нет менеджеров' }),
  );
}

export async function adminPage() {
  const [users, types] = await Promise.all([get('/users'), get('/insurance-types')]);
  const userForm = (u) => formModal({
    title: u ? `Пользователь ${u.login}` : 'Новый пользователь',
    fields: [
      ...(u ? [] : [{ name: 'login', label: 'Логин', required: true }]),
      { name: 'fullName', label: 'ФИО', required: true, value: u?.fullName },
      { name: 'role', label: 'Роль', type: 'select', options: Object.entries(LABELS.role).map(([value, label]) => ({ value, label })), value: u?.role || 'manager' },
      { name: 'password', label: u ? 'Новый пароль (если нужно сменить)' : 'Пароль (мин. 8 символов)', type: 'password', required: !u },
      ...(u ? [{ name: 'active', label: 'Учётная запись активна', type: 'checkbox', value: u.active }] : []),
    ],
    onSubmit: async (v) => {
      if (u) await patch(`/users/${u.id}`, { fullName: v.fullName, role: v.role, active: v.active, ...(v.password ? { password: v.password } : {}) });
      else await post('/users', { login: v.login, fullName: v.fullName, role: v.role, password: v.password });
      toast('Сохранено');
    },
  });
  return h('div', {},
    h('div', { class: 'toolbar' }, h('h1', { style: 'margin:0' }, 'Пользователи'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: async () => { if (await userForm()) bus.refresh(); } }, '+ Пользователь')),
    table([
      { title: 'Логин', key: 'login' }, { title: 'ФИО', key: 'fullName' },
      { title: 'Роль', render: (u) => LABELS.role[u.role] },
      { title: 'Статус', render: (u) => (u.active ? badge('Активен', 'active') : badge('Отключён', 'expired')) },
      { title: '', render: (u) => h('button', { class: 'btn small', onclick: async () => { if (await userForm(u)) bus.refresh(); } }, 'Изменить') },
    ], users.items),
    h('div', { class: 'toolbar', style: 'margin-top:1.5rem' }, h('h2', { style: 'margin:0' }, 'Виды страхования'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: async () => {
        const ok = await formModal({
          title: 'Новый вид страхования',
          fields: [{ name: 'code', label: 'Код (A-Z, 0-9, _)', required: true }, { name: 'name', label: 'Название', required: true }],
          onSubmit: async (v) => { await post('/insurance-types', { code: v.code.toUpperCase(), name: v.name }); toast('Вид страхования добавлен'); },
        });
        if (ok) bus.refresh();
      } }, '+ Вид страхования')),
    table([
      { title: 'Код', key: 'code' }, { title: 'Название', key: 'name' },
      { title: 'Статус', render: (t) => (t.active ? badge('Используется', 'active') : badge('Скрыт', 'expired')) },
      { title: '', render: (t) => h('button', { class: 'btn small', onclick: async () => { await patch(`/insurance-types/${t.id}`, { active: !t.active }); bus.refresh(); } }, t.active ? 'Скрыть' : 'Показать') },
    ], types.items),
  );
}

export async function auditPage() {
  const state = { page: 1, pageSize: 25, total: 0 };
  const body = h('div');
  async function load() {
    const data = await get(`/audit${qs({ page: state.page, pageSize: state.pageSize })}`);
    state.total = data.total;
    body.replaceChildren(
      table([
        { title: 'Время', render: (r) => fmtDateTime(r.createdAt) },
        { title: 'Пользователь', render: (r) => r.login || '—' },
        { title: 'Действие', key: 'action' },
        { title: 'Объект', render: (r) => `${r.entity}${r.entityId ? ` #${r.entityId}` : ''}` },
        { title: 'Детали', render: (r) => JSON.stringify(r.details) },
      ], data.items),
      pager(state, (p) => { state.page = p; load(); }),
    );
  }
  await load();
  return h('div', {}, h('h1', {}, 'Журнал действий'), body);
}

export async function profilePage() {
  const { user } = await get('/auth/me');
  return h('div', {},
    h('h1', {}, 'Профиль'),
    h('div', { class: 'card' }, h('dl', { class: 'kv' }, h('dt', {}, 'ФИО'), h('dd', {}, user.fullName), h('dt', {}, 'Логин'), h('dd', {}, user.login), h('dt', {}, 'Роль'), h('dd', {}, LABELS.role[user.role]))),
    h('button', { class: 'btn', onclick: () => formModal({
      title: 'Смена пароля',
      fields: [{ name: 'oldPassword', label: 'Текущий пароль', type: 'password', required: true }, { name: 'newPassword', label: 'Новый пароль (мин. 8 символов)', type: 'password', required: true }],
      onSubmit: async (v) => { await post('/auth/change-password', v); toast('Пароль изменён'); },
    }) }, 'Сменить пароль'));
}
