import { get, session } from '../api.js';
import { badge, fmtDate, fmtMoney, h, LABELS, table } from '../ui.js';

const stat = (label, value, cls = '') => h('div', { class: `stat ${cls}` }, h('div', { class: 'value' }, value), h('div', { class: 'label' }, label));

export const daysCell = (n) => h('span', { class: `days ${n < 0 ? 'over' : n <= 14 ? 'soon' : ''}` }, n < 0 ? `просрочен на ${-n} дн.` : `${n} дн.`);

export async function dashboardPage() {
  const [s, expiring, inquiries] = await Promise.all([
    get('/reports/summary'),
    get('/contracts?expiringDays=30&pageSize=10'),
    get('/inquiries?status=new&pageSize=5'),
  ]);
  const renewal = s.renewal.rate === null ? '—' : `${Math.round(s.renewal.rate * 100)}%`;
  return h('div', {},
    h('h1', {}, `Здравствуйте, ${session.user.fullName.split(' ')[1] || session.user.fullName}`),
    h('div', { class: 'grid' },
      stat('Клиентов', s.clients),
      stat('Действующих договоров', s.contracts.active?.count ?? 0),
      stat('Премия по действующим', fmtMoney(s.activePremium)),
      stat('Истекают за 30 дней', s.expiringIn30Days, s.expiringIn30Days ? 'warn' : ''),
      stat('Открытых обращений', s.openInquiries),
      stat('Продлено за 90 дней', renewal)),
    h('h2', {}, 'Договоры, которые скоро заканчиваются'),
    table([
      { title: 'Договор', render: (r) => h('a', { href: `#/contracts/${r.id}` }, r.number) },
      { title: 'Клиент', key: 'clientName' },
      { title: 'Вид', key: 'typeName' },
      { title: 'Окончание', render: (r) => fmtDate(r.endDate) },
      { title: 'Осталось', render: (r) => daysCell(r.daysLeft) },
      { title: 'Менеджер', key: 'managerName' },
    ], expiring.items, { empty: 'Нет договоров, истекающих в ближайшие 30 дней' }),
    h('h2', { style: 'margin-top:1.5rem' }, 'Новые обращения'),
    table([
      { title: 'Тема', render: (r) => h('a', { href: `#/inquiries/${r.id}` }, r.subject) },
      { title: 'Клиент', key: 'clientName' },
      { title: 'Тип', render: (r) => LABELS.inquiryType[r.type] },
      { title: 'Статус', render: (r) => badge(LABELS.inquiryStatus[r.status], r.status) },
    ], inquiries.items, { empty: 'Новых обращений нет' }),
    s.activeByType.length ? h('div', { class: 'card', style: 'margin-top:1.5rem' }, h('h2', {}, 'Действующие договоры по видам страхования'),
      s.activeByType.map((t) => {
        const max = s.activeByType[0].count;
        return h('div', { style: 'margin-bottom:.6rem' }, h('div', { style: 'display:flex;justify-content:space-between' }, h('span', {}, t.name), h('b', {}, t.count)),
          h('div', { class: 'bar' }, h('i', { style: `width:${(t.count / max) * 100}%` })));
      })) : null,
  );
}
