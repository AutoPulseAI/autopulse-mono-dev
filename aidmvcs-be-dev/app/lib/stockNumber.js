export const STOCK_FIELDS = ['stockNumber', 'stocknumber', 'stock', 'stock_number', 'stockNo', 'stockno'];

export function stockOf(car) {
  for (const f of STOCK_FIELDS) {
    const v = car?.[f];
    if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
  }
  return null;
}
