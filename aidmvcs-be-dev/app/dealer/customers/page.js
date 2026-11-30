"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import CustomerList from "./components/CustomerList";
import { useCan } from "../../hooks/PermissionsContext";
import DeptSwitch from "../components/DeptSwitch";

// ?department=sales | service (29 Nov 2026 Service workspace mockup): that department's customers only - Sales:
// a sales lead or a car bought (DMS deals); Service: a service lead or a repair order / service appointment (DMS).
function CustomersContent() {
  const canReview = useCan("Manage Leads");
  const d = useSearchParams().get("department");
  const department = d === "sales" || d === "service" ? d : "";
  return (
    <div className="page_content">
      <div className="page_head">
        <div className="row align-items-center">
          <div className="col-12 d-flex align-items-center">
            <h3 className="page_title mb-0 me-2">Customers</h3>
            <DeptSwitch className="me-auto" />
            {canReview && (
              <Link href="/dealer/customers/duplicates" className="btn btn-sm btn-outline-custom">
                <i className="fa-regular fa-clone me-1" />Possible duplicates
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="page_body">
        <CustomerList department={department} />
      </div>
    </div>
  );
}

export default function CustomersPage() {
  return <Suspense fallback={null}><CustomersContent /></Suspense>;
}
