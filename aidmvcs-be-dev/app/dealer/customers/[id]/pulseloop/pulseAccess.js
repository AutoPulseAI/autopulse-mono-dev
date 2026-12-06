export const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

const CLOSED = new Set(["Closed - Lost", "Closed - No Longer Owns", "Sold Delivered", "Sold - Delivered", "Duplicate"]);
export const leadIsClosed = (lead) => CLOSED.has(lead?.fe_lead_status || lead?.lead_status || lead?.status || "");

export const initialsOf = (name) => String(name || "").split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";

export const dateTime = (v) => (v ? new Date(v).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : null);
export const dateOnly = (v) => (v ? new Date(v).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : null);
export const money2 = (n) => (Number.isFinite(Number(n)) && n !== null && n !== "" ? Number(n).toLocaleString("en-US", { style: "currency", currency: "USD" }) : "$0.00");

export function timeAgo(v) {
  if (!v) return null;
  const days = Math.floor((Date.now() - new Date(v).getTime()) / 864e5);
  if (days < 1) return "today";
  if (days < 2) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return months === 1 ? "1 month ago" : `${months} months ago`;
  const years = Math.floor(months / 12);
  return years === 1 ? "1 year ago" : `${years} years ago`;
}

export const TIERS = [["platinum", "Platinum"], ["gold", "Gold"], ["silver", "Silver"], ["bronze", "Bronze"]];

export function customerSince({ customer, deals, repairOrders, leads }) {
  const times = [customer?.createdAt, ...(deals || []).map((d) => d.computed_date), ...(repairOrders || []).map((r) => r.computed_date),
    ...(leads || []).map((l) => l.createdAt)].map((v) => (v ? new Date(v).getTime() : NaN)).filter((t) => Number.isFinite(t) && t <= Date.now());
  return times.length ? new Date(Math.min(...times)) : null;
}

export function timeWithUs(since) {
  if (!since) return null;
  const months = Math.floor((Date.now() - new Date(since).getTime()) / (30.44 * 864e5));
  if (months < 1) return "new customer";
  if (months < 12) return `${months} month${months === 1 ? "" : "s"}`;
  const years = Math.floor(months / 12);
  return `${years} year${years === 1 ? "" : "s"}`;
}
