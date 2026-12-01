// A customer's postal addresses that are not removed. A removed address stays on the customer with is_deleted
// (soft delete, the user 29 Nov 2026) so it can be put back; every reader shows and uses only these.
export function liveAddresses(customer) {
  return (customer?.addresses || []).filter((a) => !a?.is_deleted);
}

export function primaryAddress(customer) {
  const list = liveAddresses(customer);
  return list.find((a) => a.is_primary) || list[0] || null;
}
