"use client";
import { useRouter } from "next/navigation";
import LeadForm from "../components/LeadForm";
import { BackButton } from "../../components/backLink";

export default function AddLeadPage() {
  const router = useRouter();
  return (
    <div className="page_content">
      <div className="page_head d-flex align-items-center gap-2">
        <BackButton />
        <h4 className="mb-0">Add Lead</h4>
      </div>
      <div className="page_body">
        <LeadForm editLead={{}} setEditLead={() => router.push("/dealer/leads")} />
      </div>
    </div>
  );
}
