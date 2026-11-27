import { addYear, canWrite, get, patch, post, qs, todayIso } from '../api.js';
import { bus } from '../bus.js';
import { badge, clean, downloadBlob, fmtDate, fmtMoney, formModal, h, LABELS, pager, table, toast } from '../ui.js';
import { daysCell } from './dashboard.js';

const OBJECT_FIELDS = [['make', 'Марка и модель'], ['plate', 'Госномер'], ['vin', 'VIN'], ['description', 'Описание объекта']];

// Used from the contracts list (client picker) and from the client card (client fixed).
export async function openContractForm({ client } = {}) {
  const types = (await get('/insurance-types')).items.filter((t) => t.active);
  const fields = [];
  if (!client) {
    const { items } = await get('/clients?pageSize=100');
    fields.push({ name: 'clientId', label: 'Клиент', type: 'select', required: true, options: items.map((c) => ({ value: c.id, label: c.name })) });
  }
  fields.push(
    { name: 'insuranceTypeId', label: 'Вид страхования', type: 'select', options: types.map((t) => ({ value: t.id, label: t.name })) },
    { name: 'startDate', label: 'Дата начала', type: 'date', required: true, value: todayIso() },
    { name: 'endDate', label: 'Дата окончания', type: 'date', required: true, value: addYear(todayIso()) },
    { name: 'premium', label: 'Страховая премия, ₽', type: 'number', step: '0.01', min: '0', required: true },
    { name: 'sumInsured', label: 'Страховая сумма, ₽', type: 'number', step: '0.01', min: '0', required: true },
    ...OBJECT_FIELDS.map(([name, label]) => ({ name: `obj_${name}`, label })),
    { name: 'status', label: 'Статус', type: 'select', options: [{ value: 'active', label: 'Действует' }, { value: 'draft', label: 'Черновик' }] },
  );
  return formModal({
    title: client ? `Новый договор: ${client.name}` : 'Новый договор',
    fields,
    onSubmit: async (v) => {
      const insuredObject = clean(Object.fromEntries(OBJECT_FIELDS.map(([n]) => [n, v[`obj_${n}`]])));
      const created = await post('/contracts', {
        clientId: client ? client.id : Number(v.clientId), insuranceTypeId: Number(v.insuranceTypeId), startDate: v.startDate, endDate: v.endDate,
        premium: Number(v.premium), sumInsured: Number(v.sumInsured), status: v.status, insuredObject,
      });
      toast(`Договор ${created.number} создан`);
    },
  });
}

export async function contractsPage() {
  const state = { page: 1, pageSize: 15, total: 0, status: 'active', search: '', expiringDays: '', typeId: '' };
  const body = h('div');
  const types = (await get('/insurance-types')).items;

  async function load() {
    const data = await get(`/contracts${qs({ ...state, total: undefined })}`);
    state.total = data.total;
    body.replaceChildren(
      table([
        { title: 'Номер', render: (r) => h('a', { href: `#/contracts/${r.id}` }, r.number) },
        { title: 'Клиент', render: (r) => h('a', { href: `#/clients/${r.clientId}` }, r.clientName) },
        { title: 'Вид', key: 'typeName' },
        { title: 'Окончание', render: (r) => fmtDate(r.endDate) },
        { title: 'Осталось', render: (r) => (r.status === 'active' ? daysCell(r.daysLeft) : '—') },
        { title: 'Статус', render: (r) => badge(LABELS.status[r.status], r.status) },
        { title: 'Премия', class: 'num', render: (r) => fmtMoney(r.premium) },
      ], data.items, { empty: 'Договоры не найдены', onRow: (r) => { location.hash = `#/contracts/${r.id}`; } }),
      pager(state, (p) => { state.page = p; load(); }),
    );
  }
  const reload = () => { state.page = 1; load(); };
  const sel = (key, options, label) => h('select', { 'aria-label': label, onchange: (e) => { state[key] = e.target.value; reload(); } },
    options.map(([v, t]) => h('option', { value: v, selected: String(state[key]) === String(v) }, t)));
  const search = h('input', { type: 'search', placeholder: 'Номер или клиент', 'aria-label': 'Поиск договоров' });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { state.search = search.value.trim(); reload(); } });

  await load();
  return h('div', {},
    h('h1', {}, 'Договоры'),
    h('div', { class: 'toolbar' }, search,
      sel('status', [['', 'Все статусы'], ...Object.entries(LABELS.status)], 'Статус'),
      sel('expiringDays', [['', 'Любой срок'], ['7', 'Истекают за 7 дней'], ['30', 'Истекают за 30 дней'], ['90', 'Истекают за 90 дней']], 'Срок'),
      sel('typeId', [['', 'Все виды'], ...types.map((t) => [t.id, t.name])], 'Вид страхования'),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: async () => {
        try {
          downloadBlob(await get(`/reports/contracts.csv${qs({ status: state.status })}`), 'contracts.csv');
        } catch (e) { toast(e.message, 'error'); }
      } }, 'Экспорт CSV'),
      canWrite() ? h('button', { class: 'btn primary', onclick: async () => { if (await openContractForm()) load(); } }, '+ Новый договор') : null),
    body);
}

export async function contractPage(id) {
  const c = await get(`/contracts/${id}`);
  const write = canWrite();
  const kv = (k, v) => [h('dt', {}, k), h('dd', {}, v ?? '—')];
  const act = (label, cls, fn) => h('button', { class: `btn ${cls}`, onclick: async () => { try { await fn(); } catch (e) { toast(e.message, 'error'); } } }, label);
  const objectEntries = Object.entries(c.insuredObject || {});

  const actions = [];
  if (write && c.status === 'draft') actions.push(act('Активировать', 'primary', async () => { await patch(`/contracts/${c.id}`, { status: 'active' }); toast('Договор активирован'); bus.refresh(); }));
  if (write && (c.status === 'active' || c.status === 'expired')) {
    actions.push(act('Продлить', 'primary', async () => {
      const ok = await formModal({
        title: `Продление договора ${c.number}`,
        fields: [
          { name: 'startDate', label: 'Начало нового договора', type: 'date', required: true, value: c.endDate },
          { name: 'endDate', label: 'Окончание', type: 'date', required: true, value: addYear(c.endDate) },
          { name: 'premium', label: 'Премия, ₽', type: 'number', step: '0.01', value: c.premium },
        ],
        onSubmit: async (v) => {
          const created = await post(`/contracts/${c.id}/renew`, clean({ startDate: v.startDate, endDate: v.endDate, premium: v.premium ? Number(v.premium) : undefined }));
          toast(`Создан договор ${created.number}`);
          location.hash = `#/contracts/${created.id}`;
        },
        submitText: 'Продлить',
      });
      if (!ok) return;
    }));
  }
  if (write && c.status === 'active') {
    actions.push(act('Расторгнуть', 'danger', async () => {
      await formModal({
        title: `Расторжение договора ${c.number}`,
        fields: [{ name: 'reason', label: 'Причина', type: 'textarea', required: true }],
        submitText: 'Расторгнуть',
        onSubmit: async (v) => { await post(`/contracts/${c.id}/terminate`, { reason: v.reason }); toast('Договор расторгнут'); bus.refresh(); },
      });
    }));
  }

  const paymentRows = table([
    { title: 'Срок оплаты', render: (p) => fmtDate(p.dueDate) },
    { title: 'Сумма', class: 'num', render: (p) => fmtMoney(p.amount) },
    { title: 'Оплачен', render: (p) => (p.paidAt ? badge(fmtDate(p.paidAt), 'active') : write && (c.status === 'active')
      ? act('Отметить оплату', 'small', async () => { await post(`/payments/${p.id}/pay`, {}); toast('Платёж отмечен'); bus.refresh(); })
      : badge('Не оплачен', 'draft')) },
  ], c.payments, { empty: 'Графика платежей нет' });

  return h('div', {},
    h('div', { class: 'breadcrumb' }, h('a', { href: '#/contracts' }, 'Договоры'), ' / ', c.number),
    h('div', { class: 'toolbar' }, h('h1', { style: 'margin:0' }, `Договор ${c.number}`), badge(LABELS.status[c.status], c.status), h('span', { class: 'spacer' }), actions),
    h('div', { class: 'two' },
      h('div', { class: 'card' }, h('h2', {}, 'Условия'), h('dl', { class: 'kv' },
        kv('Клиент', h('a', { href: `#/clients/${c.clientId}` }, c.clientName)), kv('Вид страхования', c.typeName), kv('Менеджер', c.managerName),
        kv('Начало', fmtDate(c.startDate)), kv('Окончание', fmtDate(c.endDate)),
        c.status === 'active' ? kv('Осталось', daysCell(c.daysLeft)) : null,
        kv('Премия', fmtMoney(c.premium)), kv('Страховая сумма', fmtMoney(c.sumInsured)),
        c.previousContractId ? kv('Продление договора', h('a', { href: `#/contracts/${c.previousContractId}` }, `№ ${c.previousContractId}`)) : null,
        c.terminatedAt ? kv('Расторгнут', `${fmtDate(c.terminatedAt)}: ${c.terminationReason}`) : null)),
      h('div', { class: 'card' }, h('h2', {}, 'Объект страхования'),
        objectEntries.length ? h('dl', { class: 'kv' }, objectEntries.map(([k, v]) => kv(Object.fromEntries(OBJECT_FIELDS)[k] || k, String(v)))) : h('span', { class: 'empty', style: 'box-shadow:none;padding:0;text-align:left' }, 'Не указан'))),
    h('div', { class: 'toolbar' }, h('h2', { style: 'margin:0' }, 'Платежи'), h('span', { class: 'spacer' }),
      write && (c.status === 'active' || c.status === 'draft') ? act('+ Платёж', '', async () => {
        await formModal({
          title: 'Новый платёж',
          fields: [{ name: 'dueDate', label: 'Срок оплаты', type: 'date', required: true, value: todayIso() }, { name: 'amount', label: 'Сумма, ₽', type: 'number', step: '0.01', min: '0.01', required: true }],
          onSubmit: async (v) => { await post(`/contracts/${c.id}/payments`, { dueDate: v.dueDate, amount: Number(v.amount) }); toast('Платёж добавлен'); bus.refresh(); },
        });
      }) : null),
    paymentRows);
}
