"use client";
// Leads > Actions > Bulk history (SOW Deliverable B b5: bulk "audit trail"; the user's design of 24 Nov 2026): every
// bulk change - when, who, what, how many, result - with filters in the Leads filters' style, each change's leads
// (before -> after, why one failed) and Undo for reassignments. Data: /api/leads/bulk-history.
// 29 Nov 2026 (the user): one plain log table (date, change, changed to, done by, leads, changed / already so / failed,
// status) with View opening that change's leads in a window and Undo; the kind of change in one dropdown; plain, CRM-like colours (29 Nov: chips looked cartoonish).
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Form, Modal, Table } from "react-bootstrap";
import "./bulkHistory.css";
import { useUser } from "../../context/UserContext";
import { useCan } from "../../../hooks/PermissionsContext";
import { formatTimestamp } from "../../../utils/dateUtils";
import { statusLabel } from "@lib/statusLabels";
import { ListPages, SkeletonRows } from "../components/BulkAssign";
import DateRangePickerComponent from "../../components/DateRangePicker";

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });
const changeText = (r) => ({
  reassign: `Reassign → ${r.to_label || "Unassigned"}`,
  status: `Status → ${statusLabel(r.to_label) || r.to_label}`,
  department: `Department → ${r.to_label}`,
  lead_source: `Lead source → ${r.to_label || "None"}`,
  campaign: `Campaign → ${r.to_label || "None"}`,
  sub_source: `Sub-source → ${r.to_label || "None"}`,
  contact_type: `Up type → ${({ internet: "Internet", phone: "Phone Up", walk_in: "Walk-In" })[r.to_label] || r.to_label || "None"}`,
  note: `Note: "${r.to_label || ""}"`,
  task: `Call task: "${r.to_label || ""}"`,
}[r.action] || r.action);
const EMPTY = { q: "", by: "", action: "", result: "", dateRange: { startDate: null, endDate: null } };

// Each kind of change: chip label, icon, colour.
const KINDS = [
  ["reassign", "Reassign", "fa-user-group", "#2563eb"], ["status", "Status", "fa-circle-half-stroke", "#7c3aed"],
  ["department", "Department", "fa-building", "#0d9488"], ["lead_source", "Lead source", "fa-filter", "#ea580c"],
  ["sub_source", "Sub-source", "fa-sitemap", "#ca8a04"], ["contact_type", "Up type", "fa-tag", "#4f46e5"],
  ["campaign", "Campaign", "fa-bullhorn", "#db2777"], ["note", "Note", "fa-note-sticky", "#d97706"], ["task", "Call task", "fa-phone", "#16a34a"],
];
const kindOf = (a) => KINDS.find(([k]) => k === a) || [a, a, "fa-bolt", "#64748b"];
const leadsText = (n) => `${Number(n || 0).toLocaleString()} ${n === 1 ? "lead" : "leads"}`;
// The change as one sentence: what was done to how many leads.
function sentence(r) {
  const n = <b>{leadsText(r.leads)}</b>;
  const to = (t) => <b>{t}</b>;
  switch (r.action) {
    case "reassign": return <>Reassigned {n} to {to(r.to_label || "Unassigned")}</>;
    case "status": return <>Changed {n} to {to(statusLabel(r.to_label) || r.to_label)}</>;
    case "department": return <>Moved {n} to {to(r.to_label)}</>;
    case "lead_source": return <>Set the lead source of {n} to {to(r.to_label || "None")}</>;
    case "sub_source": return <>Set the sub-source of {n} to {to(r.to_label || "None")}</>;
    case "contact_type": return <>Set the up type of {n} to {to(({ internet: "Internet", phone: "Phone Up", walk_in: "Walk-In" })[r.to_label] || r.to_label || "None")}</>;
    case "campaign": return r.to_label ? <>Put {n} in the campaign {to(r.to_label)}</> : <>Took {n} out of their campaign</>;
    case "note": return <>Added a note to {n}: <i>&ldquo;{r.to_label}&rdquo;</i></>;
    case "task": return <>Created a call task on {n}: <i>&ldquo;{r.to_label}&rdquo;</i></>;
    default: return <>{changeText(r)} ({leadsText(r.leads)})</>;
  }
}
// What the leads were changed to, as plain text (the table's "Changed to" column).
function toText(r) {
  switch (r.action) {
    case "reassign": return r.to_label || "Unassigned";
    case "status": return statusLabel(r.to_label) || r.to_label || "";
    case "contact_type": return ({ internet: "Internet", phone: "Phone Up", walk_in: "Walk-In" })[r.to_label] || r.to_label || "None";
    case "note": case "task": return `“${r.to_label || ""}”`;
    default: return r.to_label || "None";
  }
}

export default function BulkHistoryPage() {
  const router = useRouter();
  const { user, dealerParent } = useUser();
  const dealerId = (dealerParent || user)?.id;
  const timezone = (dealerParent || user)?.dealer_account_information?.time_zone || "America/New_York";
  const canAssign = useCan("Assign Leads");
  const canManage = useCan("Manage Leads");
  // Undo a reassignment needs Assign Leads, any other change Manage Leads (the undo API checks the same).
  const mayUndo = (r) => r.can_undo && (r.action === "reassign" ? canAssign : canManage);
  const [inputs, setInputs] = useState(EMPTY);
  const [applied, setApplied] = useState(inputs);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null); // { row, items, pagination }
  const [openPage, setOpenPage] = useState(1);
  const [confirmUndo, setConfirmUndo] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async () => {
    if (!dealerId) return;
    setLoading(true); setError(null);
    const q = new URLSearchParams({ dealer_id: dealerId, page: String(page), limit: "10" });
    if (applied.q) q.set("q", applied.q);
    // The app's own date range picker (dealer-local days), as on the Leads list.
    if (applied.dateRange?.startDate) q.set("from", applied.dateRange.startDate.toISOString());
    if (applied.dateRange?.endDate) q.set("to", applied.dateRange.endDate.toISOString());
    if (applied.by) q.set("by", applied.by);
    if (applied.action) q.set("action", applied.action);
    if (applied.result) q.set("result", applied.result);
    try {
      const res = await fetch(`/api/leads/bulk-history?${q}`, { headers: auth() });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || body.message || "Could not load the bulk history");
      setData(body);
    } catch (e) { setError(e.message); } finally { setLoading(false); }
  }, [dealerId, page, applied]);
  useEffect(() => { load(); }, [load]);

  const openRow = useCallback(async (row, p = 1) => {
    setOpenPage(p);
    setOpen({ row, items: null, pagination: null }); // skeleton while it loads
    try {
      const res = await fetch(`/api/leads/bulk-history?dealer_id=${dealerId}&id=${row._id}&page=${p}&limit=25`, { headers: auth() });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not open this change");
      setOpen(body);
    } catch (e) { setError(e.message); }
  }, [dealerId]);

  const undo = async (row) => {
    setConfirmUndo(null);
    try {
      const res = await fetch(`/api/leads/bulk-history/${row._id}/undo`, { method: "POST", headers: { ...auth(), "Content-Type": "application/json" }, body: "{}" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Could not undo");
      setNotice({ variant: "success", text: `Undone: ${body.restored} ${body.restored === 1 ? "lead is" : "leads are"} back as before${body.changed_since ? `, ${body.changed_since} changed since (left alone)` : ""}${body.failed ? `, ${body.failed} failed` : ""}.` });
      load();
    } catch (e) { setNotice({ variant: "danger", text: e.message }); }
  };

  const search = () => { setPage(1); setApplied(inputs); };
  const applyNow = (patch) => { const next = { ...inputs, ...patch }; setInputs(next); setPage(1); setApplied(next); };
  useEffect(() => {
    if (inputs.q === applied.q) return undefined;
    const t = setTimeout(() => { setPage(1); setApplied((a) => ({ ...a, q: inputs.q })); }, 450);
    return () => clearTimeout(t);
  }, [inputs.q, applied.q]);
  const clear = () => { setInputs(EMPTY); setPage(1); setApplied(EMPTY); };
  const set = (key) => (e) => setInputs((prev) => ({ ...prev, [key]: e.target.value }));
  const rows = data?.rows || [];

  return (
    <div className="page_content">
      <div className="page_head">
        <div className="d-flex align-items-center">
          <Button variant="secondary" size="sm" className="me-2" onClick={() => router.push("/dealer/leads")} aria-label="Back to Leads">
            <i className="fa-solid fa-arrow-left"></i>
          </Button>
          <h3 className="page_title mb-0">Bulk history</h3>
        </div>
      </div>
      <div className="page_body">
        {notice && <Alert variant={notice.variant} dismissible onClose={() => setNotice(null)}>{notice.text}</Alert>}
        {error && <Alert variant="danger" dismissible onClose={() => setError(null)}>{error}</Alert>}
        <div className="w_card bh_card">
          <div className="bh_toolbar">
            <div className="bh_search">
              <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
              <Form.Control size="sm" placeholder="Find a lead: name, phone or email" value={inputs.q} onChange={set("q")}
                onKeyDown={(e) => { if (e.key === "Enter") search(); }} aria-label="Lead name, phone or email" />
            </div>
            <div className="bh_dates">
              <DateRangePickerComponent dateRange={inputs.dateRange} timezone={timezone} className="w-100"
                onDateRangeChange={({ startDate, endDate }) => applyNow({ dateRange: { startDate, endDate } })} />
            </div>
            <Form.Select size="sm" className="bh_select" value={inputs.by} onChange={(e) => applyNow({ by: e.target.value })} aria-label="Done by">
              <option value="">Done by: anyone</option>
              {(data?.people || []).map((p) => <option key={p} value={p}>{p}</option>)}
            </Form.Select>
            <Form.Select size="sm" className="bh_select" value={inputs.action} onChange={(e) => applyNow({ action: e.target.value })} aria-label="Kind of change">
              <option value="">All changes</option>
              {KINDS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </Form.Select>
            <Form.Select size="sm" className="bh_select" value={inputs.result} onChange={(e) => applyNow({ result: e.target.value })} aria-label="Result">
              <option value="">All results</option>
              <option value="done">Done, nothing failed</option>
              <option value="failed">With failures</option>
              <option value="undone">Undone</option>
            </Form.Select>
            <Button variant="link" size="sm" className="bh_clear" onClick={clear}>Clear</Button>
          </div>
          {data?.pagination && !loading && (
            <div className="bh_count">{data.pagination.totalItems.toLocaleString()} {data.pagination.totalItems === 1 ? "change" : "changes"}</div>
          )}

          {/* A plain log table, as in the CRMs the dealers know (29 Nov 2026); View opens the change's leads in a window. */}
          <div className="table-responsive bh_table_wrap">
            <Table hover size="sm" className="bh_table mb-0 align-middle">
              <thead>
                <tr><th>Date</th><th>Change</th><th>Changed to</th><th>Done by</th><th className="text-end">Leads affected</th>
                  <th>Result</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7}><SkeletonRows rows={6} cols={5} /></td></tr>
                ) : rows.length ? rows.map((r) => (
                  <tr key={r._id} className={r.undone_at ? "bh_undone" : undefined}>
                    <td className="text-nowrap">{formatTimestamp(r.at, timezone)}</td>
                    <td className="text-nowrap">{kindOf(r.action)[1]}</td>
                    <td className="bh_to" title={toText(r)}>{toText(r)}</td>
                    <td className="text-nowrap">{r.by_name || "—"}</td>
                    <td className="text-end">{(r.leads || 0).toLocaleString()}</td>
                    <td className="small">{r.undone_at ? `Undone${r.undone_by_name ? ` by ${r.undone_by_name}` : ""}` : (
                      <>{(r.updated || 0).toLocaleString()} changed{r.unchanged ? `, ${r.unchanged.toLocaleString()} already so` : ""}
                        {r.failed ? <span className="text-danger fw-semibold">, {r.failed.toLocaleString()} failed</span> : null}</>
                    )}</td>
                    <td className="text-end">
                      <div className="bh_btns">
                        <Button size="sm" variant="outline-custom" onClick={() => openRow(r)}>View</Button>
                        {mayUndo(r) && <Button size="sm" variant="outline-secondary" onClick={() => setConfirmUndo(r)}>Undo</Button>}
                      </div>
                    </td>
                  </tr>
                )) : (
                  <tr><td colSpan={7} className="text-center py-4 text-muted">No bulk changes found.</td></tr>
                )}
              </tbody>
            </Table>
          </div>
          <div className="d-md-flex justify-content-center mt-3">
            <ListPages current={page} total={data?.pagination?.totalPages || 1} onPage={setPage} />
          </div>
        </div>
      </div>

      <Modal show={Boolean(open)} onHide={() => setOpen(null)} size="lg" centered scrollable>
        <Modal.Header closeButton><Modal.Title as="h5">{open ? `${kindOf(open.row.action)[1]} log` : ""}</Modal.Title></Modal.Header>
        <Modal.Body>
          {open && (
            <>
              <p className="small mb-2">{sentence({ ...open.row, leads: open.pagination?.totalItems ?? open.row.leads })}
                <span className="text-muted"> · {open.row.by_name || "—"} · {formatTimestamp(open.row.at, timezone)}
                  {open.row.undone_at ? ` · Undone${open.row.undone_by_name ? ` by ${open.row.undone_by_name}` : ""}` : ""}</span></p>
              {!open.items ? <SkeletonRows rows={8} /> : (
                <Table bordered hover size="sm" className="small mb-2 align-middle bh_table">
                  <thead><tr><th>Lead</th><th>Before</th><th>After</th><th>Result</th></tr></thead>
                  <tbody>
                    {open.items.map((i) => (
                      <tr key={String(i.lead_id)}>
                        <td><a href={`/dealer/leads?selectedLead=true&leadId=${i.lead_id}`}>{i.name || "N/A"}</a></td>
                        <td>{["note", "task"].includes(open.row.action) ? "—"
                          : open.row.action === "status" ? (statusLabel(i.from_label) || "No status") : (i.from_label || "—")}</td>
                        <td>{["note", "task"].includes(open.row.action) ? (open.row.action === "note" ? "+ note" : "+ call task") : toText(open.row)}</td>
                        <td className={i.result === "failed" ? "text-danger" : i.result === "unchanged" ? "text-muted" : undefined}>
                          {i.result === "updated" ? "Changed" : i.result === "unchanged" ? "Already so" : `Failed${i.reason ? `: ${i.reason}` : ""}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              )}
              <ListPages current={openPage} total={open.pagination?.totalPages || 1} onPage={(p) => openRow(open.row, p)} size="sm" />
            </>
          )}
        </Modal.Body>
        <Modal.Footer><Button size="sm" variant="outline-custom" onClick={() => setOpen(null)}>Close</Button></Modal.Footer>
      </Modal>

      <Modal show={Boolean(confirmUndo)} onHide={() => setConfirmUndo(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h5">Undo this change?</Modal.Title></Modal.Header>
        <Modal.Body>
          {confirmUndo && <>
            <p className="mb-2">{sentence(confirmUndo)}</p>
            <p className="mb-0 text-muted small">{confirmUndo.action === "note" ? `The note is removed from ${leadsText(confirmUndo.updated)}.`
              : confirmUndo.action === "task" ? `The call task is removed from ${leadsText(confirmUndo.updated)}.`
              : `${leadsText(confirmUndo.updated)} go back to what each had before.`} A lead someone changed since is left alone.</p>
          </>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" size="sm" onClick={() => setConfirmUndo(null)}>Cancel</Button>
          <Button variant="custom" size="sm" onClick={() => undo(confirmUndo)}>Undo</Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}
