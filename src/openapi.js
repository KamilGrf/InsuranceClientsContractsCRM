// OpenAPI 3.0 description served by Swagger UI at /api/docs. Keep in sync with src/routes/*.
const json = (schema) => ({ 'application/json': { schema } });
const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'integer' } };
const q = (name, schema = { type: 'string' }) => ({ name, in: 'query', schema });
const paging = [q('page', { type: 'integer', default: 1 }), q('pageSize', { type: 'integer', default: 20, maximum: 100 })];
const ok = (description, schema) => ({ description, ...(schema ? { content: json(schema) } : {}) });
const errs = { 400: ok('Ошибка валидации', ref('Error')), 401: ok('Нет входа', ref('Error')), 403: ok('Недостаточно прав', ref('Error')), 404: ok('Не найдено', ref('Error')) };
const op = (summary, tag, extra = {}) => ({ summary, tags: [tag], responses: { ...errs, ...(extra.responses || {}) }, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'responses')) });
const body = (schema) => ({ requestBody: { required: true, content: json(schema) } });
const list = (desc) => ({ 200: ok(desc, { type: 'object', properties: { items: { type: 'array', items: {} }, total: { type: 'integer' }, page: { type: 'integer' }, pageSize: { type: 'integer' } } }) });

export const openapi = {
  openapi: '3.0.3',
  info: { title: 'Insurance AIS API', version: '0.1.0', description: 'REST API автоматизированной информационной системы учёта клиентов и страховых договоров. Вход: POST /api/auth/login, затем заголовок Authorization: Bearer <token>.' },
  servers: [{ url: '/' }],
  components: {
    securitySchemes: { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: { type: 'object', properties: { error: { type: 'string' }, details: { type: 'array', items: { type: 'object', properties: { field: { type: 'string' }, message: { type: 'string' } } } } } },
      Login: { type: 'object', required: ['login', 'password'], properties: { login: { type: 'string' }, password: { type: 'string' } } },
      Client: { type: 'object', required: ['type', 'name'], properties: { type: { type: 'string', enum: ['person', 'company'] }, name: { type: 'string' }, birthDate: { type: 'string', format: 'date' }, inn: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' }, address: { type: 'string' }, notes: { type: 'string' }, consentPd: { type: 'boolean', description: 'Обязательно для физлица' }, managerId: { type: 'integer', description: 'Только admin' } } },
      Contract: { type: 'object', required: ['clientId', 'insuranceTypeId', 'startDate', 'endDate', 'premium', 'sumInsured'], properties: { clientId: { type: 'integer' }, insuranceTypeId: { type: 'integer' }, number: { type: 'string', description: 'Если не указан, формируется автоматически' }, status: { type: 'string', enum: ['draft', 'active'] }, startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' }, premium: { type: 'number' }, sumInsured: { type: 'number' }, insuredObject: { type: 'object', additionalProperties: true }, payments: { type: 'array', items: { type: 'object', properties: { dueDate: { type: 'string', format: 'date' }, amount: { type: 'number' } } } } } },
      Inquiry: { type: 'object', required: ['clientId', 'type', 'subject'], properties: { clientId: { type: 'integer' }, contractId: { type: 'integer' }, type: { type: 'string', enum: ['question', 'renewal', 'claim', 'complaint'] }, subject: { type: 'string' }, description: { type: 'string' }, assigneeId: { type: 'integer' } } },
    },
  },
  security: [{ bearer: [] }],
  tags: ['Auth', 'Users', 'Clients', 'Contracts', 'Inquiries', 'Notifications', 'Reports', 'Dictionaries', 'Audit'].map((name) => ({ name })),
  paths: {
    '/api/health': { get: { summary: 'Проверка работоспособности', tags: ['Auth'], security: [], responses: { 200: ok('OK') } } },
    '/api/auth/login': { post: { summary: 'Вход', tags: ['Auth'], security: [], ...body(ref('Login')), responses: { 200: ok('Токен и пользователь'), 401: errs[401] } } },
    '/api/auth/me': { get: op('Текущий пользователь', 'Auth', { responses: { 200: ok('Пользователь') } }) },
    '/api/auth/change-password': { post: op('Смена своего пароля', 'Auth', { ...body({ type: 'object', properties: { oldPassword: { type: 'string' }, newPassword: { type: 'string', minLength: 8 } } }), responses: { 204: ok('Готово') } }) },
    '/api/users': {
      get: op('Список пользователей (admin)', 'Users', { responses: { 200: ok('Список') } }),
      post: op('Создать пользователя (admin)', 'Users', { ...body({ type: 'object', properties: { login: { type: 'string' }, fullName: { type: 'string' }, role: { type: 'string', enum: ['admin', 'manager', 'head'] }, password: { type: 'string' } } }), responses: { 201: ok('Создан') } }),
    },
    '/api/users/managers': { get: op('Активные менеджеры', 'Users', { responses: { 200: ok('Список') } }) },
    '/api/users/{id}': { patch: op('Изменить пользователя (admin)', 'Users', { parameters: [idParam], ...body({ type: 'object' }), responses: { 200: ok('Обновлён') } }) },
    '/api/clients': {
      get: op('Список клиентов', 'Clients', { parameters: [...paging, q('search'), q('managerId', { type: 'integer' }), q('archived', { type: 'string', enum: ['true', 'false'] })], responses: list('Страница клиентов') }),
      post: op('Создать клиента', 'Clients', { ...body(ref('Client')), responses: { 201: ok('Создан'), 409: ok('Дубликат', ref('Error')) } }),
    },
    '/api/clients/{id}': {
      get: op('Карточка клиента с договорами и обращениями', 'Clients', { parameters: [idParam], responses: { 200: ok('Клиент') } }),
      patch: op('Изменить клиента', 'Clients', { parameters: [idParam], ...body(ref('Client')), responses: { 200: ok('Обновлён') } }),
      delete: op('Архивировать клиента', 'Clients', { parameters: [idParam], responses: { 204: ok('Архивирован'), 409: ok('Есть действующие договоры', ref('Error')) } }),
    },
    '/api/contracts': {
      get: op('Список договоров', 'Contracts', { parameters: [...paging, q('status'), q('clientId', { type: 'integer' }), q('typeId', { type: 'integer' }), q('managerId', { type: 'integer' }), q('expiringDays', { type: 'integer' }), q('search')], responses: list('Страница договоров') }),
      post: op('Создать договор', 'Contracts', { ...body(ref('Contract')), responses: { 201: ok('Создан') } }),
    },
    '/api/contracts/{id}': {
      get: op('Договор с платежами', 'Contracts', { parameters: [idParam], responses: { 200: ok('Договор') } }),
      patch: op('Изменить договор (не завершённый)', 'Contracts', { parameters: [idParam], ...body({ type: 'object' }), responses: { 200: ok('Обновлён') } }),
    },
    '/api/contracts/{id}/terminate': { post: op('Расторгнуть договор', 'Contracts', { parameters: [idParam], ...body({ type: 'object', properties: { reason: { type: 'string' }, date: { type: 'string', format: 'date' } } }), responses: { 200: ok('Расторгнут') } }) },
    '/api/contracts/{id}/renew': { post: op('Продлить договор (создаёт новый)', 'Contracts', { parameters: [idParam], ...body({ type: 'object', properties: { startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' }, premium: { type: 'number' }, sumInsured: { type: 'number' } } }), responses: { 201: ok('Новый договор') } }) },
    '/api/contracts/{id}/payments': {
      get: op('Платежи договора', 'Contracts', { parameters: [idParam], responses: { 200: ok('Список') } }),
      post: op('Добавить платёж', 'Contracts', { parameters: [idParam], ...body({ type: 'object', properties: { dueDate: { type: 'string', format: 'date' }, amount: { type: 'number' } } }), responses: { 201: ok('Создан') } }),
    },
    '/api/payments/{id}/pay': { post: op('Отметить платёж оплаченным', 'Contracts', { parameters: [idParam], responses: { 200: ok('Оплачен') } }) },
    '/api/inquiries': {
      get: op('Список обращений', 'Inquiries', { parameters: [...paging, q('status'), q('type'), q('clientId', { type: 'integer' }), q('assigneeId', { type: 'integer' })], responses: list('Страница обращений') }),
      post: op('Создать обращение', 'Inquiries', { ...body(ref('Inquiry')), responses: { 201: ok('Создано') } }),
    },
    '/api/inquiries/{id}': {
      get: op('Обращение с комментариями', 'Inquiries', { parameters: [idParam], responses: { 200: ok('Обращение') } }),
      patch: op('Изменить статус/исполнителя', 'Inquiries', { parameters: [idParam], ...body({ type: 'object' }), responses: { 200: ok('Обновлено'), 409: ok('Недопустимый переход', ref('Error')) } }),
    },
    '/api/inquiries/{id}/comments': { post: op('Добавить комментарий', 'Inquiries', { parameters: [idParam], ...body({ type: 'object', properties: { body: { type: 'string' } } }), responses: { 201: ok('Создан') } }) },
    '/api/notifications': { get: op('Мои уведомления', 'Notifications', { parameters: [...paging, q('unread'), q('all')], responses: list('Страница уведомлений') }) },
    '/api/notifications/read-all': { post: op('Прочитать все', 'Notifications', { responses: { 204: ok('Готово') } }) },
    '/api/notifications/{id}/read': { post: op('Прочитать уведомление', 'Notifications', { parameters: [idParam], responses: { 204: ok('Готово') } }) },
    '/api/notifications/run': { post: op('Запустить ежедневное задание (admin)', 'Notifications', { responses: { 200: ok('Итоги запуска') } }) },
    '/api/reports/summary': { get: op('Сводка для дашборда', 'Reports', { responses: { 200: ok('Сводка') } }) },
    '/api/reports/managers': { get: op('Показатели менеджеров (admin, head)', 'Reports', { responses: { 200: ok('Список') } }) },
    '/api/reports/contracts.csv': { get: op('Выгрузка договоров в CSV', 'Reports', { parameters: [q('status')], responses: { 200: { description: 'CSV', content: { 'text/csv': { schema: { type: 'string' } } } } } }) },
    '/api/insurance-types': {
      get: op('Виды страхования', 'Dictionaries', { responses: { 200: ok('Список') } }),
      post: op('Добавить вид страхования (admin)', 'Dictionaries', { ...body({ type: 'object', properties: { code: { type: 'string' }, name: { type: 'string' } } }), responses: { 201: ok('Создан') } }),
    },
    '/api/insurance-types/{id}': { patch: op('Изменить вид страхования (admin)', 'Dictionaries', { parameters: [idParam], ...body({ type: 'object' }), responses: { 200: ok('Обновлён') } }) },
    '/api/audit': { get: op('Журнал действий (admin)', 'Audit', { parameters: [...paging, q('entity'), q('entityId', { type: 'integer' })], responses: list('Страница журнала') }) },
  },
};
