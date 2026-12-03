"use client";

const idOf = (v) => (v && typeof v === "object" ? v._id || null : v || null);

export function customerLeadHref(lead) {
  const customerId = idOf(lead?.customer_id);
  const leadId = idOf(lead?._id);
  return customerId && leadId ? `/dealer/customers/${customerId}?tab=leads&lead=${leadId}` : null;
}

export async function customerLeadHrefById(leadId) {
  try {
    const res = await fetch(`/api/leads/${leadId}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
    });
    const data = await res.json().catch(() => ({}));
    return res.ok && data?.lead ? { href: customerLeadHref(data.lead), lead: data.lead } : { href: null, lead: null };
  } catch {
    return { href: null, lead: null };
  }
}

export function markLeadRead(leadId) {
  if (!leadId) return;
  fetch("/api/conversations/mark-read", {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
    body: JSON.stringify({ lead_id: leadId }),
  }).catch(() => {});
}
