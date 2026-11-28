"use client";
// The customer profile's header. Every detail is edited where it is shown, one field at a time (17 Nov 2026, Betsy:
// "we should be able to make changes to the customer profile"; the user: "every individual item should have its own
// edit", no long form):
//   - name, preferred contact, follow-up preference, language: the pencil beside it (PUT /api/customers/[id]; a new
//     name also goes on the customer's leads that had the old one);
//   - each phone / email: change it in place, make it the main one, set Cell / Home / Work, remove it, or add another
//     (POST /api/customers/[id]/contacts; open leads on a changed / removed number or address get the new one);
//   - postal addresses: add, remove, make main.
// Every change goes on the customer's timeline. After a save the profile reloads (onChanged).
import { useEffect, useState } from "react";
import { Alert, Badge, Button, Form, Spinner } from "react-bootstrap";
import { formatTimestamp } from "../../../../utils/dateUtils";
import { formatCurrency } from "../../../../utils/formatCurrency";
import { useCan } from "../../../../hooks/PermissionsContext";
import CallButton from "../../../components/CallButton";
import ExportFormButton from "./ExportFormButton";
import MergeFinder from "./MergeFinder";
import { deskLogMenuVisible } from "../../../desk-log/deskLogAccess";
import { NAME_PART_FIELDS, namePartsOf, tidyCase } from "../../../../lib/personName";

export function primaryContact(entries) {
  if (!entries?.length) return null;
  return entries.find((entry) => entry.is_primary) || entries[0];
}

const BADGE_COLOR = {
  "DealerVault": "#cb5c63",
  "Inbound Lead": "#476c02",
  "Inbound & DealerVault": "#a16f3c",
  "Manual": "#5a67d8",
  "Unknown": "#fc9009",
};
// Each phone shows what kind it is by its icon (17 Nov 2026, BB: things defined with icons).
const PHONE_ICON = { mobile: "fa-mobile-screen-button", home: "fa-house", work: "fa-briefcase", other: "fa-phone" };
const PHONE_LABELS = [["mobile", "Cell"], ["home", "Home"], ["work", "Work"], ["other", "Other"]];
const EMAIL_LABELS = [["home", "Personal"], ["work", "Work"], ["other", "Other"]];
const CONTACT_MODES = [["sms", "Text"], ["email", "Email"], ["phone", "Phone call"]];
const FOLLOWUP = [["sms", "Text"], ["email", "Email"]];
const LANGUAGES = [["english", "English"], ["spanish", "Spanish"]];
// Details staff type in (13 Nov 2026 meeting 10.14, BB's VinSolutions "Edit customer"), each with its own pencil.
const TITLES = [["mr", "Mr"], ["mrs", "Mrs"], ["ms", "Ms"], ["miss", "Miss"], ["dr", "Dr"]];
const GENDERS = [["female", "Female"], ["male", "Male"], ["other", "Other"]];
const MARITAL = [["married", "Married"], ["single", "Single"], ["other", "Other"]];
const DETAILS = [
  ["title", "Title", "fa-id-badge", { options: TITLES }], ["nickname", "Nickname", "fa-user-tag", {}],
  ["gender", "Gender", "fa-venus-mars", { options: GENDERS }], ["marital_status", "Married", "fa-ring", { options: MARITAL }],
  ["birthday", "Birthday", "fa-cake-candles", { inputType: "date" }], ["anniversary", "Anniversary", "fa-heart", { inputType: "date" }],
  ["spouse_name", "Spouse", "fa-user-group", {}], ["note", "Customer note", "fa-note-sticky", {}],
];
const shortDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : v);
const fmtPhone = (v) => (/^\d{10}$/.test(String(v)) ? `(${v.slice(0, 3)}) ${v.slice(3, 6)}-${v.slice(6)}` : v);
const nameOf = (options, v) => options.find(([k]) => k === String(v || "").toLowerCase())?.[1] || v || "Not set";
const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

function Pencil({ onClick, title }) {
  return (
    <Button size="sm" variant="link" className="p-0 ms-2 text-secondary inline_edit_btn" onClick={onClick} title={title}
      aria-label={title}><i className="fa-solid fa-pen" /></Button>
  );
}

// One field shown as text with a pencil; the pencil turns it into an input or a menu that saves by itself (SOW G-082):
// a menu at once, typed text when the field loses focus or on Enter; Escape puts the saved value back. "Saving /
// Saved / Not saved + Try again" shows beside it; a failed save keeps what was typed.
function InlineField({ label, value, display, options, onSave, inputType = "text", placeholder, allowEmpty = false }) {
  const [draft, setDraft] = useState(null);
  const [state, setState] = useState(null); // null | 'saving' | 'saved' | { error }
  const commit = async (v) => {
    const next = String(v ?? "");
    if (next === String(value ?? "")) { setDraft(null); return; }
    if (!options && !allowEmpty && !next.trim()) { setState({ error: "Can't be empty - put back" }); setDraft(null); return; }
    setState("saving");
    try { await onSave(next); setDraft(null); setState("saved"); setTimeout(() => setState((s) => (s === "saved" ? null : s)), 2500); }
    catch (e) { setState({ error: e.message || "Could not save" }); }
  };
  const status = state === "saving" ? <small className="text-muted">Saving…</small>
    : state === "saved" ? <small className="text-success">Saved</small>
    : state?.error ? <small className="text-danger">Not saved: {state.error}{draft !== null && <> · <Button size="sm"
        variant="link" className="p-0 align-baseline" onClick={() => commit(draft)}>Try again</Button></>}</small> : null;
  if (draft === null) {
    return (
      <span className="d-inline-flex flex-wrap align-items-center gap-1">
        {label && <strong className="me-1">{label}:</strong>}{display ?? value ?? "Not set"}
        <Pencil onClick={() => { setState(null); setDraft(String(value ?? "")); }} title={`Edit ${label || "name"}`} />
        {status}
      </span>
    );
  }
  const current = String(value || "").toLowerCase();
  return (
    <span className="d-inline-flex flex-wrap align-items-center gap-1">
      {label && <strong className="me-1">{label}:</strong>}
      {options ? (
        <Form.Select size="sm" className="w-auto" autoFocus value={draft} disabled={state === "saving"}
          onChange={(e) => { setDraft(e.target.value); commit(e.target.value); }}
          onBlur={() => state !== "saving" && !state?.error && setDraft(null)}
          onKeyDown={(e) => { if (e.key === "Escape") setDraft(null); }}>
          {current && !options.some(([k]) => k === current) && <option value={value}>{value}</option>}
          {!current && <option value="">Choose...</option>}
          {options.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Form.Select>
      ) : (
        <Form.Control size="sm" className="w-auto" autoFocus type={inputType} value={draft} placeholder={placeholder}
          maxLength={120} disabled={state === "saving"} onChange={(e) => setDraft(e.target.value)}
          onBlur={() => commit(draft)}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setState(null); setDraft(null); } }} />
      )}
      {status}
    </span>
  );
}

// The name in parts (19 Nov 2026): the pencil opens First / Middle / Last / Suffix, as the DMS and dealership forms
// keep them; the full name is made from them. Saves by itself when focus leaves the fields or on Enter (SOW G-082);
// Escape puts the saved name back. A customer whose parts were only split from a one-line name opens with the DMS's
// parts when the DMS has them, else the split - shown as "check it" until someone saves.
const NAME_INPUTS = [["first_name", "First"], ["middle_name", "Middle"], ["last_name", "Last"], ["suffix", "Suffix"]];
function NameEditor({ customer, dmsPerson, onSave }) {
  const [draft, setDraft] = useState(null);
  const [state, setState] = useState(null); // null | 'saving' | 'saved' | { error }
  const stored = namePartsOf(customer);
  const fromDms = stored.from === "guess" && (dmsPerson?.first_name || dmsPerson?.last_name);
  const start = fromDms ? Object.fromEntries(NAME_PART_FIELDS.map((f) => [f, tidyCase(dmsPerson[f])])) : stored;
  const hint = stored.from === "staff" ? null : fromDms ? "From the DMS - check and save"
    : stored.from === "guess" ? "Split from the full name - check it" : null;
  const open = () => { setState(null); setDraft(Object.fromEntries(NAME_PART_FIELDS.map((f) => [f, start[f] || ""]))); };
  const commit = async () => {
    if (!draft || state === "saving") return;
    const same = NAME_PART_FIELDS.every((f) => (draft[f] || "").trim() === (stored[f] || "").trim()) && stored.from === "staff";
    if (same) { setDraft(null); return; }
    if (!draft.first_name.trim() && !draft.last_name.trim()) { setState({ error: "A first or last name is needed" }); return; }
    setState("saving");
    try { await onSave(draft); setDraft(null); setState("saved"); setTimeout(() => setState((v) => (v === "saved" ? null : v)), 2500); }
    catch (e) { setState({ error: e.message || "Could not save" }); }
  };
  const status = state === "saving" ? <small className="cp_name_status">Saving…</small>
    : state === "saved" ? <small className="cp_name_status">Saved</small>
    : state?.error ? <small className="cp_name_status cp_name_error">Not saved: {state.error}</small> : null;
  if (!draft) {
    return (
      <span className="d-inline-flex flex-wrap align-items-center gap-1">
        {customer.name || "Unnamed customer"}
        <Pencil onClick={open} title="Edit first, middle and last name" />{status}
      </span>
    );
  }
  return (
    <div className="cp_name_edit" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) commit(); }}
      onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setState(null); setDraft(null); } }}>
      {NAME_INPUTS.map(([f, label], i) => (
        <label key={f} className={`cp_name_part${f === "suffix" ? " cp_name_suffix" : ""}`}>
          <span>{label}</span>
          <Form.Control size="sm" value={draft[f]} autoFocus={i === 0} maxLength={60} disabled={state === "saving"}
            placeholder={f === "middle_name" || f === "suffix" ? "Optional" : ""}
            onChange={(e) => setDraft((d) => ({ ...d, [f]: e.target.value }))} />
        </label>
      ))}
      <div className="cp_name_foot">{status || (hint && <small className="cp_name_status">{hint}</small>)}</div>
    </div>
  );
}

// Phones or emails: each one editable on its own, plus "Add".
function ContactList({ kind, entries, labels, send }) {
  const [editing, setEditing] = useState(null); // { value, to }
  const [adding, setAdding] = useState(null);   // { value, label }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const show = (v) => (kind === "phone" ? fmtPhone(v) : v);
  const run = async (body, done) => {
    setBusy(true); setError(null);
    try { await send({ kind, ...body }); done?.(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const title = kind === "phone" ? "Phones" : "Emails";
  const icon = (e) => (kind === "phone" ? PHONE_ICON[e.label] || "fa-phone" : e.label === "work" ? "fa-briefcase" : "fa-envelope");
  return (
    <div>
      <div className="cp_sub">{title}</div>
      <ul className="list-unstyled mb-1 mt-1">
        {(entries || []).map((e) => (
          <li key={e.value} className="cp_row d-flex flex-wrap align-items-center gap-1 mb-1">
            <i className={`fa-solid ${icon(e)} cp_row_icon`} title={nameOf(labels, e.label)} />
            {editing?.value === e.value ? (
              <>
                {/* Saves when the field loses focus or on Enter (SOW G-082); Escape keeps the old value. */}
                <Form.Control size="sm" className="w-auto" autoFocus value={editing.to} type={kind === "phone" ? "tel" : "email"}
                  disabled={busy} onChange={(ev) => setEditing({ ...editing, to: ev.target.value })}
                  onBlur={() => {
                    if (!editing.to.trim() || editing.to.trim() === show(e.value)) { setEditing(null); return; }
                    run({ action: "replace", value: e.value, to: editing.to }, () => setEditing(null));
                  }}
                  onKeyDown={(ev) => { if (ev.key === "Enter") ev.currentTarget.blur(); if (ev.key === "Escape") { setError(null); setEditing(null); } }} />
                {busy && <small className="text-muted">Saving…</small>}
              </>
            ) : (
              <>
                <span>{show(e.value)}</span>
                <Form.Select size="sm" className="w-auto py-0 contact_label" value={e.label || ""} disabled={busy}
                  aria-label={`${kind} type`} onChange={(ev) => run({ action: "label", value: e.value, label: ev.target.value })}>
                  {!e.label && <option value="">Type</option>}
                  {labels.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </Form.Select>
                {e.is_primary ? <Badge bg="custom">Main</Badge> : (
                  <Button size="sm" variant="link" className="p-0" disabled={busy}
                    onClick={() => run({ action: "set_primary", value: e.value })}>Make main</Button>
                )}
                {kind === "phone" && e.sms_opt_in && <Badge bg="success">SMS opt-in</Badge>}
                <Pencil onClick={() => { setError(null); setEditing({ value: e.value, to: show(e.value) }); }}
                  title={`Change ${show(e.value)}`} />
                <Button size="sm" variant="link" className="p-0 ms-1 text-danger" disabled={busy} title={`Remove ${show(e.value)}`}
                  onClick={() => window.confirm(`Remove ${show(e.value)}? It won't be added back by future leads.`)
                    && run({ action: "remove", value: e.value })}>
                  <i className="fa-regular fa-trash" />
                </Button>
              </>
            )}
          </li>
        ))}
        {!entries?.length && <li className="text-muted small">None on file</li>}
      </ul>
      {adding ? (
        <div className="d-flex flex-wrap align-items-center gap-1">
          <Form.Control size="sm" className="w-auto" autoFocus type={kind === "phone" ? "tel" : "email"}
            placeholder={kind === "phone" ? "10-digit phone" : "name@example.com"} value={adding.value}
            onChange={(ev) => setAdding({ ...adding, value: ev.target.value })} />
          <Form.Select size="sm" className="w-auto" value={adding.label} aria-label={`${kind} type`}
            onChange={(ev) => setAdding({ ...adding, label: ev.target.value })}>
            {labels.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Form.Select>
          <Button size="sm" variant="custom" disabled={busy || !adding.value.trim()}
            onClick={() => run({ action: "add", value: adding.value, label: adding.label }, () => setAdding(null))}>
            {busy ? <Spinner size="sm" /> : "Add"}</Button>
          <Button size="sm" variant="outline-secondary" disabled={busy} onClick={() => setAdding(null)}>Cancel</Button>
        </div>
      ) : (
        <Button size="sm" variant="link" className="p-0" onClick={() => { setError(null); setAdding({ value: "", label: labels[0][0] }); }}>
          <i className="fa-solid fa-plus me-1" />Add {kind === "phone" ? "a phone" : "an email"}</Button>
      )}
      {error && <small className="text-danger d-block">{error}</small>}
    </div>
  );
}

// Postal addresses: each one removable or made main, and "Add an address" (street, apt, city, state, ZIP, type).
const ADDRESS_LABELS = [["home", "Home"], ["work", "Work"], ["billing", "Billing"], ["other", "Other"]];
const EMPTY_ADDRESS = { line1: "", line2: "", city: "", state: "", zip: "", label: "home" };
function AddressList({ entries, send }) {
  const [adding, setAdding] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (body, done) => {
    setBusy(true); setError(null);
    try { await send({ kind: "address", ...body }); done?.(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div>
      <div className="cp_sub">Addresses</div>
      <ul className="list-unstyled mb-1 mt-1">
        {(entries || []).map((a) => (
          <li key={a._id} className="cp_row d-flex flex-wrap align-items-center gap-1 mb-1">
            <i className="fa-solid fa-location-dot cp_row_icon" />
            <span>{[a.line1, a.line2, a.city, a.state, a.zip].filter(Boolean).join(", ")}</span>
            <Badge bg="light" text="dark">{nameOf(ADDRESS_LABELS, a.label)}</Badge>
            {a.is_primary ? <Badge bg="custom">Main</Badge> : (
              <Button size="sm" variant="link" className="p-0" disabled={busy}
                onClick={() => run({ action: "set_primary", address_id: a._id })}>Make main</Button>
            )}
            <Button size="sm" variant="link" className="p-0 ms-1 text-danger" disabled={busy} title="Remove this address"
              onClick={() => window.confirm("Remove this address?") && run({ action: "remove", address_id: a._id })}>
              <i className="fa-regular fa-trash" />
            </Button>
          </li>
        ))}
        {!entries?.length && <li className="text-muted small">None on file</li>}
      </ul>
      {adding ? (
        <div className="d-flex flex-wrap align-items-center gap-1">
          {["line1", "line2", "city", "state", "zip"].map((k) => (
            <Form.Control key={k} size="sm" style={{ maxWidth: k === "line1" ? 200 : k === "zip" || k === "state" ? 80 : 140 }}
              placeholder={{ line1: "Street", line2: "Apt / suite", city: "City", state: "State", zip: "ZIP" }[k]}
              value={adding[k]} onChange={(e) => setAdding({ ...adding, [k]: e.target.value })} />
          ))}
          <Form.Select size="sm" className="w-auto" value={adding.label} aria-label="Address type"
            onChange={(e) => setAdding({ ...adding, label: e.target.value })}>
            {ADDRESS_LABELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Form.Select>
          <Button size="sm" variant="custom" disabled={busy || !adding.line1.trim() || !adding.city.trim()}
            onClick={() => run({ action: "add", address: adding }, () => setAdding(null))}>{busy ? <Spinner size="sm" /> : "Add"}</Button>
          <Button size="sm" variant="outline-secondary" disabled={busy} onClick={() => setAdding(null)}>Cancel</Button>
        </div>
      ) : (
        <Button size="sm" variant="link" className="p-0" onClick={() => { setError(null); setAdding({ ...EMPTY_ADDRESS }); }}>
          <i className="fa-solid fa-plus me-1" />Add an address</Button>
      )}
      {error && <small className="text-danger d-block">{error}</small>}
    </div>
  );
}

export default function CustomerHeader({ customer, valueSnapshot, onSendMessage, staffList, onAssignmentChange, callLeadId,
  dealerId, onChanged, onOpenTab, counts, latestLead, dmsPerson, hasLeads = false }) {
  const primaryEmail = primaryContact(customer.emails);
  const primaryPhone = primaryContact(customer.phones);
  const primaryAddress = primaryContact(customer.addresses);
  // Same phone-priority reuse of getReplyChannel()'s rule (viewConversations.js:21-33):
  // SMS whenever a phone is on file, otherwise email, otherwise no button at all.
  const sendLabel = primaryPhone ? "Send SMS" : primaryEmail ? "Send Mail" : null;
  // Reuses the leads permission - assigning a customer cascades to all of
  // their leads, so it belongs to the same permission as assigning a lead.
  const canAssignLeads = useCan("Assign Leads");
  // Merge (Bibi, 26 Nov 2026): the same permission as Customers > Possible duplicates (the merge API checks it too).
  const canMerge = useCan("Manage Leads");
  const [merging, setMerging] = useState(false);
  // Showroom check-in is for the customer (Bibi, 28 Nov 2026), where the Desk Log is switched on.
  const [showCheckIn, setShowCheckIn] = useState(false);
  useEffect(() => { setShowCheckIn(deskLogMenuVisible()); }, []);
  const [notice, setNotice] = useState(null);
  const [formMessage, setFormMessage] = useState(null); // { variant, text } from Export to form
  // "More details" starts folded; a click opens it (19 Nov 2026: keeps the profile short).
  const [showDetails, setShowDetails] = useState(false);
  const detailsFilled = DETAILS.filter(([key]) => customer.details?.[key]).length;

  const putCustomer = async (body) => {
    const res = await fetch(`/api/customers/${customer._id}`, { method: "PUT", headers: auth(),
      body: JSON.stringify({ dealer_id: dealerId, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.message || out.error || "Could not save");
    setNotice("Saved");
    onChanged?.();
  };
  const sendContact = async (body) => {
    const res = await fetch(`/api/customers/${customer._id}/contacts`, { method: "POST", headers: auth(),
      body: JSON.stringify({ dealer_id: dealerId, update_open_leads: true, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.message || out.error || "Could not save");
    setNotice(`Saved${out.leads_updated ? ` · ${out.leads_updated} open lead(s) now use it` : ""}`);
    onChanged?.();
  };

  const searchFor = encodeURIComponent([customer.name, primaryAddress?.city].filter(Boolean).join(" "));

  // The profile header as it was originally (Oct 2026), the layout the dealership knows (28 Nov 2026: back to the
  // original, keeping what Betsy and Bibi asked for since: click-to-call, Text opening the reply window, forms, print,
  // merge, web search, each detail editable where it is shown, more details).
  return (
    <div className="w_card mb-3 cust_classic">
      <div className="print_only small text-muted mb-1">Customer summary · printed {new Date().toLocaleString("en-US")}</div>
      <div className="d-flex align-items-start justify-content-between flex-wrap gap-2 mb-3">
        <div>
          <div className="w_card_title mb-1 cust_classic_name">
            <NameEditor customer={customer} dmsPerson={dmsPerson} onSave={(parts) => putCustomer(parts)} />
          </div>
          <Badge bg={null} style={{ backgroundColor: BADGE_COLOR[customer.origin_badge] || BADGE_COLOR.Unknown, color: "#fff" }}>
            {customer.origin_badge}
          </Badge>
        </div>
        <div className="d-flex align-items-center flex-wrap gap-2">
          {canAssignLeads && (
            <Form.Select size="sm" style={{ width: "auto" }} value={customer.assigned_to || ""}
              onChange={(e) => onAssignmentChange(e.target.value)} aria-label="Assigned to">
              <option value="">Unassigned</option>
              {staffList?.map((staff) => <option key={staff._id} value={staff._id}>{staff.name}</option>)}
            </Form.Select>
          )}
          {/* Call and text belong to a lead (Leads & Communications); here only for a customer with no lead yet
              (the user, 28 Nov 2026). */}
          {showCheckIn && (
            <Button variant="custom" size="sm" href={callLeadId ? `/dealer/desk-log?check_in=${callLeadId}` : "/dealer/desk-log"}
              title="Check the customer in to the showroom (Desk Log)">
              <i className="fa-solid fa-user-check me-2" />Check in</Button>
          )}
          {!hasLeads && primaryPhone && <CallButton phone={primaryPhone.value} leadId={callLeadId} dealerId={dealerId} />}
          {!hasLeads && sendLabel && (
            <Button variant="custom" size="sm" onClick={onSendMessage}>
              <i className={`fa-solid ${primaryPhone ? "fa-comment-sms" : "fa-envelope"} me-2`} />{sendLabel}
            </Button>
          )}
        </div>
      </div>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-3 no-print">
        {/* The dealership's forms with this customer's data filled in (Forms Library). */}
        <ExportFormButton customerId={String(customer._id)} dealerId={dealerId} onMessage={setFormMessage} />
        {/* SOW G-056: a print-friendly summary of the profile (styles.css @media print). */}
        <Button variant="outline-custom" size="sm" onClick={() => window.print()}><i className="fa-solid fa-print me-1" />Print</Button>
        {canMerge && (
          <Button variant="outline-custom" size="sm" onClick={() => setMerging(true)} title="Find customers that may be the same person and merge them">
            <i className="fa-solid fa-code-merge me-1" />Merge</Button>
        )}
        <span className="small text-muted ms-2">Search:</span>
        {[["Google", "fa-brands fa-google", `https://www.google.com/search?q=${searchFor}`],
          ["Facebook", "fa-brands fa-facebook-f", `https://www.facebook.com/search/top?q=${searchFor}`],
          ["LinkedIn", "fa-brands fa-linkedin-in", `https://www.linkedin.com/search/results/all/?keywords=${searchFor}`]]
          .map(([label, icon, url]) => (
            <a key={label} className="btn btn-sm btn-outline-secondary" target="_blank" rel="noopener noreferrer" href={url}
              title={`Search ${label} for this customer`}><i className={`${icon} me-1`} />{label}</a>
          ))}
      </div>
      {canMerge && <MergeFinder show={merging} customerId={String(customer._id)} dealerId={dealerId}
        onHide={() => setMerging(false)} onMerged={() => { setMerging(false); onChanged?.(); }} />}
      {formMessage && <Alert variant={formMessage.variant} className="py-1 small" dismissible onClose={() => setFormMessage(null)}>{formMessage.text}</Alert>}
      {notice && <Alert variant="success" className="py-1 small" dismissible onClose={() => setNotice(null)}>{notice}</Alert>}

      {/* One grid, every fact as a label over its value, all columns lined up (the user, 28 Nov 2026). Emails and
          phones are listed once, below, with their edit buttons. */}
      <div className="cc_grid">
        <div className="cc_fact"><span className="cc_label">Preferred contact</span>
          <InlineField label="" value={customer.preferred_communication_mode}
            display={nameOf(CONTACT_MODES, customer.preferred_communication_mode)} options={CONTACT_MODES}
            onSave={(v) => putCustomer({ preferred_communication_mode: v })} /></div>
        <div className="cc_fact"><span className="cc_label">Follow-up preference</span>
          <InlineField label="" value={customer.followup_preference} display={nameOf(FOLLOWUP, customer.followup_preference)}
            options={FOLLOWUP} onSave={(v) => putCustomer({ followup_preference: v })} /></div>
        <div className="cc_fact"><span className="cc_label">Language</span>
          <InlineField label="" value={customer.user_language} display={nameOf(LANGUAGES, customer.user_language)}
            options={LANGUAGES} onSave={(v) => putCustomer({ user_language: v })} /></div>
        <div className="cc_fact"><span className="cc_label">Customer since</span>
          <span>{customer.createdAt ? formatTimestamp(customer.createdAt) : "N/A"}</span></div>
        <div className="cc_fact"><span className="cc_label">Last activity</span>
          <span>{valueSnapshot.last_activity_at ? formatTimestamp(valueSnapshot.last_activity_at) : "N/A"}</span></div>
        <div className="cc_fact"><span className="cc_label">Total sales</span><span>{formatCurrency(valueSnapshot.total_deal_price)}</span></div>
        <div className="cc_fact"><span className="cc_label">Total service (all-pay)</span><span>{formatCurrency(valueSnapshot.total_repair_order_sale)}</span></div>
        <div className="cc_fact"><span className="cc_label">Total service (customer-pay)</span><span>{formatCurrency(valueSnapshot.total_repair_order_customer_sale)}</span></div>
      </div>

      <hr />

      <div className="cc_grid cc_grid3">
        <div className="cc_fact"><span className="cc_label">Emails</span>
          <ContactList kind="email" entries={customer.emails} labels={EMAIL_LABELS} send={sendContact} /></div>
        <div className="cc_fact"><span className="cc_label">Phones</span>
          <ContactList kind="phone" entries={customer.phones} labels={PHONE_LABELS} send={sendContact} /></div>
        <div className="cc_fact"><span className="cc_label">Addresses</span>
          <AddressList entries={customer.addresses} send={sendContact} /></div>
      </div>

      <button type="button" className="btn btn-link btn-sm p-0 mt-2" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails}>
        <i className={`fa-solid fa-chevron-${showDetails ? "up" : "down"} me-1`} />More details{detailsFilled > 0 ? ` (${detailsFilled})` : ""}
      </button>
      {showDetails && <div className="cc_grid mt-2">{DETAILS.map(([key, label, icon, opts]) => {
        const v = customer.details?.[key] || "";
        return (
          <div className="cc_fact" key={key}><span className="cc_label">{label}</span>
            <InlineField label="" value={v} options={opts.options} inputType={opts.inputType} allowEmpty
              display={v ? (opts.options ? nameOf(opts.options, v) : opts.inputType === "date" ? shortDate(v) : v) : "Not set"}
              onSave={(nv) => putCustomer({ details: { [key]: nv } })} /></div>
        );
      })}</div>}
    </div>
  );
}
