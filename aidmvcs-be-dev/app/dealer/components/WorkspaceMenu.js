"use client";
// The side menu with the Service workspace (29 Nov 2026 mockup; only where 'service_workspace' is visible).
// The pages both departments use are one item each - Dashboard, Desk Log, Leads, Customers, Tasks, Appointments - and
// each page has All · Sales · Service at the top (DeptSwitch). Only what belongs to one department sits in its
// dropdown: Sales -> Sold Customers (DMS deals); Service -> Repair Orders and Parts Inventory (DMS). A dealership sees
// the dropdowns of the departments it works ("Menu as" picks it until that is a dealer setting).
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { MENU_PLANS, readMenuPlan, saveMenuPlan } from "../service-desk/serviceAccess";
import "../service-desk/serviceDesk.css";

const SERVICE_ONLY = ["/dealer/service", "/dealer/parts-inventory"];
const SALES_ONLY = ["/dealer/sales"];

export default function WorkspaceMenu({ hasLeads, canSeeAi, hasManageLeads, showDeskLog, alerts, mine }) {
  const pathname = usePathname();
  useSearchParams();
  const [plan, setPlan] = useState("both");
  useEffect(() => { setPlan(readMenuPlan()); }, []);
  const [salesOpen, setSalesOpen] = useState(SALES_ONLY.some((p) => pathname.startsWith(p)));
  const [serviceOpen, setServiceOpen] = useState(SERVICE_ONLY.some((p) => pathname.startsWith(p)));
  const pickPlan = (v) => { setPlan(v); saveMenuPlan(v); };
  // The department a page opens on: a one-department dealership's own; "both" opens on All.
  const d = plan === "both" ? "" : plan;
  const withDept = (href) => (d ? `${href}${href.includes("?") ? "&" : "?"}department=${d}` : href);

  const item = (href, icon, label, { badge = null } = {}) => {
    const [path] = href.split("?");
    return (
      <li key={label}>
        <Link href={href} className={pathname === path ? "nav-link active" : "nav-link"}>
          <i className={`fa-regular ${icon}`}></i>{label}
          {badge > 0 && <span className="badge rounded-pill bg-danger ms-auto" title="Customers waiting on us">{badge}</span>}
        </Link>
      </li>
    );
  };
  return (
    <>
      <li className="px-3 pt-2 pb-1 ws_plan">
        <label className="small text-muted d-block mb-1" htmlFor="ws-plan">Menu as (mockup)</label>
        <select id="ws-plan" className="form-select form-select-sm" value={plan} onChange={(e) => pickPlan(e.target.value)}>
          {MENU_PLANS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </li>
      {item(withDept("/dealer/dashboard"), "fa-chart-column", "Dashboard")}
      {showDeskLog && item(withDept("/dealer/desk-log"), "fa-clipboard-list", "Desk Log")}
      {hasLeads && item(withDept(`/dealer/leads${mine ? "?assignment=my" : ""}`), "fa-magnet", "Leads")}
      {hasLeads && item(withDept("/dealer/customers"), "fa-users", "Customers")}
      {canSeeAi && item(`/dealer/ai/actions?tab=tasks${d ? `&dept=${d}` : ""}`, "fa-list-check", "Tasks", { badge: alerts })}
      {hasLeads && item(withDept(`/dealer/booking${mine ? "?assignment=my" : ""}`), "fa-calendar-check", "Appointments")}
      {plan !== "service" && (
        <Group icon="fa-handshake" label="Sales" open={salesOpen} onToggle={() => setSalesOpen(!salesOpen)}>
          {item("/dealer/sales", "fa-file-invoice-dollar", "Sold Customers")}
        </Group>
      )}
      {plan !== "sales" && (
        <Group icon="fa-screwdriver-wrench" label="Service" open={serviceOpen} onToggle={() => setServiceOpen(!serviceOpen)}>
          {item("/dealer/service", "fa-car-wrench", "Repair Orders")}
          {item("/dealer/parts-inventory", "fa-boxes-stacked", "Parts Inventory")}
        </Group>
      )}
      {canSeeAi && item("/dealer/ai/messages", "fa-message-bot", "AI Messages")}
      {canSeeAi && item("/dealer/ai/insights", "fa-chart-line", "AI Insights")}
      {hasManageLeads && item("/dealer/campaigns", "fa-bullhorn", "Campaigns")}
    </>
  );
}

function Group({ icon, label, open, onToggle, children }) {
  return (
    <li className="submenu">
      <button className={`nav-link submenu-toggle ${open ? "open" : ""}`} onClick={onToggle} aria-expanded={open}>
        <i className={`fa-regular ${icon}`}></i>{label}
        <i className={`fa-solid fa-chevron-${open ? "up" : "down"} ms-auto`}></i>
      </button>
      {open && <ul className="submenu-list">{children}</ul>}
    </li>
  );
}
