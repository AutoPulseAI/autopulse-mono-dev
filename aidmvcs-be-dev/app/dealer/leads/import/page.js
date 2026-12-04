"use client";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { BackButton } from "../../components/backLink";

const ImportLeadsModal = dynamic(() => import("../components/ImportLeadsModal"), { ssr: false });

export default function ImportLeadsPage() {
  const router = useRouter();
  return (
    <div className="page_content">
      <div className="page_head d-flex align-items-center gap-2">
        <BackButton />
        <h4 className="mb-0">Import Leads</h4>
      </div>
      <div className="page_body">
        <div className="w_card text-muted small">Upload a CSV file of leads, pick who gets them, and follow the progress.</div>
      </div>
      <ImportLeadsModal show onHide={() => router.push("/dealer/leads")} onSuccess={() => router.push("/dealer/leads")} />
    </div>
  );
}
