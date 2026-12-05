import crypto from 'node:crypto';

function key() {
  const raw = String(process.env.FIELD_ENCRYPTION_KEY || '').trim();
  if (!raw) return null;
  const buf = Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}

export const encryptionReady = () => Boolean(key());

export function encryptField(plain) {
  const k = key();
  if (!k) throw Object.assign(new Error('FIELD_ENCRYPTION_KEY is not set on the server'), { status: 503 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decryptField(stored) {
  const k = key();
  const [v, iv, tag, data] = String(stored || '').split(':');
  if (!k || v !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
