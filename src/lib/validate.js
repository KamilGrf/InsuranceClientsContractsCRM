import { z } from 'zod';
import { badRequest } from './errors.js';

export const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ожидается дата YYYY-MM-DD');
export const id = z.coerce.number().int().positive();
export const money = z.coerce.number().nonnegative().max(1e12);

// Validates req.body / req.query / req.params and stores parsed values in req.valid.
export function validate({ body, query, params }) {
  return (req, _res, next) => {
    const out = {};
    const issues = [];
    for (const [key, schema] of Object.entries({ body, query, params })) {
      if (!schema) continue;
      const r = schema.safeParse(req[key] ?? {});
      if (r.success) out[key] = r.data;
      else issues.push(...r.error.issues.map((i) => ({ field: [key, ...i.path].filter((p) => p !== 'body').join('.'), message: i.message })));
    }
    if (issues.length) return next(badRequest('Ошибка валидации данных', issues));
    req.valid = { ...req.valid, ...out };
    next();
  };
}

export const page = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
