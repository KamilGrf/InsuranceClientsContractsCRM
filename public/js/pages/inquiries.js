import { canWrite, get, isAdmin, patch, post, qs } from '../api.js';
import { bus } from '../bus.js';
import { badge, clean, fmtDateTime, formModal, h, LABELS, pager, table, toast } from '../ui.js';

const NEXT = { new: ['in_progress', 'resolved', 'rejected'], in_progress: ['resolved', 'rejected'], resolved: ['in_progress'], rejected: ['in_progress'] };
const ACTION_LABEL = { in_progress: 'Взять в работу', resolved: 'Отметить решённым', rejected: 'Отклонить' };

async function createForm() {
  const { items } = await get('/clients?pageSize=100');
  if (!items.length) { toast('Сначала добавьте клиента', 'error'); return null; }
  return formModal({
    title: 'Новое обращение',
    fields: [
      { name: 'clientId', label: 'Клиент', type: 'select', required: true, options: items.map((c) => ({ value: c.id, label: c.name })) },
      { name: 'type', label: 'Тип', type: 'select', options: Object.entries(LABELS.inquiryType).map(([value, label]) => ({ value, label })) },
      { name: 'subject', label: 'Тема', required: true },
      { name: 'description', label: 'Описание', type: 'textarea' },
    ],
    onSubmit: async (v) => { await post('/inquiries', clean({ ...v, clientId: Number(v.clientId) })); toast('Обращение создано'); },
  });
}

export async function inquiriesPage() {
  const state = { page: 1, pageSize: 15, total: 0, status: '', type: '' };
  const body = h('div');
  async function load() {
    const data = await get(`/inquiries${qs({ page: state.page, pageSize: state.pageSize, status: state.status, type: state.type })}`);
    state.total = data.total;
    body.replaceChildren(
      table([
        { title: 'Тема', render: (r) => h('a', { href: `#/inquiries/${r.id}` }, r.subject) },
        { title: 'Клиент', render: (r) => h('a', { href: `#/clients/${r.clientId}` }, r.clientName) },
        { title: 'Тип', render: (r) => LABELS.inquiryType[r.type] },
        { title: 'Статус', render: (r) => badge(LABELS.inquiryStatus[r.status], r.status) },
        { title: 'Исполнитель', key: 'assigneeName' },
        { title: 'Создано', render: (r) => fmtDateTime(r.createdAt) },
      ], data.items, { empty: 'Обращений нет', onRow: (r) => { location.hash = `#/inquiries/${r.id}`; } }),
      pager(state, (p) => { state.page = p; load(); }),
    );
  }
  const filter = (key, options, label) => h('select', { 'aria-label': label, onchange: (e) => { state[key] = e.target.value; state.page = 1; load(); } }, options.map(([v, t]) => h('option', { value: v }, t)));
  await load();
  return h('div', {},
    h('h1', {}, 'Обращения клиентов'),
    h('div', { class: 'toolbar' },
      filter('status', [['', 'Все статусы'], ...Object.entries(LABELS.inquiryStatus)], 'Статус'),
      filter('type', [['', 'Все типы'], ...Object.entries(LABELS.inquiryType)], 'Тип'),
      h('span', { class: 'spacer' }),
      canWrite() ? h('button', { class: 'btn primary', onclick: async () => { if (await createForm()) load(); } }, '+ Новое обращение') : null),
    body);
}

export async function inquiryPage(id) {
  const i = await get(`/inquiries/${id}`);
  const write = canWrite();
  const kv = (k, v) => [h('dt', {}, k), h('dd', {}, v || '—')];
  const setStatus = async (status) => {
    try { await patch(`/inquiries/${i.id}`, { status }); toast('Статус обновлён'); bus.refresh(); } catch (e) { toast(e.message, 'error'); }
  };
  const textarea = h('textarea', { rows: 3, placeholder: 'Комментарий…', 'aria-label': 'Комментарий' });
  return h('div', {},
    h('div', { class: 'breadcrumb' }, h('a', { href: '#/inquiries' }, 'Обращения'), ' / ', `№ ${i.id}`),
    h('div', { class: 'toolbar' }, h('h1', { style: 'margin:0' }, i.subject), badge(LABELS.inquiryStatus[i.status], i.status), h('span', { class: 'spacer' }),
      write ? NEXT[i.status].map((s) => h('button', { class: `btn ${s === 'in_progress' ? 'primary' : ''}`, onclick: () => setStatus(s) }, ACTION_LABEL[s])) : null,
      isAdmin() ? h('button', { class: 'btn', onclick: async () => {
        const { items } = await get('/users/managers');
        await formModal({
          title: 'Переназначить исполнителя',
          fields: [{ name: 'assigneeId', label: 'Менеджер', type: 'select', options: items.map((m) => ({ value: m.id, label: m.fullName })), value: i.assigneeId }],
          onSubmit: async (v) => { await patch(`/inquiries/${i.id}`, { assigneeId: Number(v.assigneeId) }); toast('Исполнитель изменён'); bus.refresh(); },
        });
      } }, 'Переназначить') : null),
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      kv('Клиент', h('a', { href: `#/clients/${i.clientId}` }, i.clientName)), kv('Тип', LABELS.inquiryType[i.type]),
      kv('Договор', i.contractId ? h('a', { href: `#/contracts/${i.contractId}` }, i.contractNumber) : null),
      kv('Исполнитель', i.assigneeName), kv('Создано', fmtDateTime(i.createdAt)), kv('Закрыто', i.closedAt ? fmtDateTime(i.closedAt) : null), kv('Описание', i.description))),
    h('div', { class: 'card' }, h('h2', {}, 'Комментарии'),
      i.comments.length ? i.comments.map((c) => h('div', { class: 'comment' }, h('small', {}, `${c.authorName} · ${fmtDateTime(c.createdAt)}`), h('div', {}, c.body))) : h('p', { style: 'color:var(--muted)' }, 'Комментариев пока нет'),
      write ? h('div', { style: 'margin-top:.75rem' }, textarea, h('div', { class: 'actions', style: 'margin-top:.5rem' }, h('button', { class: 'btn primary', onclick: async () => {
        if (!textarea.value.trim()) return;
        try { await post(`/inquiries/${i.id}/comments`, { body: textarea.value.trim() }); bus.refresh(); } catch (e) { toast(e.message, 'error'); }
      } }, 'Добавить'))) : null),
  );
}
