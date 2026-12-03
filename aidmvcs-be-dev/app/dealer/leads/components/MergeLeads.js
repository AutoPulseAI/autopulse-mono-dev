"use client";
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Form, Modal, Spinner, Table } from "react-bootstrap";
import { Avatar, IconLabel } from "../../components/AppIcon";
import "../duplicates/duplicates.css";

async function post(body) {
  const res = await fetch("/api/leads/merge", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}

const day = (d) => (d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "-");
const DEPT = { sales: "Sales", service: "Service", parts: "Parts" };

function bestKeeper(rows) {
  const open = rows.filter((r) => r.open);
  const pool = open.length ? open : rows;
  return [...pool].sort((a, b) => Boolean(b.owner) - Boolean(a.owner) || new Date(a.created_at || 0) - new Date(b.created_at || 0))[0]?._id || null;
}

export function MergeDoneToast({ done, dealerId, onClose, onUndone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!done || busy || error) return undefined;
    const t = setTimeout(onClose, 12000);
    return () => clearTimeout(t);
  }, [done, busy, error, onClose]);
  if (!done) return null;
  const undo = async () => {
    setBusy(true); setError(null);
    try {
      const r = await post({ dealer_id: dealerId, action: "undo", merges: done.merges, customer_merges: done.customer_merges });
      if (!r.ok) throw new Error(r.errors?.[0] || "Could not undo");
      onUndone?.();
      onClose();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="bulk_notice" role="status">
      <div className="d-flex align-items-center gap-2">
        <i className="fa-solid fa-circle-check text-success" />
        <span>{done.merged} leads merged into one{done.customer_merges?.length ? " and their customers merged" : ""}.</span>
        <Button size="sm" variant="link" className="ms-auto" disabled={busy} onClick={undo}>{busy ? <Spinner size="sm" /> : "Undo"}</Button>
        <Button size="sm" variant="link" className="text-muted" aria-label="Close" onClick={onClose}><i className="fa-solid fa-xmark" /></Button>
      </div>
      {error && <div className="text-danger small mt-1">{error}</div>}
    </div>
  );
}

export default function MergeLeads({ show, dealerId, leadIds = null, customerId = null, onHide, onMerged }) {
  const [data, setData] = useState(null);
  const [ticked, setTicked] = useState(new Set());
  const [keep, setKeep] = useState(null);
  const [customerKeep, setCustomerKeep] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const fromCustomer = !leadIds;

  useEffect(() => {
    if (!show) return;
    setData(null); setError(null); setKeep(null);
    post({ dealer_id: dealerId, ...(leadIds ? { lead_ids: leadIds } : { customer_id: customerId }) })
      .then((d) => {
        setData(d);
        setTicked(new Set(d.leads.map((l) => l._id)));
        setKeep(d.keep_id);
        setCustomerKeep(d.customer_keep_id);
      })
      .catch((e) => setError(e.message));
  }, [show, dealerId, customerId, (leadIds || []).join(",")]);

  const rows = useMemo(() => (data?.leads || []).filter((l) => ticked.has(l._id)), [data, ticked]);
  const anyOpen = rows.some((r) => r.open);
  const depts = [...new Set(rows.map((r) => r.department))];
  const customers = (data?.customers || []).filter((c) => rows.some((r) => r.customer_id === c._id));
  const keepRow = rows.find((r) => r._id === keep);
  const problem = rows.length < 2 ? "Tick at least two leads." : depts.length > 1 ? "Sales and service leads can't be merged." : null;

  const tick = (id, on) => {
    const next = new Set(ticked);
    if (on) next.add(id); else next.delete(id);
    setTicked(next);
    const list = (data?.leads || []).filter((l) => next.has(l._id));
    if (!list.some((r) => r._id === keep) || (list.some((r) => r.open) && !list.find((r) => r._id === keep)?.open)) setKeep(bestKeeper(list));
  };

  const merge = async () => {
    setBusy(true); setError(null);
    try {
      const r = await post({ dealer_id: dealerId, action: "merge", lead_ids: rows.map((x) => x._id), keep_id: keep, customer_keep_id: customerKeep });
      onMerged?.(r);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const list = fromCustomer ? data?.leads || [] : rows;
  const cell = (r, children) => <td key={r._id} className={`text-break${r._id === keep ? " table-success" : ""}`}>{children}</td>;

  return (
    <Modal show={show} onHide={onHide} size="xl" centered scrollable>
      <Modal.Header closeButton><Modal.Title as="h5">Merge leads</Modal.Title></Modal.Header>
      <Modal.Body className="small">
        {error && <Alert variant="danger" className="py-2">{error}</Alert>}
        {!data && !error && <div className="text-center py-4"><Spinner size="sm" /></div>}
        {data && customers.length > 1 && (
          <div className="mb-3">
            <Alert variant="warning" className="py-2 mb-2">
              These leads belong to {customers.length} customers. Merging will also merge the customers into the one you keep.
            </Alert>
            <div className="table-responsive">
              <Table size="sm" className="align-middle mb-0">
                <thead><tr><th />{customers.map((c) => (
                  <th key={c._id}><Form.Check type="radio" id={`ck-${c._id}`} name="customer_keep" checked={customerKeep === c._id}
                    onChange={() => setCustomerKeep(c._id)}
                    label={<span className="ap_person"><Avatar name={c.name} small /><span>{c.name || "(no name)"}{customerKeep === c._id && <span className="dup_keep">Keep</span>}</span></span>} /></th>))}</tr></thead>
                <tbody>
                  <tr><td className="fw-semibold"><IconLabel name="phone">Phone</IconLabel></td>{customers.map((c) => <td key={c._id}>{c.phones.join(", ") || "Not set"}</td>)}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="email">Email</IconLabel></td>{customers.map((c) => <td key={c._id} className="text-break">{c.emails.join(", ") || "Not set"}</td>)}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="owner">Owner</IconLabel></td>{customers.map((c) => <td key={c._id}>{c.owner || "Unassigned"}</td>)}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="history">History</IconLabel></td>{customers.map((c) => <td key={c._id}>{c.leads} lead(s) · {c.deals} sale(s) · {c.service_visits} service visit(s)</td>)}</tr>
                </tbody>
              </Table>
            </div>
          </div>
        )}
        {data && (
          list.length < 2 && fromCustomer ? <div className="text-muted py-3">This customer has only one lead.</div> : (
            <div className="table-responsive">
              <Table size="sm" className="align-middle mb-2">
                <thead><tr><th />{list.map((r) => (
                  <th key={r._id} className={r._id === keep ? "table-success" : undefined}>
                    {fromCustomer && <Form.Check type="checkbox" id={`tk-${r._id}`} className="mb-1" checked={ticked.has(r._id)} onChange={(e) => tick(r._id, e.target.checked)} label="Merge" />}
                    <Form.Check type="radio" id={`keep-${r._id}`} name="lead_keep" checked={keep === r._id}
                      disabled={!ticked.has(r._id) || (anyOpen && !r.open)} title={anyOpen && !r.open ? "A closed lead can't be kept while an open lead is merged" : undefined}
                      onChange={() => setKeep(r._id)} label={<span>Keep this lead{keep === r._id && <span className="dup_keep">Keeps</span>}</span>} />
                  </th>))}</tr></thead>
                <tbody>
                  <tr><td className="fw-semibold"><IconLabel name="source">Source</IconLabel></td>{list.map((r) => cell(r, <>{r.source || "-"}{r.sub_source ? ` · ${r.sub_source}` : ""}</>))}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="date">Came in</IconLabel></td>{list.map((r) => cell(r, day(r.created_at)))}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="vehicle">Vehicle</IconLabel></td>{list.map((r) => cell(r, r.vehicle || "No vehicle"))}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="status">Status</IconLabel></td>{list.map((r) => cell(r, <>{r.status || "-"} <span className={`badge ${r.open ? "bg-success" : "bg-secondary"}`}>{r.open ? "Open" : "Closed"}</span></>))}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="owner">Owner</IconLabel></td>{list.map((r) => cell(r, r.owner || "Unassigned"))}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="department">Department</IconLabel></td>{list.map((r) => cell(r, DEPT[r.department] || r.department || "-"))}</tr>
                  <tr><td className="fw-semibold"><IconLabel name="reply">Last message</IconLabel></td>{list.map((r) => cell(r, r.last_message
                    ? <><span className="text-muted">{day(r.last_message.at)} · {r.last_message.from_customer ? "Customer" : "Dealership"}:</span> {r.last_message.text || "-"}</>
                    : "No messages"))}</tr>
                </tbody>
              </Table>
            </div>
          )
        )}
        {data && !problem && keepRow && (
          <ul className="mb-0 text-muted">
            <li>{rows.length} leads become one: the {keepRow.source || "kept"} lead from {day(keepRow.created_at)}{keepRow.owner ? `, owned by ${keepRow.owner}` : ""}.</li>
            <li>All messages, notes, appointments, trade-ins and tasks move into it. Its status and AI follow-ups carry on.</li>
            <li>The AI stops on the other leads, so the customer is never messaged twice. Undo puts everything back.</li>
          </ul>
        )}
        {data && problem && list.length >= 2 && <div className="text-danger">{problem}</div>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" size="sm" onClick={onHide} disabled={busy}>Cancel</Button>
        <Button variant="custom" size="sm" disabled={busy || !data || Boolean(problem) || !keep} onClick={merge}>
          {busy ? <Spinner size="sm" /> : `Merge ${rows.length >= 2 ? rows.length : ""} leads${customers.length > 1 ? " and customers" : ""}`}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
