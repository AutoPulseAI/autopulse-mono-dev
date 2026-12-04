export function parseDeskPhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return { value: undefined };
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  if (ten.length !== 10) return { error: 'Direct desk # must be a 10-digit US number' };
  return { value: `+1${ten}` };
}

export function parseDeskExtension(value) {
  const digits = String(value || '').replace(/\D/g, '');
  if (!digits) return { value: undefined };
  if (digits.length > 8) return { error: 'Extension can be at most 8 digits' };
  return { value: digits };
}

export function formatDeskPhone(value) {
  const d = String(value || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : String(value || '');
}
