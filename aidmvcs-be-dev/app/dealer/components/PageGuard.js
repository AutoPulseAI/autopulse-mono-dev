"use client";
import { useContext } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { PermissionsContext } from "../../hooks/PermissionsContext";
import { PAGE_PERMISSIONS as PG } from "../../lib/jobRoles";

const LEADS = ["Manage Leads", "View Assigned Leads", "View All Leads (Read Only)"];
const RULES = [
  ["/dealer/leads/assignment", ["Lead assignment rules"]],
  ["/dealer/desk-log", [PG.desk_log]], ["/dealer/vehicle", [PG.inventory]], ["/dealer/sales", [PG.sold_customers]],
  ["/dealer/service-appointments", [PG.service_appointments]], ["/dealer/service", [PG.service_customers]],
  ["/dealer/parts-inventory", [PG.parts_inventory]], ["/dealer/activity", [PG.activity]],
  ["/dealer/staff", ["Manage Employee", "Manage Employee's  Role"]], ["/dealer/roles", ["Manage Employee's  Role"]],
  ["/dealer/leads", LEADS], ["/dealer/customers", LEADS], ["/dealer/booking", LEADS], ["/dealer/ai", LEADS],
];

export default function PageGuard({ children }) {
  const pathname = usePathname() || "";
  const ctx = useContext(PermissionsContext);
  const rule = RULES.find(([p]) => pathname === p || pathname.startsWith(`${p}/`));
  if (!rule || !ctx || ctx.loading) return children;
  if (rule[1].some((n) => ctx.permissions.includes(n))) return children;
  if (rule[0] === "/dealer/desk-log" && typeof window !== "undefined" && new URLSearchParams(window.location.search).has("check_in")) return children;
  return (
    <div className="page_content">
      <div className="w_card text-center py-5 my-4">
        <i className="fa-regular fa-lock fa-2x text-muted mb-3" />
        <h5>You don&apos;t have access to this page</h5>
        <p className="text-muted mb-3">Ask your manager if you need it.</p>
        <Link href="/dealer/dashboard" className="btn btn-custom btn-sm">Go to the dashboard</Link>
      </div>
    </div>
  );
}
