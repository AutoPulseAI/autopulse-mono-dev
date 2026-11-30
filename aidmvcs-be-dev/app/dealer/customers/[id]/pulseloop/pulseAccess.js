// Shared helpers of the PulseLoop360 customer profile (Betsy's mock-up, 29 Nov 2026).
export const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

// Closed leads for the LEADS tile ("1 open / 1 closed"): closed lost, no longer owns, sold - delivered. Everything else
// (new, contacted, appointment, sold pending, opted out...) is still open work.
const CLOSED = new Set(["Closed - Lost", "Closed - No Longer Owns", "Sold Delivered", "Sold - Delivered"]);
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
