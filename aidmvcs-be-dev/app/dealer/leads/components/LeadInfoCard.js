"use client";
import { useEffect, useRef, useState } from "react";
import { Alert, Badge, Button, Form, Modal, Spinner } from "react-bootstrap";
import useAutosave, { SaveStatus } from "../../../hooks/useAutosave";
import { formatTimestamp } from "../../../utils/dateUtils";
import { leadStatusLabel } from "@lib/statusLabels";
import { upType } from "@lib/reporting/normalize";
import LeadSourcePicker from "./LeadSourcePicker";
import { DEPARTMENT_NAMES, leadDepartment } from "@lib/departmentNames";
import LeadJourney from "../../components/LeadJourney";
import OpportunityMenu from "../../components/OpportunityMenu";
import CallButton from "../../components/CallButton";
import { US_STATE_CODES } from "@lib/usStates";
import { AddressStreetInput, ZipInput } from "../../../components/AddressInput";

const TYPE_NAMES = { internet: "Internet", phone: "Phone Up", walk_in: "Walk-In" };
const TYPE_COLOR = { Internet: "#1d6fe0", "Phone Up": "#7c3aed", "Walk-In": "#2fb344", Campaign: "#f7931e" };
function statusColor(label) {
  const s = String(label || "").toLowerCase();
  if (/sold/.test(s)) return "#2fb344";
  if (/closed|lost|opt|dnd|no longer/.test(s)) return "#6c757d";
  if (/dealership action|managerial/.test(s)) return "#e5383b";
  if (/no show/.test(s)) return "#f7931e";
  if (/appointment|visit/.test(s)) return "#0ea5a5";
  if (/contact made|replied/.test(s)) return "#7c3aed";
  return "#1d6fe0";
}

const FIELDS = ["name", "phone", "email", "contact_type", "lead_source", "sub_source", "campaign", "vin", "vehicle_year", "vehicle_make", "vehicle_model", "vehicle_status", "department"];
const DEPT_COLOR = { sales: "#1f5ea8", service: "#0ea5a5", parts: "#7c5a2e" };

export function leadTypeName(lead) {
  if (lead?.contact_type && TYPE_NAMES[lead.contact_type]) return TYPE_NAMES[lead.contact_type];
  const t = upType(lead || {});
  return t === "Phone" ? "Phone Up" : t === "Walk-in" ? "Walk-In" : t;
}

const str = (v) => (v == null ? "" : String(v));
const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

export function LeadFact({ icon, label, color, muted, children }) {
  const text = typeof children === "string" ? children : undefined;
  return (
    <div className="lead_fact">
      <dt><i className={`${icon} me-1`} aria-hidden="true" />{label}</dt>
      <dd className={muted ? "text-muted" : undefined} title={text}>
        {color && <span className="lead_fact_dot" style={{ background: color }} />}<span className="text-truncate">{children}</span>
      </dd>
    </div>
  );
}

export function LeadFacts({ lead, extra = null }) {
  const type = leadTypeName(lead);
  return (
    <dl className="lead_facts">
      <LeadFact icon="fa-solid fa-tag" label="Up type" color={TYPE_COLOR[type]}>{type}</LeadFact>
      <LeadFact icon="fa-solid fa-building" label="Department" color={DEPT_COLOR[leadDepartment(lead)]}>
        {DEPARTMENT_NAMES[leadDepartment(lead)]}</LeadFact>
      <LeadFact icon="fa-solid fa-signs-post" label="Source">{lead?.lead_source || lead?.source || "Unknown source"}</LeadFact>
      <LeadFact icon="fa-solid fa-sitemap" label="Sub-source" muted={!lead?.sub_source}>{lead?.sub_source || "No sub-source"}</LeadFact>
      {lead?.campaign && <LeadFact icon="fa-solid fa-bullhorn" label="Campaign">{lead.campaign}</LeadFact>}
      {extra}
    </dl>
  );
}

function LeadPlan({ lead, timezone }) {
  const [plan, setPlan] = useState(null);
  const id = lead?._id;
  const dealerId = lead?.dealer_id;
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    setPlan(null);
    fetch(`/api/dealer-ai/actions?tab=lead&lead_id=${id}${dealerId ? `&dealer_id=${encodeURIComponent(dealerId)}` : ""}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (live) { setPlan(d); onPlan?.(d); } }).catch(() => {});
    return () => { live = false; };
  }, [id, dealerId, lead?.fe_lead_status]); // eslint-disable-line react-hooks/exhaustive-deps
  const next = plan?.next_step;
  return (
    <>
      <LeadFacts lead={lead} extra={plan && (
        <>
          <LeadFact icon="fa-solid fa-robot" label="AI type" color="#4f46e5">{plan.sales_type}</LeadFact>
          <LeadFact icon="fa-solid fa-car-side" label="Vehicle wanted" muted={!plan.vehicle_wanted}>{plan.vehicle_wanted || "Not known yet"}</LeadFact>
        </>
      )} />
      {plan && (
        <div className={`lead_next${next ? "" : " none"}`}>
          <i className={`fa-solid ${next?.who === "AI" ? "fa-robot" : next ? "fa-list-check" : "fa-road-barrier"}`} aria-hidden="true" />
          <span><strong>Next step:</strong> {next ? `${next.text}${next.at ? `, ${formatTimestamp(next.at, timezone)}` : ""}${next.who && next.who !== "AI" ? ` (${next.who})` : ""}` : "None planned"}</span>
        </div>
      )}
    </>
  );
}

export function LeadNextStep({ lead, timezone, hideFacts = false, onPlan }) {
  const [plan, setPlan] = useState(null);
  const id = lead?._id;
  const dealerId = lead?.dealer_id;
  useEffect(() => {
    if (!id) return undefined;
    let live = true;
    setPlan(null);
    fetch(`/api/dealer-ai/actions?tab=lead&lead_id=${id}${dealerId ? `&dealer_id=${encodeURIComponent(dealerId)}` : ""}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (live) { setPlan(d); onPlan?.(d); } }).catch(() => {});
    return () => { live = false; };
  }, [id, dealerId, lead?.fe_lead_status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!plan) return null;
  const ai = plan.next_ai;
  const team = plan.next_team;
  const when = (t) => (t.at ? `, ${formatTimestamp(t.at, timezone)}` : "");
  return (
    <div className="lead_next_row">
      <div className="lead_next">
        <i className="fa-solid fa-robot" aria-hidden="true" />
        <span><strong>AI next:</strong> {ai ? `${ai.text}${when(ai)}` : (plan.ai_note || "No AI message scheduled")}</span>
      </div>
      <div className={`lead_next${team ? "" : " none"}`}>
        <i className={`fa-solid ${team ? "fa-list-check" : "fa-road-barrier"}`} aria-hidden="true" />
        <span><strong>Team next:</strong> {team ? `${team.missed ? "Missed: " : ""}${team.text}${when(team)}${team.who ? ` (${team.who})` : ""}` : (plan.team_note || "No task for the team")}</span>
      </div>
      {!hideFacts && <span className="lead_next_fact"><i className="fa-solid fa-robot" aria-hidden="true" /> AI type: <strong>{plan.sales_type || "-"}</strong></span>}
      {!hideFacts && <span className="lead_next_fact"><i className="fa-solid fa-car-side" aria-hidden="true" /> Vehicle wanted: <strong>{plan.vehicle_wanted || "Not known yet"}</strong></span>}
    </div>
  );
}

function StatusPill({ lead, onStatusClick }) {
  const label = leadStatusLabel(lead) || "No status";
  const color = statusColor(label);
  return (
    <button type="button" className="lead_status_pill" onClick={onStatusClick} disabled={!onStatusClick}
      style={{ color, borderColor: `${color}55`, background: `${color}14` }} title={onStatusClick ? "Change the status" : label}>
      <span className="lead_status_dot" style={{ background: color }} />{label}
      {onStatusClick && <i className="fa-solid fa-chevron-down ms-1" style={{ fontSize: "0.65em" }} />}
    </button>
  );
}

function CampaignPicker({ dealerId, value, onChange }) {
  const [names, setNames] = useState(null);
  useEffect(() => {
    if (!dealerId) return;
    fetch(`/api/lead-sources?dealer_id=${encodeURIComponent(dealerId)}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => setNames((d?.campaigns || []).map((c) => c.name))).catch(() => setNames([]));
  }, [dealerId]);
  if (!names || (!names.length && !value)) return null;
  return (
    <Form.Group className="col-12"><Form.Label className="mb-0">Campaign</Form.Label>
      <Form.Select size="sm" value={value || ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">No campaign</option>
        {value && !names.includes(value) && <option value={value}>{value}</option>}
        {names.map((n) => <option key={n} value={n}>{n}</option>)}
      </Form.Select></Form.Group>
  );
}

function VinLookup({ dealerId, value, onChange, onPick, onCommit }) {
  const [cars, setCars] = useState([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const q = String(value || "").trim();
    if (!open || q.length < 3 || !dealerId) { setCars([]); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/inventory/lookup?dealer_id=${encodeURIComponent(dealerId)}&q=${encodeURIComponent(q)}`,
          { headers: auth(), cache: "no-store" });
        const data = res.ok ? await res.json() : { cars: [] };
        if (live) setCars(data.cars || []);
      } catch { if (live) setCars([]); }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [value, open, dealerId]);
  const name = (c) => [c.year, c.make, c.model, c.trim].filter(Boolean).join(" ");
  return (
    <div className="position-relative">
      <Form.Control size="sm" value={value} maxLength={17} placeholder="Type a VIN or stock # to search the inventory"
        autoComplete="off" onChange={(e) => { setOpen(true); onChange(e.target.value.toUpperCase()); }}
        onBlur={() => { setTimeout(() => setOpen(false), 150); setTimeout(() => onCommit?.(), 250); }} />
      {open && cars.length > 0 && (
        <div className="list-group position-absolute w-100 shadow-sm" style={{ zIndex: 5 }}>
          {cars.map((c) => (
            <button type="button" key={c.vin || c.stock_number} className="list-group-item list-group-item-action py-1 small"
              onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(c); setOpen(false); }}>
              <strong>{name(c)}</strong>{c.stock_number ? ` · stock #${c.stock_number}` : ""}{c.in_stock === false && <Badge bg="secondary" className="ms-1">Not in stock</Badge>}
              <span className="d-block text-muted">{[c.vin, c.condition, c.color].filter(Boolean).join(" · ")}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function OwnerLine({ lead, onSaved }) {
  const [info, setInfo] = useState(null);
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    let live = true;
    if (!lead?._id) return undefined;
    fetch(`/api/leads/${lead._id}/override`, { headers: auth(), cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (live) setInfo(d); }).catch(() => null);
    return () => { live = false; };
  }, [lead?._id, lead?.assigned_to]);
  if (!info) return null;
  const others = info.staff.filter((s) => s.id !== info.owner?.id);
  const start = () => { setTo(others[0]?.id || ""); setReason(""); setError(null); setOpen(true); };
  const save = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/leads/${lead._id}/override`, { method: "POST", headers: { ...auth(), "Content-Type": "application/json" },
        body: JSON.stringify({ to, reason, expected_owner: info.owner?.id || null }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not override");
      setOpen(false);
      onSaved?.({ ...lead, assigned_to: data.assigned_to });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="lead_owner mt-2 small">
        <div className="d-flex align-items-center gap-2" style={{ minWidth: 0 }}>
          <i className="fa-solid fa-user-tie text-muted" />
          <span className="text-muted">Owner</span>
          <strong className="text-truncate" title={info.owner?.name || "Unassigned"}>{info.owner?.name || "Unassigned"}</strong>
        </div>
        {info.can_override && others.length > 0 && (
          <Button size="sm" variant="outline-danger" className="w-100 mt-1 py-0 text-nowrap" onClick={start} title="Take this lead off its owner now">
            <i className="fa-solid fa-user-shield me-1" />Manager override
          </Button>
        )}
      </div>
      <Modal show={open} onHide={busy ? undefined : () => setOpen(false)} centered>
        <Modal.Header closeButton={!busy}><Modal.Title as="h6"><i className="fa-solid fa-user-shield text-danger me-2" />Manager override</Modal.Title></Modal.Header>
        <Modal.Body className="small">
          {error && <Alert variant="danger" className="py-2">{error}</Alert>}
          <p className="mb-2">Owned by <strong>{info.owner?.name || "nobody"}</strong>. The lead moves now, even mid-conversation.</p>
          <Form.Label className="fw-semibold mb-1">Give the lead to</Form.Label>
          <Form.Select size="sm" className="mb-2" value={to} onChange={(e) => setTo(e.target.value)} disabled={busy}>
            {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Form.Select>
          <Form.Label className="fw-semibold mb-1">Why ({info.owner ? `${info.owner.name} sees it` : "kept on the lead"})</Form.Label>
          <Form.Control as="textarea" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy}
            placeholder="e.g. Customer asked for the manager" />
          <ul className="text-muted mt-2 mb-0 ps-3">
            {info.owner && <li>{info.owner.name} sees it in the bell, with your reason.</li>}
            <li>An internal note goes into the conversation. The customer never sees it.</li>
            <li>Only a manager can undo it. The AI is not changed.</li>
          </ul>
        </Modal.Body>
        <Modal.Footer>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button size="sm" variant="danger" disabled={busy || !to || !reason.trim()} onClick={save}>
            {busy ? <Spinner size="sm" /> : "Override"}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}

function UndoReassign({ lead, onSaved }) {
  const [last, setLast] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    let live = true;
    if (!lead?._id) return undefined;
    fetch(`/api/leads/${lead._id}/undo-reassign`, { headers: auth(), cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { last: null })).then((d) => { if (live) setLast(d.last); }).catch(() => null);
    return () => { live = false; };
  }, [lead?._id, lead?.assigned_to]);
  if (!last?.can_undo && !msg) return null;
  const undo = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/leads/${lead._id}/undo-reassign`, { method: "POST", headers: auth() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not undo");
      setMsg(`Back with ${data.name || "nobody (unassigned)"}.`); setLast(null);
      onSaved?.({ ...lead, assigned_to: data.assigned_to });
    } catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  return (
    <p className="mb-0 mt-1 small text-muted">
      {msg || <>Reassigned {last.from ? `from ${last.from} ` : ""}to {last.to || "nobody"}{last.by ? ` by ${last.by}` : ""}.
        <Button size="sm" variant="link" className="p-0 ms-1" disabled={busy} onClick={undo}>
          <i className="fa-solid fa-rotate-left me-1" />Undo</Button></>}
    </p>
  );
}

const digits = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length === 11 && d[0] === "1" ? d.slice(1) : d; };
const showPhone = (v) => (/^\d{10}$/.test(v) ? `(${v.slice(0, 3)}) ${v.slice(3, 6)}-${v.slice(6)}` : v || "");
const ADDRESS_FIELDS = ["line1", "city", "state", "zip", "county"];
const CO_BUYER = { cb_name: "co_buyer_name", cb_phone: "co_buyer_phone", cb_email: "co_buyer_email", cb_line1: "co_buyer_address",
  cb_city: "co_buyer_city", cb_state: "co_buyer_state", cb_zip: "co_buyer_zip", cb_county: "co_buyer_county",
  dl_number: "dl_number", dl_state: "dl_state", cb_dl_number: "co_buyer_dl_number", cb_dl_state: "co_buyer_dl_state" };
const StateSelect = ({ value, onChange }) => (
  <Form.Select size="sm" value={value} onChange={onChange}>
    <option value="">-</option>
    {value && !US_STATE_CODES.includes(value) && <option value={value}>{value}</option>}
    {US_STATE_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
  </Form.Select>
);
const maskedDob = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? `${v.slice(5, 7)}/${v.slice(8, 10)}/****` : "");
const labelledPhone = (cu, label) => showPhone((cu?.phones || []).find((p) => p.label === label)?.value || "");
const mainAddress = (cu) => {
  const list = (cu?.addresses || []).filter((a) => !a.is_deleted);
  return list.find((a) => a.is_primary) || list[0] || null;
};
const contactValues = (cu) => {
  const a = mainAddress(cu);
  return { work: labelledPhone(cu, "work"), home: labelledPhone(cu, "home"),
    ...Object.fromEntries(ADDRESS_FIELDS.map((k) => [k, str(a?.[k])])),
    ...Object.fromEntries(Object.entries(CO_BUYER).map(([k, f]) => [k, str(cu?.details?.[f])])),
    dob: "", dobOpen: !cu?.details?.birthday, ssn: "", ssnOpen: !cu?.ssn_last4,
    cb_dob: "", cb_dobOpen: !cu?.details?.co_buyer_birthday, cb_ssn: "", cb_ssnOpen: !cu?.co_buyer_ssn_last4 };
};

function useCustomerContact(lead) {
  const [cust, setCust] = useState(null);
  const [vals, setVals] = useState(null);
  const [msg, setMsg] = useState(null);
  const custRef = useRef(null);
  custRef.current = cust;
  const valsRef = useRef(null);
  valsRef.current = vals;
  const [customerId, setCustomerId] = useState(lead?.customer_id || null);
  const base = customerId ? `/api/customers/${customerId}` : null;

  const load = async () => {
    setMsg(null);
    if (!lead?._id) return;
    let id = lead.customer_id || customerId;
    if (!id) {
      const made = await fetch(`/api/leads/${lead._id}/customer`, { method: "POST", headers: auth() });
      const out = await made.json().catch(() => ({}));
      if (!made.ok || !out.customer_id) { setMsg({ error: out.error || "Could not create the customer profile" }); return; }
      id = out.customer_id;
    }
    setCustomerId(id);
    const res = await fetch(`/api/customers/${id}?dealer_id=${encodeURIComponent(lead.dealer_id)}`, { headers: auth() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.data) { setMsg({ error: data.message || "Could not load the customer's contact details" }); return; }
    setCust(data.data); setVals(contactValues(data.data));
  };
  const reset = () => { if (custRef.current) setVals(contactValues(custRef.current)); setMsg(null); };
  const post = async (body) => {
    setMsg({ busy: true });
    const res = await fetch(`${base}/contacts`, { method: "POST", headers: auth(),
      body: JSON.stringify({ dealer_id: lead.dealer_id, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg({ error: data.message || `Could not save (${res.status})` }); return null; }
    setCust(data.customer); setMsg(null);
    return data.customer;
  };

  const savePhone = async (label) => {
    const cu = custRef.current; const v = valsRef.current;
    if (!cu || !v) return true;
    const old = (cu.phones || []).find((p) => p.label === label)?.value || "";
    const next = digits(v[label]);
    if (next === old) return true;
    let saved;
    if (!next) saved = await post({ kind: "phone", action: "remove", value: old, update_open_leads: false });
    else if (old) saved = await post({ kind: "phone", action: "replace", value: old, to: next, update_open_leads: false });
    else if ((cu.phones || []).some((p) => p.value === next)) saved = await post({ kind: "phone", action: "label", value: next, label });
    else saved = await post({ kind: "phone", action: "add", value: next, label, update_open_leads: false });
    if (saved) setVals((f) => ({ ...f, [label]: contactValues(saved)[label] }));
    return Boolean(saved);
  };

  const saveCoBuyer = async () => {
    const cu = custRef.current; const v = valsRef.current;
    if (!cu || !v) return true;
    const details = Object.fromEntries(Object.entries(CO_BUYER).filter(([k, f]) => v[k].trim() !== str(cu.details?.[f]).trim())
      .map(([k, f]) => [f, v[k].trim()]));
    if (v.dobOpen && v.dob && v.dob !== cu.details?.birthday) details.birthday = v.dob;
    if (v.cb_dobOpen && v.cb_dob && v.cb_dob !== cu.details?.co_buyer_birthday) details.co_buyer_birthday = v.cb_dob;
    if (!Object.keys(details).length) return true;
    setMsg({ busy: true });
    const res = await fetch(base, { method: "PUT", headers: auth(), body: JSON.stringify({ dealer_id: lead.dealer_id, details }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg({ error: data.message || `Could not save the co-buyer (${res.status})` }); return false; }
    const next = { ...cu, details: { ...(cu.details || {}), ...details } };
    setCust(next); setMsg(null);
    setVals((f) => ({ ...f, dob: "", dobOpen: !next.details.birthday, cb_dob: "", cb_dobOpen: !next.details.co_buyer_birthday }));
    return true;
  };

  const saveSsn = async (co = false) => {
    const v = valsRef.current;
    const [k, open, last4] = co ? ["cb_ssn", "cb_ssnOpen", "co_buyer_ssn_last4"] : ["ssn", "ssnOpen", "ssn_last4"];
    if (!v?.[open] || !v[k].trim()) return true;
    setMsg({ busy: true });
    const res = await fetch(`${base}/ssn`, { method: "PUT", headers: auth(),
      body: JSON.stringify({ dealer_id: lead.dealer_id, ssn: v[k], ...(co ? { who: "co_buyer" } : {}) }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg({ error: data.message || `Could not save the ${co ? "co-buyer " : ""}SSN (${res.status})` }); return false; }
    setCust((c) => ({ ...c, [last4]: data[last4] })); setMsg(null);
    setVals((f) => ({ ...f, [k]: "", [open]: !data[last4] }));
    return true;
  };

  const saveAddress = async () => {
    const cu = custRef.current; const v = valsRef.current;
    if (!cu || !v) return true;
    const old = mainAddress(cu);
    const next = Object.fromEntries(ADDRESS_FIELDS.map((k) => [k, v[k].trim()]));
    if (ADDRESS_FIELDS.every((k) => next[k] === str(old?.[k]).trim())) return true;
    let saved;
    if (ADDRESS_FIELDS.every((k) => !next[k])) saved = old ? await post({ kind: "address", action: "remove", address_id: old._id }) : true;
    else if (old) saved = await post({ kind: "address", action: "replace", address_id: old._id, address: { ...old, ...next } });
    else saved = await post({ kind: "address", action: "add", address: { label: "home", ...next } });
    if (saved && saved !== true) setVals((f) => ({ ...f, ...Object.fromEntries(ADDRESS_FIELDS.map((k) => [k, contactValues(saved)[k]])) }));
    return Boolean(saved);
  };

  const problem = (part) => {
    const v = valsRef.current;
    if (!v) return null;
    if (part === "buyer") {
      if (v.zip.trim() && !/^\d{5}(-\d{4})?$/.test(v.zip.trim())) return "The ZIP must be 5 digits";
      if (v.ssnOpen && v.ssn.trim() && v.ssn.replace(/\D/g, "").length !== 9) return "The SSN needs 9 digits";
      if (v.dobOpen && v.dob && (!/^\d{4}-\d{2}-\d{2}$/.test(v.dob) || v.dob > new Date().toISOString().slice(0, 10))) return "The date of birth is not a past date";
      return null;
    }
    if (v.cb_zip.trim() && !/^\d{5}(-\d{4})?$/.test(v.cb_zip.trim())) return "The co-buyer ZIP must be 5 digits";
    if (v.cb_ssnOpen && v.cb_ssn.trim() && v.cb_ssn.replace(/\D/g, "").length !== 9) return "The co-buyer SSN needs 9 digits";
    if (v.cb_dobOpen && v.cb_dob && (!/^\d{4}-\d{2}-\d{2}$/.test(v.cb_dob) || v.cb_dob > new Date().toISOString().slice(0, 10))) return "The co-buyer date of birth is not a past date";
    return null;
  };

  const set = (k) => (e) => setVals((f) => ({ ...f, [k]: e.target.value }));
  const patch = (p) => setVals((f) => ({ ...f, ...p }));
  return { ready: Boolean(base && vals), vals, msg, load, reset, set, patch,
    check: (part) => { const m = problem(part); setMsg(m ? { error: m } : null); return !m; },
    open: (k) => setVals((f) => ({ ...f, [k]: true })),
    masked: { dob: maskedDob(cust?.details?.birthday), ssn: cust?.ssn_last4 ? `***-**-${cust.ssn_last4}` : "",
      cb_dob: maskedDob(cust?.details?.co_buyer_birthday), cb_ssn: cust?.co_buyer_ssn_last4 ? `***-**-${cust.co_buyer_ssn_last4}` : "" },
    save: async (part) => (part === "buyer"
      ? (await savePhone("work")) && (await savePhone("home")) && (await saveAddress()) && (await saveCoBuyer()) && saveSsn()
      : (await saveCoBuyer()) && saveSsn(true)) };
}

function EditButtons({ onEdit }) {
  return (
    <>
      <Button size="sm" variant="outline-custom" className="text-nowrap" onClick={() => onEdit("lead")} title="Edit the lead type, department, source and vehicle">
        <i className="fa-solid fa-pen me-1" />Edit lead</Button>
      <Button size="sm" variant="outline-custom" className="text-nowrap" onClick={() => onEdit("buyer")} title="Edit the buyer's name, phones, email and address">
        <i className="fa-solid fa-user-pen me-1" />Buyer</Button>
      <Button size="sm" variant="outline-custom" className="text-nowrap" onClick={() => onEdit("cobuyer")} title="Edit the co-buyer">
        <i className="fa-solid fa-user-group me-1" />Co-buyer</Button>
    </>
  );
}

export default function LeadInfoCard({ lead: given, dealerTimezone, onSaved, onStatusClick, settingsOnly = false, variant = "card", editTick = 0 }) {
  const [lead, setLead] = useState(given);
  const [form, setForm] = useState(null);
  const leadRef = useRef(given);
  leadRef.current = lead;
  const contact = useCustomerContact(lead);
  useEffect(() => { setLead(given); setForm(null); }, [given?._id, given?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = (l, f) => (f === "department" ? leadDepartment(l) : str(l?.[f]).trim());
  const auto = useAutosave(async (values) => {
    const saved = leadRef.current;
    const changes = {};
    for (const f of FIELDS) if (values[f].trim() !== current(saved, f)) changes[f] = { from: saved?.[f] ?? null, to: values[f] };
    if (!Object.keys(changes).length) return;
    const res = await fetch(`/api/leads/${saved._id}/details`, { method: "PATCH", headers: auth(), body: JSON.stringify({ changes }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Could not save (${res.status})`);
    const next = { ...saved, ...Object.fromEntries(FIELDS.map((f) => [f, data.lead?.[f]])) };
    leadRef.current = next; setLead(next);
    onSaved?.(next);
  }, { delayMs: null });

  const [part, setPart] = useState("lead");
  const startEdit = (which = "lead") => {
    setPart(which);
    setForm({ ...Object.fromEntries(FIELDS.map((f) => [f, str(lead?.[f])])), department: leadDepartment(lead) });
    if (which !== "lead") contact.load();
  };
  useEffect(() => { if (editTick) startEdit(editTick.part || "lead"); }, [editTick]); // eslint-disable-line react-hooks/exhaustive-deps

  const [busy, setBusy] = useState(false);
  const put = (patch) => setForm((f) => {
    const next = { ...f, ...patch };
    auto.change(next);
    return next;
  });
  const set = (k) => (e) => put({ [k]: e.target.value });
  const pick = set;
  const cancel = () => { auto.discard(); contact.reset(); setForm(null); };
  const done = async () => {
    if (busy || (part !== "lead" && !contact.check(part))) return;
    setBusy(true);
    try {
      await auto.flush();
      if (auto.unsaved()) return;
      if (part !== "lead") {
        if (!(await contact.save(part))) return;
        onSaved?.(leadRef.current);
      }
      setForm(null);
    } finally { setBusy(false); }
  };
  const typed = { onKeyDown: (e) => {
    if (e.key === "Enter") { e.preventDefault(); done(); }
    if (e.key === "Escape") { e.preventDefault(); cancel(); }
  } };

  const changeDepartment = async (dept) => {
    const saved = leadRef.current;
    const res = await fetch(`/api/leads/${saved._id}/details`, { method: "PATCH", headers: auth(),
      body: JSON.stringify({ changes: { department: { from: saved?.department ?? null, to: dept } } }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Could not save (${res.status})`);
    const next = { ...saved, department: data.lead?.department ?? dept };
    leadRef.current = next; setLead(next);
    onSaved?.(next);
  };

  const type = leadTypeName(lead);
  const vehicle = [lead?.vehicle_year, lead?.vehicle_make, lead?.vehicle_model].filter(Boolean).join(" ");

  const editor = form && (
    <Modal show onHide={cancel} centered size={part === "lead" ? undefined : "lg"} backdrop="static">
      <Modal.Header closeButton>
        <Modal.Title as="h5">{{ lead: "Edit lead", buyer: "Edit buyer", cobuyer: "Edit co-buyer" }[part]}</Modal.Title>
      </Modal.Header>
      <Modal.Body className="lead_edit">
        <div className="row g-2 small">
          {part !== "lead" && !contact.ready && !contact.msg?.error && <div className="col-12 text-muted"><Spinner size="sm" className="me-2" />Loading the customer…</div>}
          {part === "buyer" && (<>
          <Form.Group className="col-12"><Form.Label className="mb-0">Name</Form.Label>
            <Form.Control size="sm" autoFocus value={form.name} maxLength={120} onChange={set("name")} {...typed} /></Form.Group>
          <Form.Group className="col-6"><Form.Label className="mb-0">Mobile phone</Form.Label>
            <Form.Control size="sm" type="tel" value={form.phone} maxLength={40} onChange={set("phone")} {...typed} /></Form.Group>
          {contact.ready && (
            <>
              <Form.Group className="col-6"><Form.Label className="mb-0">Work phone</Form.Label>
                <Form.Control size="sm" type="tel" value={contact.vals.work} maxLength={40} onChange={contact.set("work")}
                  {...typed} /></Form.Group>
              <Form.Group className="col-6"><Form.Label className="mb-0">Home phone</Form.Label>
                <Form.Control size="sm" type="tel" value={contact.vals.home} maxLength={40} onChange={contact.set("home")}
                  {...typed} /></Form.Group>
            </>
          )}
          <Form.Group className="col-6"><Form.Label className="mb-0">Email</Form.Label>
            <Form.Control size="sm" type="email" value={form.email} maxLength={200} onChange={set("email")} {...typed} /></Form.Group>
          </>)}
          {contact.ready && part === "buyer" && (
            <div className="col-12">
              <div className="row g-2">
                <Form.Group className="col-12"><Form.Label className="mb-0">Street address</Form.Label>
                  <AddressStreetInput size="sm" value={contact.vals.line1} maxLength={120} onChange={contact.set("line1")}
                    onPick={(a) => contact.patch({ line1: a.line1, ...(a.city ? { city: a.city } : {}), ...(a.state ? { state: a.state } : {}),
                      ...(a.zip ? { zip: a.zip } : {}), ...(a.county ? { county: a.county } : {}) })} {...typed} /></Form.Group>
                <Form.Group className="col-5"><Form.Label className="mb-0">City</Form.Label>
                  <Form.Control size="sm" value={contact.vals.city} maxLength={60} onChange={contact.set("city")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-3"><Form.Label className="mb-0">State</Form.Label>
                  <Form.Select size="sm" value={contact.vals.state} onChange={contact.set("state")}>
                    <option value="">-</option>
                    {contact.vals.state && !US_STATE_CODES.includes(contact.vals.state) && <option value={contact.vals.state}>{contact.vals.state}</option>}
                    {US_STATE_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Form.Select></Form.Group>
                <Form.Group className="col-4"><Form.Label className="mb-0">Zip</Form.Label>
                  <ZipInput size="sm" value={contact.vals.zip} maxLength={10} onChange={contact.set("zip")}
                    current={{ city: contact.vals.city, state: contact.vals.state, county: contact.vals.county }}
                    onFill={(f) => contact.patch(Object.fromEntries(Object.entries(f).map(([k, v]) => [`${k}`, v])))} {...typed} /></Form.Group>
                <Form.Group className="col-12"><Form.Label className="mb-0">County</Form.Label>
                  <Form.Control size="sm" value={contact.vals.county} maxLength={60} autoComplete="off" onChange={contact.set("county")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-6"><Form.Label className="mb-0">Date of birth</Form.Label>
                  {contact.vals.dobOpen ? (
                    <Form.Control size="sm" type="date" value={contact.vals.dob} max={new Date().toISOString().slice(0, 10)}
                      onChange={contact.set("dob")} {...typed} />
                  ) : (
                    <div className="d-flex align-items-center gap-2" style={{ minHeight: 31 }}><span className="text-nowrap">{contact.masked.dob}</span>
                      <Button size="sm" variant="link" className="p-0 text-nowrap" onClick={() => contact.open("dobOpen")}>Change</Button></div>
                  )}</Form.Group>
                <Form.Group className="col-6"><Form.Label className="mb-0">SSN</Form.Label>
                  {contact.vals.ssnOpen ? (
                    <Form.Control size="sm" type="password" autoComplete="new-password" inputMode="numeric" value={contact.vals.ssn} maxLength={11}
                      placeholder="9 digits" onChange={contact.set("ssn")} {...typed} />
                  ) : (
                    <div className="d-flex align-items-center gap-2" style={{ minHeight: 31 }}><span className="text-nowrap">{contact.masked.ssn}</span>
                      <Button size="sm" variant="link" className="p-0 text-nowrap" onClick={() => contact.open("ssnOpen")}>Change</Button></div>
                  )}</Form.Group>
                <Form.Group className="col-8"><Form.Label className="mb-0">Driver&apos;s license #</Form.Label>
                  <Form.Control size="sm" value={contact.vals.dl_number} maxLength={30} autoComplete="off" onChange={contact.set("dl_number")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-4"><Form.Label className="mb-0">License state</Form.Label>
                  <StateSelect value={contact.vals.dl_state} onChange={contact.set("dl_state")} /></Form.Group>
              </div>
            </div>
          )}
          {contact.ready && part === "cobuyer" && (
            <div className="col-12">
              <div className="row g-2">
                <Form.Group className="col-12"><Form.Label className="mb-0">Co-buyer name</Form.Label>
                  <Form.Control size="sm" value={contact.vals.cb_name} maxLength={120} onChange={contact.set("cb_name")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-6"><Form.Label className="mb-0">Co-buyer phone</Form.Label>
                  <Form.Control size="sm" type="tel" value={contact.vals.cb_phone} maxLength={20} onChange={contact.set("cb_phone")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-6"><Form.Label className="mb-0">Co-buyer email</Form.Label>
                  <Form.Control size="sm" type="email" value={contact.vals.cb_email} maxLength={120} onChange={contact.set("cb_email")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-12"><Form.Label className="mb-0">Co-buyer street address</Form.Label>
                  <AddressStreetInput size="sm" value={contact.vals.cb_line1} maxLength={160} onChange={contact.set("cb_line1")}
                    onPick={(a) => contact.patch({ cb_line1: a.line1, ...(a.city ? { cb_city: a.city } : {}), ...(a.state ? { cb_state: a.state } : {}),
                      ...(a.zip ? { cb_zip: a.zip } : {}), ...(a.county ? { cb_county: a.county } : {}) })} {...typed} /></Form.Group>
                <Form.Group className="col-5"><Form.Label className="mb-0">Co-buyer city</Form.Label>
                  <Form.Control size="sm" value={contact.vals.cb_city} maxLength={60} onChange={contact.set("cb_city")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-3"><Form.Label className="mb-0">State</Form.Label>
                  <Form.Select size="sm" value={contact.vals.cb_state} onChange={contact.set("cb_state")}>
                    <option value="">-</option>
                    {contact.vals.cb_state && !US_STATE_CODES.includes(contact.vals.cb_state) && <option value={contact.vals.cb_state}>{contact.vals.cb_state}</option>}
                    {US_STATE_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
                  </Form.Select></Form.Group>
                <Form.Group className="col-4"><Form.Label className="mb-0">Zip</Form.Label>
                  <ZipInput size="sm" value={contact.vals.cb_zip} maxLength={10} onChange={contact.set("cb_zip")}
                    current={{ city: contact.vals.cb_city, state: contact.vals.cb_state, county: contact.vals.cb_county }}
                    onFill={(f) => contact.patch(Object.fromEntries(Object.entries(f).map(([k, v]) => [`cb_${k}`, v])))} {...typed} /></Form.Group>
                <Form.Group className="col-12"><Form.Label className="mb-0">Co-buyer county</Form.Label>
                  <Form.Control size="sm" value={contact.vals.cb_county} maxLength={60} autoComplete="off" onChange={contact.set("cb_county")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-6"><Form.Label className="mb-0">Co-buyer date of birth</Form.Label>
                  {contact.vals.cb_dobOpen ? (
                    <Form.Control size="sm" type="date" value={contact.vals.cb_dob} max={new Date().toISOString().slice(0, 10)}
                      onChange={contact.set("cb_dob")} {...typed} />
                  ) : (
                    <div className="d-flex align-items-center gap-2" style={{ minHeight: 31 }}><span className="text-nowrap">{contact.masked.cb_dob}</span>
                      <Button size="sm" variant="link" className="p-0 text-nowrap" onClick={() => contact.open("cb_dobOpen")}>Change</Button></div>
                  )}</Form.Group>
                <Form.Group className="col-6"><Form.Label className="mb-0">Co-buyer SSN</Form.Label>
                  {contact.vals.cb_ssnOpen ? (
                    <Form.Control size="sm" type="password" autoComplete="new-password" inputMode="numeric" value={contact.vals.cb_ssn} maxLength={11}
                      placeholder="9 digits" onChange={contact.set("cb_ssn")} {...typed} />
                  ) : (
                    <div className="d-flex align-items-center gap-2" style={{ minHeight: 31 }}><span className="text-nowrap">{contact.masked.cb_ssn}</span>
                      <Button size="sm" variant="link" className="p-0 text-nowrap" onClick={() => contact.open("cb_ssnOpen")}>Change</Button></div>
                  )}</Form.Group>
                <Form.Group className="col-8"><Form.Label className="mb-0">Co-buyer driver&apos;s license #</Form.Label>
                  <Form.Control size="sm" value={contact.vals.cb_dl_number} maxLength={30} autoComplete="off" onChange={contact.set("cb_dl_number")}
                    {...typed} /></Form.Group>
                <Form.Group className="col-4"><Form.Label className="mb-0">License state</Form.Label>
                  <StateSelect value={contact.vals.cb_dl_state} onChange={contact.set("cb_dl_state")} /></Form.Group>
              </div>
            </div>
          )}
          {part !== "lead" && contact.msg?.error && <div className="col-12 text-danger">{contact.msg.error}</div>}
          {part === "lead" && (<>
          <Form.Group className="col-12"><Form.Label className="mb-0">Lead type</Form.Label>
            <Form.Select size="sm" value={form.contact_type} onChange={pick("contact_type")}>
              {!lead?.contact_type && <option value="">{type} (as it came in)</option>}
              <option value="internet">Internet</option><option value="phone">Phone Up</option><option value="walk_in">Walk-In</option>
            </Form.Select></Form.Group>
          <Form.Group className="col-12"><Form.Label className="mb-0">Department</Form.Label>
            <Form.Select size="sm" value={form.department} onChange={pick("department")}>
              {Object.entries(DEPARTMENT_NAMES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Form.Select>
            <Form.Text>Changing it emails that department&apos;s staff that this lead is theirs.</Form.Text></Form.Group>
          <Form.Group className="col-12"><Form.Label className="mb-0">Lead source</Form.Label>
            <LeadSourcePicker dealerId={lead?.dealer_id} value={form.lead_source}
              onChange={(v) => put({ lead_source: v })} /></Form.Group>
          <Form.Group className="col-12"><Form.Label className="mb-0">Sub-source</Form.Label>
            <Form.Control size="sm" value={form.sub_source} maxLength={80} placeholder="e.g. Chat, Text Lead"
              onChange={set("sub_source")} {...typed} /></Form.Group>
          <CampaignPicker dealerId={lead?.dealer_id} value={form.campaign} onChange={(v) => put({ campaign: v })} />
          <Form.Group className="col-12"><Form.Label className="mb-0">Vehicle (year / make / model)</Form.Label>
            <div className="d-flex gap-1">
              <Form.Control size="sm" style={{ maxWidth: 70 }} placeholder="Year" value={form.vehicle_year} maxLength={4} onChange={set("vehicle_year")} {...typed} />
              <Form.Control size="sm" placeholder="Make" value={form.vehicle_make} maxLength={60} onChange={set("vehicle_make")} {...typed} />
              <Form.Control size="sm" placeholder="Model" value={form.vehicle_model} maxLength={60} onChange={set("vehicle_model")} {...typed} />
            </div></Form.Group>
          <Form.Group className="col-12"><Form.Label className="mb-0">VIN</Form.Label>
            <VinLookup dealerId={lead?.dealer_id} value={form.vin} onChange={(v) => put({ vin: v })}
              onPick={(c) => put({ vin: c.vin || form.vin, vehicle_year: c.year ? String(c.year) : form.vehicle_year,
                vehicle_make: c.make || form.vehicle_make, vehicle_model: c.model || form.vehicle_model })} /></Form.Group>
          <Form.Group className="col-12"><Form.Label className="mb-0">Vehicle status</Form.Label>
            <Form.Select size="sm" value={form.vehicle_status} onChange={pick("vehicle_status")}>
              <option value="">Not set</option><option value="available">Available</option><option value="in_transit">In-Transit</option>
            </Form.Select>
            <Form.Text>Needed for Sold Pending: Available or In-Transit decides the follow-up.</Form.Text></Form.Group>
          <div className="col-12 text-muted"><i className="fa-solid fa-lock me-1" />Lead date {formatTimestamp(lead.createdAt, dealerTimezone)} - can&apos;t be changed.</div>
          </>)}
          {part === "buyer" && lead?.customer_id && <div className="col-12 text-muted">The customer&apos;s profile is updated too; an old phone or email stays on file.</div>}
        </div>
      </Modal.Body>
      <Modal.Footer className="justify-content-start">
        <Button size="sm" variant="custom" onClick={done} disabled={busy || (part !== "lead" && !contact.ready)}>{busy ? "Saving…" : "Done"}</Button>
        <Button size="sm" variant="outline-secondary" onClick={cancel} disabled={busy}>Cancel</Button>
        {auto.status === "error" && <SaveStatus status={auto.status} error={auto.error} />}
      </Modal.Footer>
    </Modal>
  );

  if (variant === "profile") {
    return (
      <div className="lp_details_tools">
        {editor}
        <UndoReassign lead={lead} onSaved={onSaved} />
      </div>
    );
  }

  if (variant === "row") {
    return (
      <div className="lead_details_row">
        {editor}
        <EditButtons onEdit={startEdit} />
        <OpportunityMenu lead={lead} timezone={dealerTimezone} onDepartment={changeDepartment} labelled />
        <span className="ldr_fact"><small>VEHICLE</small>{vehicle || "Not given"}{lead?.vin ? <span className="text-muted"> · VIN {lead.vin}</span> : null}</span>
        <span className="ldr_fact"><small>LEAD DATE</small>{formatTimestamp(lead.createdAt, dealerTimezone)}</span>
        {lead?.hot && <span className="cp_hot on"><i className="fa-solid fa-fire me-1" />HOT</span>}
        <span className="ldr_owner"><OwnerLine lead={lead} onSaved={onSaved} /><UndoReassign lead={lead} onSaved={onSaved} /></span>
      </div>
    );
  }

  return (
    <div className="lead_view mb-1">
      {editor}
      <div className="lead_head mb-2">
        <div className="lead_head_name fw-semibold fs-6 text-truncate" title={lead?.name || ""}>{lead?.name || "No name"}</div>
        <div className="lead_head_tools">
          <EditButtons onEdit={startEdit} />
          <OpportunityMenu lead={lead} timezone={dealerTimezone} onDepartment={changeDepartment} />
        </div>
      </div>
      {!settingsOnly && (
        <>
          <div className="d-flex flex-wrap align-items-center gap-1 mb-2">
            <StatusPill lead={lead} onStatusClick={onStatusClick} />
            {lead?.hot && <span className="cp_hot on" title="Marked hot on the customer's profile"><i className="fa-solid fa-fire me-1" />HOT</span>}
          </div>

          <LeadPlan lead={lead} timezone={dealerTimezone} />
          {lead?._id && <LeadJourney key={`${lead._id}-${lead.fe_lead_status || ""}`} leadId={lead._id} timezone={dealerTimezone} />}
          <p className="mb-1 small text-break"><i className="fa-solid fa-phone me-2 text-muted" />{lead?.phone || "No phone"}</p>
          <p className="mb-1 small text-break"><i className="fa-solid fa-envelope me-2 text-muted" />{lead?.email || "No email"}</p>
        </>
      )}
      {settingsOnly && lead?.hot && <p className="mb-1"><span className="cp_hot on"><i className="fa-solid fa-fire me-1" />HOT</span></p>}
      <p className="mb-1 small"><strong>Vehicle:</strong> {vehicle || "Not given"}{lead?.vin ? <span className="text-muted"> · VIN {lead.vin}</span> : null}</p>
      <p className="mb-0 small text-muted"><i className="fa-solid fa-lock me-1" />Lead date {formatTimestamp(lead.createdAt, dealerTimezone)}</p>
      <OwnerLine lead={lead} onSaved={onSaved} />
      <UndoReassign lead={lead} onSaved={onSaved} />
    </div>
  );
}
