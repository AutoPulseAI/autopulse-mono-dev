"use client";
// The customer profile's editors (used by the PulseLoop360 profile, app/dealer/customers/[id]/pulseloop). Every detail is edited where it is shown, one field at a time (17 Nov 2026, Betsy:
// "we should be able to make changes to the customer profile"; the user: "every individual item should have its own
// edit", no long form):
//   - name, preferred contact, follow-up preference, language: the pencil beside it (PUT /api/customers/[id]; a new
//     name also goes on the customer's leads that had the old one);
//   - each phone / email: change it in place, make it the main one, set Cell / Home / Work, remove it, or add another
//     (POST /api/customers/[id]/contacts; open leads on a changed / removed number or address get the new one);
//   - postal addresses: add, remove, make main.
// Every change goes on the customer's timeline. After a save the profile reloads (onChanged).
import { useState } from "react";
import { Badge, Button, Form, Spinner } from "react-bootstrap";
import { NAME_PART_FIELDS, namePartsOf, tidyCase } from "../../../../lib/personName";
import { liveAddresses } from "../../../../lib/customerAddresses";
import { AddressStreetInput, ZipInput } from "../../../../components/AddressInput";

export function primaryContact(entries) {
  if (!entries?.length) return null;
  return entries.find((entry) => entry.is_primary) || entries[0];
}

// Each phone shows what kind it is by its icon (17 Nov 2026, BB: things defined with icons).
export const PHONE_ICON = { mobile: "fa-mobile-screen-button", home: "fa-house", work: "fa-briefcase", other: "fa-phone" };
export const PHONE_LABELS = [["mobile", "Cell"], ["home", "Home"], ["work", "Work"], ["other", "Other"]];
export const EMAIL_LABELS = [["home", "Personal"], ["work", "Work"], ["other", "Other"]];
export const CONTACT_MODES = [["sms", "Text"], ["email", "Email"], ["phone", "Phone call"]];
export const FOLLOWUP = [["sms", "Text"], ["email", "Email"]];
export const LANGUAGES = [["english", "English"], ["spanish", "Spanish"]];
// Details staff type in (13 Nov 2026 meeting 10.14, BB's VinSolutions "Edit customer"), each with its own pencil.
const TITLES = [["mr", "Mr"], ["mrs", "Mrs"], ["ms", "Ms"], ["miss", "Miss"], ["dr", "Dr"]];
const GENDERS = [["female", "Female"], ["male", "Male"], ["other", "Other"]];
const MARITAL = [["married", "Married"], ["single", "Single"], ["other", "Other"]];
export const DETAILS = [
  ["title", "Title", "fa-id-badge", { options: TITLES }], ["nickname", "Nickname", "fa-user-tag", {}],
  ["gender", "Gender", "fa-venus-mars", { options: GENDERS }], ["marital_status", "Married", "fa-ring", { options: MARITAL }],
  ["birthday", "Birthday", "fa-cake-candles", { inputType: "date" }], ["anniversary", "Anniversary", "fa-heart", { inputType: "date" }],
  ["spouse_name", "Spouse", "fa-user-group", {}], ["dl_number", "Driver's license #", "fa-id-card", {}],
  ["dl_state", "License state", "fa-flag-usa", {}], ["note", "Customer note", "fa-note-sticky", {}],
];
export const shortDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? new Date(`${v}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : v);
export const fmtPhone = (v) => (/^\d{10}$/.test(String(v)) ? `(${v.slice(0, 3)}) ${v.slice(3, 6)}-${v.slice(6)}` : v);
export const nameOf = (options, v) => options.find(([k]) => k === String(v || "").toLowerCase())?.[1] || v || "Not set";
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
export function InlineField({ label, value, display, options, onSave, inputType = "text", placeholder, allowEmpty = false, onAddressPick }) {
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
      ) : onAddressPick ? (
        <AddressStreetInput size="sm" autoFocus value={draft} placeholder={placeholder} maxLength={160} disabled={state === "saving"}
          style={{ minWidth: 240 }} onChange={(e) => setDraft(e.target.value)} onBlur={(e) => commit(e.target.value)}
          onPick={async (a) => {
            setDraft(a.line1); setState("saving");
            try { await onAddressPick(a); setDraft(null); setState("saved"); setTimeout(() => setState((s) => (s === "saved" ? null : s)), 2500); }
            catch (e) { setState({ error: e.message || "Could not save" }); }
          }}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setState(null); setDraft(null); } }} />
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
export function NameEditor({ customer, dmsPerson, onSave }) {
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

// Removed contacts (soft delete): folded under "Removed (n)", each with "Put back".
function Removed({ items, busy, onRestore }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <div className="small mb-1">
      <Button size="sm" variant="link" className="p-0 text-muted" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <i className={`fa-solid fa-chevron-${open ? "up" : "down"} me-1`} />Removed ({items.length})</Button>
      {open && (
        <ul className="list-unstyled mb-0 mt-1">
          {items.map((it) => (
            <li key={String(it.key)} className="d-flex flex-wrap align-items-center gap-2 text-muted">
              <span style={{ textDecoration: "line-through" }}>{it.text}</span>
              <Button size="sm" variant="link" className="p-0" disabled={busy} onClick={() => onRestore(it.key)}>Put back</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Phones or emails: each one editable on its own, plus "Add".
// removed: this customer's removed phones / emails of this kind (soft delete), each with "Put back".
export function ContactList({ kind, entries, labels, send, removed = [] }) {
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
      <Removed items={removed.map((r) => ({ key: r.value, text: show(r.value), at: r.at }))} busy={busy}
        onRestore={(key) => run({ action: "restore", value: key })} />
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
function pickedAddress(found, withCounty) {
  const out = Object.fromEntries(Object.entries(found).filter(([, v]) => v));
  if (!withCounty) delete out.county;
  return out;
}

export function AddressList({ entries, send, withCounty = false }) {
  const [adding, setAdding] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const liveEntries = liveAddresses({ addresses: entries });
  const run = async (body, done) => {
    setBusy(true); setError(null);
    try { await send({ kind: "address", ...body }); done?.(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <div>
      <div className="cp_sub">Addresses</div>
      <ul className="list-unstyled mb-1 mt-1">
        {liveEntries.map((a) => (
          <li key={a._id} className="cp_row d-flex flex-wrap align-items-center gap-1 mb-1">
            <i className="fa-solid fa-location-dot cp_row_icon" />
            <span>{[a.line1, a.line2, a.city, a.state, a.zip].filter(Boolean).join(", ")}{withCounty && a.county ? ` (${a.county} County)` : ""}</span>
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
        {!liveEntries.length && <li className="text-muted small">None on file</li>}
      </ul>
      <Removed items={(entries || []).filter((a) => a.is_deleted).map((a) => ({ key: a._id,
        text: [a.line1, a.city, a.state].filter(Boolean).join(", "), at: a.deleted_at }))} busy={busy}
        onRestore={(key) => run({ action: "restore", address_id: key })} />
      {adding ? (
        <div className="d-flex flex-wrap align-items-center gap-1">
          {["line1", "line2", "city", "state", "zip", ...(withCounty ? ["county"] : [])].map((k) => {
            const props = { size: "sm", value: adding[k] || "", onChange: (e) => setAdding((a) => ({ ...a, [k]: e.target.value })),
              placeholder: { line1: "Street", line2: "Apt / suite", city: "City", state: "State", zip: "ZIP", county: "County" }[k] };
            const width = { maxWidth: k === "line1" ? 200 : k === "zip" || k === "state" ? 80 : 140 };
            if (k === "line1") return <AddressStreetInput key={k} {...props} style={{ ...width, flex: "1 1 200px" }} onPick={(p) => setAdding((a) => ({ ...a, ...pickedAddress(p, withCounty) }))} />;
            if (k === "zip") return <ZipInput key={k} {...props} style={width} current={adding} onFill={(f) => setAdding((a) => ({ ...a, ...pickedAddress(f, withCounty) }))} />;
            return <Form.Control key={k} {...props} style={width} />;
          })}
          <Form.Select size="sm" className="w-auto" value={adding.label} aria-label="Address type"
            onChange={(e) => setAdding({ ...adding, label: e.target.value })}>
            {ADDRESS_LABELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Form.Select>
          <Button size="sm" variant="custom" disabled={busy || !["line1", "line2", "city", "state", "zip", "county"].some((k) => String(adding[k] || "").trim())}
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
