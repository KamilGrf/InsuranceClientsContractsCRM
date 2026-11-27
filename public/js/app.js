import { get, post, session, setUnauthorizedHandler } from './api.js';
import { bus } from './bus.js';
import { h, toast } from './ui.js';
import { dashboardPage } from './pages/dashboard.js';
import { clientPage, clientsPage } from './pages/clients.js';
import { contractPage, contractsPage } from './pages/contracts.js';
import { inquiriesPage, inquiryPage } from './pages/inquiries.js';
import { adminPage, auditPage, loginPage, notificationsPage, profilePage, reportsPage } from './pages/misc.js';

const root = document.getElementById('app');

const routes = [
  { re: /^\/$/, page: dashboardPage, nav: '/' },
  { re: /^\/clients$/, page: clientsPage, nav: '/clients' },
  { re: /^\/clients\/(\d+)$/, page: clientPage, nav: '/clients' },
  { re: /^\/contracts$/, page: contractsPage, nav: '/contracts' },
  { re: /^\/contracts\/(\d+)$/, page: contractPage, nav: '/contracts' },
  { re: /^\/inquiries$/, page: inquiriesPage, nav: '/inquiries' },
  { re: /^\/inquiries\/(\d+)$/, page: inquiryPage, nav: '/inquiries' },
  { re: /^\/notifications$/, page: notificationsPage, nav: '/notifications' },
  { re: /^\/reports$/, page: reportsPage, nav: '/reports', roles: ['admin', 'head'] },
  { re: /^\/admin$/, page: adminPage, nav: '/admin', roles: ['admin'] },
  { re: /^\/audit$/, page: auditPage, nav: '/audit', roles: ['admin'] },
  { re: /^\/profile$/, page: profilePage, nav: '/profile' },
];

const NAV = [
  ['/', 'Главная'], ['/clients', 'Клиенты'], ['/contracts', 'Договоры'], ['/inquiries', 'Обращения'],
  ['/notifications', 'Уведомления'], ['/reports', 'Отчёты', ['admin', 'head']],
  ['/admin', 'Администрирование', ['admin']], ['/audit', 'Журнал действий', ['admin']],
];

function logout() {
  session.token = null;
  session.user = null;
  location.hash = '#/login';
  render();
}
setUnauthorizedHandler(() => { if (session.user) { toast('Сессия истекла, войдите заново', 'error'); logout(); } });

async function loadUser() {
  if (!session.token) return false;
  try {
    session.user = (await get('/auth/me')).user;
    return true;
  } catch {
    session.token = null;
    return false;
  }
}

export async function onLoggedIn(token) {
  session.token = token;
  await loadUser();
  location.hash = '#/';
  render();
}

async function render() {
  const path = location.hash.slice(1) || '/';
  if (!session.user && !(await loadUser())) {
    root.replaceChildren(loginPage(onLoggedIn));
    return;
  }
  if (path === '/login') { location.hash = '#/'; return; }

  const match = routes.map((r) => ({ r, m: path.match(r.re) })).find((x) => x.m);
  const unread = await get('/notifications?pageSize=1&unread=true').then((d) => d.unread).catch(() => 0);

  const nav = h('nav', {}, NAV.filter(([, , roles]) => !roles || roles.includes(session.user.role)).map(([to, label]) =>
    h('a', { href: `#${to}`, class: match?.r.nav === to ? 'active' : '' }, label, to === '/notifications' && unread ? h('span', { class: 'count' }, unread) : null)));
  const content = h('main', {}, h('div', { class: 'spinner' }, 'Загрузка…'));
  root.replaceChildren(h('div', { class: 'layout' },
    h('aside', { class: 'sidebar' },
      h('div', { class: 'logo' }, 'АИС «Страхование»'), nav,
      h('div', { class: 'user' }, h('a', { href: '#/profile' }, session.user.fullName), h('small', {}, { admin: 'Администратор', head: 'Руководитель', manager: 'Менеджер' }[session.user.role]),
        h('button', { class: 'btn small ghost', onclick: logout }, 'Выйти'))),
    content));

  if (!match || (match.r.roles && !match.r.roles.includes(session.user.role))) {
    content.replaceChildren(h('div', { class: 'empty' }, 'Страница не найдена или недоступна для вашей роли'));
    return;
  }
  try {
    content.replaceChildren(await match.r.page(...match.m.slice(1)));
  } catch (e) {
    content.replaceChildren(h('div', { class: 'empty' }, e.message || 'Не удалось загрузить страницу'));
  }
}

bus.refresh = render;
window.addEventListener('hashchange', render);
render();
