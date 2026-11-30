"use client";
// All · Sales · Service at the top of a shared page (29 Nov 2026 Service workspace mockup): Dashboard, Desk Log,
// Leads, Customers, Tasks and Appointments are one page each, and this switch shows all departments (each row
// tagged) or one. It is the address's ?department=, so Back and links keep it. Shown only where the
// 'service_workspace' feature is visible; everyone else sees the page as before.
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ButtonGroup, Button } from "react-bootstrap";
import { serviceWorkspaceVisible } from "../service-desk/serviceAccess";

export const DEPTS = [["", "All"], ["sales", "Sales"], ["service", "Service"]];

export default function DeptSwitch({ value, onChange, param = "department", className = "" }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [visible, setVisible] = useState(false);
  useEffect(() => { setVisible(serviceWorkspaceVisible()); }, []);
  if (!visible) return null;
  const current = value ?? (params.get(param) || "");
  const pick = (d) => {
    if (onChange) onChange(d);
    const p = new URLSearchParams(params.toString());
    if (d) p.set(param, d); else p.delete(param);
    p.delete("selectedLead"); p.delete("leadId");
    if (d !== "service" && ["dms", "due"].includes(p.get("view"))) p.delete("view"); // service-only views
    router.replace(`${pathname}${p.toString() ? `?${p}` : ""}`, { scroll: false });
  };
  return (
    <ButtonGroup size="sm" className={`dept_switch ${className}`} aria-label="Department">
      {DEPTS.map(([k, label]) => (
        <Button key={k || "all"} variant={current === k ? "custom" : "outline-custom"} onClick={() => pick(k)}>{label}</Button>
      ))}
    </ButtonGroup>
  );
}
