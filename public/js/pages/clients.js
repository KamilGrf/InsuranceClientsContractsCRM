import { canWrite, del, get, isAdmin, patch, post, qs } from '../api.js';
import { bus } from '../bus.js';
import { badge, clean, confirmBox, fmtDate, fmtDateTime, fmtMoney, formModal, h, LABELS, pager, table, toast } from '../ui.js';
import { daysCell } from './dashboard.js';
import { openContractForm } from './contracts.js';

const managerOptions = async (withEmpty) => {
  const { items } = await get('/users/managers');
  return [...(withEmpty ? [{ value: '', label: 'Все менеджеры' }] : []), ...items.map((m) => ({ value: m.id, label: m.fullName }))];
};

async function clientForm(client) {
  const creating = !client;
  const fields = [];
  if (creating) fields.push({ name: 'type', label: 'Тип клиента', type: 'select', options: [{ value: 'person', label: 'Физическое лицо' }, { value: 'company', label: 'Юридическое лицо / ИП' }] });
  fields.push(
    { name: 'name', label: 'ФИО / наименование', required: true, value: client?.name },
    { name: 'birthDate', label: 'Дата рождения (физлицо)', type: 'date', value: client?.birthDate },
    { name: 'inn', label: 'ИНН (обязателен для юрлица)', value: client?.inn },
    { name: 'phone', label: 'Телефон', value: client?.phone },
    { name: 'email', label: 'E-mail', type: 'email', value: client?.email, hint: 'Используется для напоминаний о продлении' },
    { name: 'address', label: 'Адрес', value: client?.address },
    { name: 'notes', label: 'Заметки', type: 'textarea', value: client?.notes },
  );
  if (creating || !client.consentPdAt) fields.push({ name: 'consentPd', label: 'Получено согласие клиента на обработку персональных данных', type: 'checkbox', value: false });
  if (isAdmin()) fields.push({ name: 'managerId', label: 'Ответственный менеджер', type: 'select', options: await managerOptions(false), value: client?.managerId });
  return formModal({
    title: creating ? 'Новый клиент' : 'Изменить клиента',
    fields,
    onSubmit: async (v) => {
      const body = clean({ ...v, consentPd: v.consentPd || undefined, managerId: v.managerId ? Number(v.managerId) : undefined });
      if (creating) await post('/clients', body); else await patch(`/clients/${client.id}`, body);
      toast(creating ? 'Клиент создан' : 'Изменения сохранены');
    },
  });
}

export async function clientsPage() {
  const state = { page: 1, pageSize: 15, total: 0, search: '', managerId: '', archived: false };
  const body = h('div');
  const managers = isAdmin() || !canWrite() ? await managerOptions(true) : null;

  async function load() {
    const data = await get(`/clients${qs({ page: state.page, pageSize: state.pageSize, search: state.search, managerId: state.managerId, archived: state.archived })}`);
    state.total = data.total;
    body.replaceChildren(
      table([
        { title: 'Клиент', render: (r) => h('a', { href: `#/clients/${r.id}` }, r.name) },
        { title: 'Тип', render: (r) => LABELS.clientType[r.type] },
        { title: 'Телефон', key: 'phone' },
        { title: 'E-mail', key: 'email' },
        { title: 'Договоров', class: 'num', render: (r) => r.activeContracts },
        { title: 'Менеджер', key: 'managerName' },
      ], data.items, { empty: 'Клиенты не найдены', onRow: (r) => { location.hash = `#/clients/${r.id}`; } }),
      pager(state, (p) => { state.page = p; load(); }),
    );
  }

  const search = h('input', { type: 'search', placeholder: 'Поиск: имя, телефон, e-mail, ИНН', 'aria-label': 'Поиск клиентов', style: 'min-width:280px' });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.search = search.value.trim(); state.page = 1; load(); } });
  const toolbar = h('div', { class: 'toolbar' }, search,
    h('button', { class: 'btn', onclick: () => { state.search = search.value.trim(); state.page = 1; load(); } }, 'Найти'),
    managers ? h('select', { 'aria-label': 'Менеджер', onchange: (e) => { state.managerId = e.target.value; state.page = 1; load(); } }, managers.map((m) => h('option', { value: m.value }, m.label))) : null,
    h('label', { class: 'field check', style: 'margin:0' }, h('input', { type: 'checkbox', onchange: (e) => { state.archived = e.target.checked; state.page = 1; load(); } }), h('span', {}, 'Архив')),
    h('span', { class: 'spacer' }),
    canWrite() ? h('button', { class: 'btn primary', onclick: async () => { if (await clientForm()) load(); } }, '+ Новый клиент') : null);
  await load();
  return h('div', {}, h('h1', {}, 'Клиенты'), toolbar, body);
}

export async function clientPage(id) {
  const c = await get(`/clients/${id}`);
  const write = canWrite() && !c.archived;
  const kv = (k, v) => [h('dt', {}, k), h('dd', {}, v || '—')];
  return h('div', {},
    h('div', { class: 'breadcrumb' }, h('a', { href: '#/clients' }, 'Клиенты'), ' / ', c.name),
    h('div', { class: 'toolbar' }, h('h1', { style: 'margin:0' }, c.name), c.archived ? badge('Архив', 'expired') : null, h('span', { class: 'spacer' }),
      write ? h('button', { class: 'btn', onclick: async () => { if (await clientForm(c)) bus.refresh(); } }, 'Изменить') : null,
      write ? h('button', { class: 'btn danger', onclick: async () => {
        if (!(await confirmBox('Архивировать клиента? История договоров сохранится.'))) return;
        try { await del(`/clients/${c.id}`); toast('Клиент перенесён в архив'); location.hash = '#/clients'; } catch (e) { toast(e.message, 'error'); }
      } }, 'В архив') : null),
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      kv('Тип', LABELS.clientType[c.type]), kv('Дата рождения', fmtDate(c.birthDate)), kv('ИНН', c.inn), kv('Телефон', c.phone), kv('E-mail', c.email),
      kv('Адрес', c.address), kv('Заметки', c.notes), kv('Менеджер', c.managerName),
      kv('Согласие на обработку ПДн', c.consentPdAt ? `получено ${fmtDateTime(c.consentPdAt)}` : c.type === 'company' ? 'не требуется' : 'нет'))),
    h('div', { class: 'toolbar' }, h('h2', { style: 'margin:0' }, 'Договоры'), h('span', { class: 'spacer' }),
      write ? h('button', { class: 'btn primary', onclick: async () => { if (await openContractForm({ client: c })) bus.refresh(); } }, '+ Новый договор') : null),
    table([
      { title: 'Номер', render: (r) => h('a', { href: `#/contracts/${r.id}` }, r.number) },
      { title: 'Вид', key: 'typeName' },
      { title: 'Период', render: (r) => `${fmtDate(r.startDate)} — ${fmtDate(r.endDate)}` },
      { title: 'Статус', render: (r) => badge(LABELS.status[r.status], r.status) },
      { title: 'Осталось', render: (r) => (r.status === 'active' ? daysCell(r.daysLeft) : '—') },
      { title: 'Премия', class: 'num', render: (r) => fmtMoney(r.premium) },
    ], c.contracts, { empty: 'Договоров пока нет' }),
    h('h2', { style: 'margin-top:1.5rem' }, 'Обращения'),
    table([
      { title: 'Тема', render: (r) => h('a', { href: `#/inquiries/${r.id}` }, r.subject) },
      { title: 'Тип', render: (r) => LABELS.inquiryType[r.type] },
      { title: 'Статус', render: (r) => badge(LABELS.inquiryStatus[r.status], r.status) },
      { title: 'Создано', render: (r) => fmtDateTime(r.createdAt) },
    ], c.inquiries, { empty: 'Обращений нет' }),
  );
}
