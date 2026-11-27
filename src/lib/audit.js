// Accepts either the global query function or a transaction object with .query().
export async function audit(q, user, action, entity, entityId, details = {}) {
  const run = typeof q === 'function' ? q : (t, p) => q.query(t, p);
  await run('INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, $2, $3, $4, $5)', [
    user?.id ?? null,
    action,
    entity,
    entityId ?? null,
    JSON.stringify(details),
  ]);
}
