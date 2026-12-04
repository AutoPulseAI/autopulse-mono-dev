export function tokenPayload(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const json = typeof atob === 'function'
      ? atob(part.replace(/-/g, '+').replace(/_/g, '/'))
      : Buffer.from(part, 'base64url').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}
