import jwt from 'jsonwebtoken';

export function actingFromToken(token) {
  if (!token || !process.env.JWT_SECRET) return null;
  let d;
  try { d = jwt.verify(token, process.env.JWT_SECRET); } catch { return null; }
  if (d?.view_as) return { by_id: d.viewed_by || null, by_name: d.viewer_name || 'Manager' };
  if (d?.impersonated_by) {
    return { by_id: d.impersonated_by, by_name: d.impersonator_name || (d.impersonator_type === 'admin' ? 'AutoPulse admin' : 'Agency') };
  }
  return null;
}

function cookieToken(raw) {
  for (const part of String(raw || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === 'dealertoken') {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return part.slice(i + 1).trim(); }
    }
  }
  return null;
}

export async function currentActing() {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    const bearer = /^Bearer\s+(\S+)$/i.exec(h.get('authorization') || '')?.[1];
    return actingFromToken(bearer || cookieToken(h.get('cookie')));
  } catch {
    return null;
  }
}

export const taggedName = (name, byName) => (byName ? `${byName} (as ${name || 'staff'})` : name);
