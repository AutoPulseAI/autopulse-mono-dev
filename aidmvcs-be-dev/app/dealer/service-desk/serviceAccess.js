// The Service workspace (29 Nov 2026, local mockup for Betsy / Bibi): while the 'service_workspace' feature is at
// level 'admin' (app/lib/reporting/featureFlags.js) only a super admin - directly or through "login as" - sees the
// new side menu and the Service pages; everyone else sees the menu exactly as before. The API checks again.
import { featureLevel } from "../../lib/reporting/featureFlags";

export function serviceWorkspaceVisible() {
  if (typeof window === "undefined") return false;
  if (featureLevel("service_workspace") !== "admin") return true;
  try {
    const token = localStorage.getItem("dealertoken") || "";
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return payload?.type === "admin" || payload?.impersonator_type === "admin";
  } catch {
    return false;
  }
}

// Which departments the dealership works: "both" (default), "sales" or "service". Until the dealer setting exists the
// mockup's "Menu as" switch picks it, kept in this browser only.
export const MENU_PLANS = [["both", "Sales + Service"], ["sales", "Sales only"], ["service", "Service only"]];
const KEY = "ap_menu_plan";
export function readMenuPlan() {
  try { const v = localStorage.getItem(KEY); return MENU_PLANS.some(([k]) => k === v) ? v : "both"; } catch { return "both"; }
}
export function saveMenuPlan(v) {
  try { localStorage.setItem(KEY, v); } catch { /* private window: the switch still works for this page */ }
}

const token = () => (typeof window !== "undefined" ? localStorage.getItem("dealertoken") : null);
export async function serviceGet(params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== "")).toString();
  const res = await fetch(`/api/service-desk?${q}`, { cache: "no-store",
    headers: token() ? { Authorization: `Bearer ${token()}` } : {} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `Request failed (${res.status})`);
  return data;
}
