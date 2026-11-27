// Lets pages re-render the current route without importing app.js (avoids a cycle).
export const bus = { refresh: () => location.reload() };
