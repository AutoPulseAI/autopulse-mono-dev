"use client";
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Form, Modal, Spinner, Table } from "react-bootstrap";

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });
const leadLabel = (l) => [[l.vehicle_year, l.vehicle_make, l.vehicle_model].filter(Boolean).join(" ") || "No vehicle",
  l.fe_lead_status, l.createdAt ? new Date(l.createdAt).toLocaleDateString("en-US") : null].filter(Boolean).join(" · ");

export default function ExportFormButton({ customerId, dealerId, asTool = false, onMessage, pill = null, leadId = null }) {
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState([]);
  const [dealId, setDealId] = useState(leadId);
  const [forms, setForms] = useState(null);
  const [leads, setLeads] = useState([]);
  const [checking, setChecking] = useState(null);
  const [blanks, setBlanks] = useState(null);
  const [typed, setTyped] = useState({});
  const [busy, setBusy] = useState(false);
  const [checkError, setCheckError] = useState(null);
  const [ownMessage, setOwnMessage] = useState(null);
  const [remember, setRemember] = useState(true);
  const [details, setDetails] = useState(null);

  const message = onMessage ? null : ownMessage;
  const setMessage = (m) => (onMessage ? onMessage(m) : setOwnMessage(m));

  const loadLists = async () => {
    if (forms || !dealerId) return;
    try {
      const [f, l] = await Promise.all([
        fetch(`/api/forms/templates?dealer_id=${dealerId}&usable=1`, { headers: auth() }).then((r) => r.json()),
        fetch(`/api/leads?${new URLSearchParams({ dealer_id: dealerId, customer_id: customerId, page: "1", limit: "50" })}`,
          { headers: auth() }).then((r) => r.json()),
      ]);
      setForms(f.templates || []);
      setLeads(l.data || []);
      setDealId((d) => d || l.data?.[0]?._id || null);
    } catch { setForms([]); }
  };

  const post = (form, leadId, extra) => fetch("/api/forms/export", { method: "POST",
    headers: { ...auth(), "Content-Type": "application/json" },
    body: JSON.stringify({ dealer_id: dealerId, template_id: form.id, customer_id: customerId, lead_id: leadId || null, ...extra }) });

  useEffect(() => {
    if (!checking) return undefined;
    let live = true;
    setBlanks(null); setCheckError(null); setTyped({});
    post(checking.form, checking.lead_id, { check: true })
      .then(async (res) => { const d = await res.json().catch(() => ({})); if (!res.ok) throw new Error(d.error || `Could not load the form (${res.status})`); return d; })
      .then((d) => { if (live) setBlanks(d.fields || []); })
      .catch((e) => { if (live) setCheckError(e.message); });
    return () => { live = false; };
  }, [checking?.form?.id, checking?.lead_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const valueOf = (b) => (Object.hasOwn(typed, b.id) ? typed[b.id] : b.value);
  const changed = (blanks || []).filter((b) => !b.hand && Object.hasOwn(typed, b.id) && typed[b.id] !== b.value);

  const printPicked = async () => {
    const list = (shown || []).filter((f) => picked.includes(f.id));
    setBusy(true);
    let done = 0;
    const failed = [];
    for (const form of list) {
      try {
        const res = await post(form, dealId, {});
        if (!res.ok) throw new Error();
        const url = URL.createObjectURL(await res.blob());
        const frame = document.createElement("iframe");
        frame.style.position = "fixed"; frame.style.width = "0"; frame.style.height = "0"; frame.style.border = "0";
        frame.src = url;
        await new Promise((resolve) => {
          frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { window.open(url, "_blank"); } resolve(); };
          document.body.appendChild(frame);
        });
        setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 120000);
        done += 1;
      } catch { failed.push(form.name); }
    }
    setBusy(false);
    setPicking(false);
    setPicked([]);
    setMessage({ variant: failed.length ? "warning" : "success", text: `${done} form(s) sent to print.${failed.length ? ` Could not print: ${failed.join(", ")}.` : ""}` });
  };

  const exportForm = async (print) => {
    const { form, lead_id: leadId } = checking;
    setBusy(true); setCheckError(null);
    try {
      const overrides = Object.fromEntries(changed.map((b) => [b.id, typed[b.id]]));
      const res = await post(form, leadId, { overrides, remember });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `Could not export (${res.status})`);
      const name = decodeURIComponent((res.headers.get("Content-Disposition") || "").match(/filename="([^"]+)"/)?.[1] || `${form.name}.pdf`);
      const url = URL.createObjectURL(await res.blob());
      if (print) {
        const frame = document.createElement("iframe");
        frame.style.position = "fixed"; frame.style.width = "0"; frame.style.height = "0"; frame.style.border = "0";
        frame.src = url;
        frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { window.open(url, "_blank"); } };
        document.body.appendChild(frame);
        setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 120000);
      } else {
        const a = document.createElement("a"); a.href = url; a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }
      const unprintable = decodeURIComponent(res.headers.get("X-Unprintable") || "");
      setMessage({ variant: "success", text: `${form.name} ${print ? "sent to print" : "downloaded"} `
        + `(${res.headers.get("X-Filled") || 0} blanks filled${changed.length ? `, ${changed.length} typed by you` : ""}).`
        + (unprintable ? ` Write these by hand (letters the form can't print): ${unprintable}.` : "") });
      setChecking(null);
    } catch (e) { setCheckError(e.message); } finally { setBusy(false); }
  };

  const openDetails = async () => {
    setDetails({ lead_id: dealId || leads[0]?._id || null, fields: null, edits: {} });
    try {
      const q = new URLSearchParams({ dealer_id: dealerId, customer_id: customerId, ...(dealId || leads[0]?._id ? { lead_id: dealId || leads[0]._id } : {}) });
      const res = await fetch(`/api/forms/details?${q}`, { headers: auth() });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Could not load the details (${res.status})`);
      setDetails((x) => x && { ...x, fields: d.fields });
    } catch (e) { setDetails((x) => x && { ...x, error: e.message, fields: [] }); }
  };
  const detailValue = (f) => (Object.hasOwn(details.edits, f.key) ? details.edits[f.key] : f.saved || f.crm);
  const saveDetails = async () => {
    const values = Object.fromEntries(Object.entries(details.edits).map(([k, val]) => {
      const f = details.fields.find((x) => x.key === k);
      return [k, String(val).trim() === f.crm ? "" : val];
    }));
    setBusy(true);
    try {
      const res = await fetch("/api/forms/details", { method: "PUT", headers: { ...auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ dealer_id: dealerId, customer_id: customerId, lead_id: details.lead_id, values }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Could not save (${res.status})`);
      setDetails(null);
      setMessage({ variant: "success", text: "Details saved. Every form for this customer now prints them." });
    } catch (e) { setDetails((x) => ({ ...x, error: e.message })); } finally { setBusy(false); }
  };
  const groups = details?.fields ? [...new Set(details.fields.map((f) => f.group))] : [];

  const choose = (form) => { setPicking(false); setChecking({ form, lead_id: dealId || leads[0]?._id || null }); };
  const open = () => { setPicking(true); setPicked([]); loadLists(); };
  const fillable = (blanks || []).filter((b) => !b.hand);
  const byHand = (blanks || []).filter((b) => b.hand);
  const shown = forms && pill?.match ? forms.filter((f) => pill.match.test(f.name || "")) : forms;

  return (
    <>
      {pill ? (
        <button type="button" disabled={busy} className={pill.className || "pl_pill"} title={pill.title || pill.label} onClick={open}>
          {busy ? <Spinner size="sm" /> : pill.label}
        </button>
      ) : (
        <Button variant={asTool ? "link" : "outline-custom"} size="sm" disabled={busy} className={asTool ? "cp_tool act_forms" : ""}
          title="Print forms" onClick={open}>
          {busy ? <Spinner size="sm" /> : <><i className={`${asTool ? "fa-duotone" : "fa-regular"} fa-file-pdf${asTool ? "" : " me-2"}`} />{asTool ? "Forms" : "Export to form"}</>}
        </Button>
      )}
      <Modal show={picking && !details} onHide={() => !busy && setPicking(false)} size="lg" centered scrollable>
        <Modal.Header closeButton><Modal.Title as="h5">Please Select a Form</Modal.Title></Modal.Header>
        <Modal.Body className="p-0">
          {leads.length > 1 && (
            <div className="px-3 pt-3">
              <Form.Label className="mb-1 small fw-semibold">Deal</Form.Label>
              <Form.Select size="sm" value={dealId || ""} onChange={(e) => setDealId(e.target.value)}>
                {leads.map((l) => <option key={l._id} value={l._id}>{leadLabel(l)}</option>)}
              </Form.Select>
            </div>
          )}
          <div className="d-flex align-items-center px-3 py-2 border-bottom">
            <Form.Check id="forms-all" label={<strong>Select All</strong>} disabled={!shown?.length}
              checked={!!shown?.length && picked.length === shown.length}
              onChange={(e) => setPicked(e.target.checked ? (shown || []).map((f) => f.id) : [])} />
            <Button variant="outline-custom" size="sm" className="ms-auto me-2" disabled={busy} onClick={openDetails}
              title="Type the customer and vehicle details once; every form uses them">
              <i className="fa-solid fa-id-card me-1" />Customer &amp; vehicle details</Button>
            <Button variant="custom" size="sm" disabled={busy || !picked.length} onClick={printPicked}>
              {busy ? <Spinner size="sm" /> : <><i className="fa-solid fa-print me-1" />Print{picked.length ? ` (${picked.length})` : ""}</>}
            </Button>
          </div>
          {forms === null && <div className="text-center p-4"><Spinner animation="border" /></div>}
          {shown?.length === 0 && <p className="small text-muted p-3 mb-0">{pill?.match ? (pill.empty || "No matching form yet - add it in Admin → Forms Library.") : "No forms yet - upload them in Admin → Forms Library."}</p>}
          {shown?.map((f) => (
            <div key={f.id} className="d-flex align-items-center gap-3 px-3 py-2 border-bottom">
              <Form.Check aria-label={`Select ${f.name}`} checked={picked.includes(f.id)}
                onChange={(e) => setPicked((p) => (e.target.checked ? [...p, f.id] : p.filter((x) => x !== f.id)))} />
              <button type="button" className="btn btn-link p-0 text-start text-decoration-none" onClick={() => choose(f)}
                title="Check the blanks, then print or download">{f.name}</button>
            </div>
          ))}
        </Modal.Body>
      </Modal>
      {message && (
        <Alert variant={message.variant} dismissible onClose={() => setOwnMessage(null)} className="py-1 px-2 small mb-0 mt-1 w-100">
          {message.text}
        </Alert>
      )}
      <Modal show={!!details} onHide={() => !busy && setDetails(null)} size="lg" centered scrollable>
        <Modal.Header closeButton><Modal.Title as="h6">Customer &amp; vehicle details for forms</Modal.Title></Modal.Header>
        <Modal.Body className="small">
          {details?.error && <Alert variant="danger" className="py-2">{details.error}</Alert>}
          {details && !details.fields && <div className="text-center p-4"><Spinner animation="border" /></div>}
          {details?.fields && (
            <>
              <p className="text-muted mb-2">Type each detail once. Every form printed for this customer{leads.length > 1 ? " and this deal" : ""} uses it.
                Grey text is what the CRM already has.</p>
              {groups.map((g) => (
                <div key={g} className="mb-3">
                  <div className="fw-semibold mb-1">{g}</div>
                  <div className="row g-2">
                    {details.fields.filter((f) => f.group === g).map((f) => (
                      <div key={f.key} className="col-md-4 col-sm-6">
                        <Form.Label htmlFor={`fd-${f.key}`} className="mb-0 text-muted">{f.label}</Form.Label>
                        <Form.Control id={`fd-${f.key}`} size="sm" maxLength={200} value={detailValue(f)} placeholder={f.crm || "Not on file"}
                          className={f.saved || Object.hasOwn(details.edits, f.key) ? "border-primary" : undefined}
                          onChange={(e) => setDetails((x) => ({ ...x, edits: { ...x.edits, [f.key]: e.target.value } }))} />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button size="sm" variant="outline-secondary" disabled={busy} onClick={() => setDetails(null)}>Cancel</Button>
          <Button size="sm" variant="custom" disabled={busy || !details?.fields || !Object.keys(details?.edits || {}).length} onClick={saveDetails}>
            {busy ? <Spinner size="sm" /> : "Save"}</Button>
        </Modal.Footer>
      </Modal>
      <Modal show={!!checking} onHide={() => !busy && setChecking(null)} size="lg" centered scrollable>
        <Modal.Header closeButton>
          <Modal.Title as="h6">{checking?.form.name}: check before printing</Modal.Title>
        </Modal.Header>
        <Modal.Body className="small">
          {leads.length > 1 && (
            <Form.Group className="mb-3">
              <Form.Label className="mb-1 fw-semibold">Deal</Form.Label>
              <Form.Select size="sm" value={checking?.lead_id || ""} onChange={(e) => setChecking((c) => ({ ...c, lead_id: e.target.value }))}>
                {leads.map((l) => <option key={l._id} value={l._id}>{leadLabel(l)}</option>)}
              </Form.Select>
              <Form.Text>Its vehicle, trade-ins and salesperson go into the form.</Form.Text>
            </Form.Group>
          )}
          {checkError && <Alert variant="danger" className="py-2">{checkError}</Alert>}
          {!blanks && !checkError && <div className="text-center p-4"><Spinner animation="border" /></div>}
          {blanks && (
            <>
              <p className="text-muted mb-2">Each blank shows what will be printed in it. Change any value, or type into an empty
                one; leave it empty to leave the blank empty.</p>
              <Table size="sm" className="align-middle mb-2">
                <thead><tr><th style={{ width: 36 }}>#</th><th>Blank on the form</th><th style={{ width: "50%" }}>Will print</th></tr></thead>
                <tbody>
                  {fillable.map((b) => (
                    <tr key={b.id}>
                      <td className="text-muted">{b.n}</td>
                      <td>{b.label}{b.page > 1 ? <span className="text-muted"> · p.{b.page}</span> : null}
                        {b.auto ? <div className="text-muted">{b.fills_with}</div> : <div className="text-muted">{b.remembered ? "typed before for this customer" : "not on file - type it if needed"}</div>}</td>
                      <td>
                        <Form.Control size="sm" value={valueOf(b)} maxLength={300} placeholder={b.auto ? "No data on file" : "Leave empty"}
                          onChange={(e) => setTyped((t) => ({ ...t, [b.id]: e.target.value }))}
                          className={Object.hasOwn(typed, b.id) && typed[b.id] !== b.value ? "border-warning" : undefined} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              {byHand.length > 0 && (
                <div className="text-muted">Done by hand on paper: {byHand.map((b) => (
                  <Badge key={b.id} bg="light" text="dark" className="me-1 fw-normal">{b.label}</Badge>))}</div>
              )}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Form.Check id="forms-remember" className="small me-auto" checked={remember} onChange={(e) => setRemember(e.target.checked)}
            label={`Use what I type on this customer's other forms${changed.length ? ` (${changed.length} typed)` : ""}`} />
          <Button size="sm" variant="outline-secondary" disabled={busy} onClick={() => setChecking(null)}>Cancel</Button>
          <Button size="sm" variant="outline-custom" disabled={busy || !blanks} onClick={() => exportForm(false)}>
            <i className="fa-solid fa-download me-1" />Download</Button>
          <Button size="sm" variant="custom" disabled={busy || !blanks} onClick={() => exportForm(true)}>
            {busy ? <Spinner size="sm" /> : <><i className="fa-solid fa-print me-1" />Print</>}</Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
