"use client";
// The PulseLoop360 tabs the classic profile did not have (Betsy's mock-up, 29 Nov 2026): Equity, Notes & Files,
// History; and the Communication Preferences window behind the header button.
import { useEffect, useState } from "react";
import { Badge, Modal } from "react-bootstrap";
import OverviewTab from "../components/OverviewTab";
import { CONTACT_MODES, FOLLOWUP, fmtPhone, InlineField, LANGUAGES, nameOf } from "../components/CustomerHeader";
import { auth, dateOnly, dateTime, money2 } from "./pulseAccess";

// Equity: each trade-in's value (ACV, else the offer) less its payoff, and the finance / lease the DMS sales file has.
export function EquityTab({ tradeIns = [], dms }) {
  const rows = tradeIns.map((t) => {
    const value = Number.isFinite(t.trade_acv_amount) ? t.trade_acv_amount : Number.isFinite(t.trade_offer_amount) ? t.trade_offer_amount : null;
    const payoff = Number.isFinite(t.payoff_amount) ? t.payoff_amount : null;
    return { t, value, payoff, equity: value !== null && payoff !== null ? value - payoff : null };
  });
  const finance = dms?.finance || [];
  return (
    <div className="pl_card pl_card_pad">
      <h4 className="mb-1" style={{ fontSize: 18, fontWeight: 700 }}>Equity</h4>
      <p className="text-muted small mb-3">Equity = trade value (ACV, or the offer when there is no ACV) minus the payoff. A trade-in without both shows what is missing.</p>
      {!rows.length ? <div className="pl_empty">No trade-ins on file, so no equity to show.</div> : (
        <div className="table-responsive"><table className="pl_table">
          <thead><tr><th>Vehicle</th><th>VIN</th><th>Trade value</th><th>Payoff</th><th>Lienholder</th><th>Equity</th></tr></thead>
          <tbody>{rows.map(({ t, value, payoff, equity }) => (
            <tr key={t._id}>
              <td>{[t.year, t.make, t.model, t.trim].filter(Boolean).join(" ") || "Vehicle"}</td>
              <td>{t.vin || "—"}</td>
              <td>{value !== null ? money2(value) : <span className="text-muted">No value yet</span>}</td>
              <td>{payoff !== null ? money2(payoff) : <span className="text-muted">No payoff yet</span>}</td>
              <td>{t.lienholder || "—"}</td>
              <td>{equity === null ? <span className="text-muted">Needs value and payoff</span>
                : <span className={equity >= 0 ? "pl_pos" : "pl_neg"}>{equity >= 0 ? "" : "−"}{money2(Math.abs(equity))}{equity >= 0 ? " positive" : " negative"}</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <h5 className="mt-4 mb-2" style={{ fontSize: 15, fontWeight: 700 }}>Finance and lease (DMS)</h5>
      {!finance.length ? <div className="pl_empty">No financed or leased deal in the DMS sales file.</div> : (
        <div className="table-responsive"><table className="pl_table">
          <thead><tr><th>Vehicle</th><th>Type</th><th>Payment</th><th>Term</th><th>APR</th><th>Bank</th><th>First payment</th><th>Ends</th></tr></thead>
          <tbody>{finance.map((f, i) => (
            <tr key={`${f.deal_number}-${i}`}>
              <td>{f.vehicle}</td><td>{f.deal_type || (f.lease ? "Lease" : "Finance")}</td>
              <td>{f.monthly_payment ? `${money2(f.monthly_payment)}/mo` : "—"}</td><td>{f.term_months ? `${f.term_months} mo` : "—"}</td>
              <td>{f.apr ? `${f.apr}%` : "—"}</td><td>{f.bank || "—"}</td><td>{dateOnly(f.first_payment) || "—"}</td><td>{dateOnly(f.ends_at) || "—"}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

// Notes & Files: the customer's Special Notes, and every note written on the customer's leads (newest first).
export function NotesTab({ customer, activity = [], putCustomer }) {
  const notes = activity.filter((e) => e.kind === "note").sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
  return (
    <div className="pl_card pl_card_pad">
      <h4 className="mb-3" style={{ fontSize: 18, fontWeight: 700 }}>Notes &amp; Files</h4>
      <span className="pl_label">Special Notes (customer)</span>
      <div className="mb-3"><InlineField label="" value={customer.details?.note || ""} allowEmpty display={customer.details?.note || "Not set"}
        onSave={(v) => putCustomer({ details: { note: v } })} /></div>
      <span className="pl_label">Notes on this customer&apos;s leads ({notes.length})</span>
      {!notes.length ? <div className="pl_empty">No notes yet. Notes are added on a lead (Leads &amp; Communications).</div> : (
        <ul className="list-unstyled mb-3">
          {notes.map((n, i) => (
            <li key={i} className="py-2" style={{ borderBottom: "1px solid var(--pl-line)" }}>
              <div className="small text-muted">{dateTime(n.at)} · {n.actor === "ai" ? "AI" : n.who || "Staff"}</div>
              <div>{String(n.text || "").replace(/^Note:\s*/, "")}</div>
            </li>
          ))}
        </ul>
      )}
      <span className="pl_label">Files</span>
      <div className="pl_empty">No files on this customer. File attachments on the customer are not built yet (they need file storage set up for the dealership).</div>
    </div>
  );
}

// History: everything that happened (the classic Recent Activity with its search and filters), and every change to the
// customer's details - staff edits and what each source (DMS, lead, AI) said about the name, phones, emails, mileage.
export function HistoryTab({ customerId, dealerId, overview, activity }) {
  const [hist, setHist] = useState(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/customers/${customerId}/field-history?dealer_id=${dealerId}`, { headers: auth() })
      .then((r) => r.json()).then((d) => live && setHist(d)).catch(() => live && setHist({ rows: [], edits: [] }));
    return () => { live = false; };
  }, [customerId, dealerId]);
  const show = (v) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
  return (
    <div className="d-flex flex-column gap-3">
      <OverviewTab overview={overview} activity={activity} />
      <div className="pl_card pl_card_pad">
        <h4 className="mb-2" style={{ fontSize: 18, fontWeight: 700 }}>Changes to the customer&apos;s details</h4>
        {hist === null ? <div className="pl_empty">Loading…</div> : (
          <>
            {!hist.edits?.length && !hist.rows?.length && <div className="pl_empty">No changes recorded yet.</div>}
            {hist.edits?.length > 0 && (
              <div className="table-responsive mb-3"><table className="pl_table">
                <thead><tr><th>When</th><th>Who</th><th>What</th><th>From</th><th>To</th></tr></thead>
                <tbody>{hist.edits.map((e, i) => (
                  <tr key={i}><td>{dateTime(e.at)}</td><td>{e.by_name || "Staff"}</td><td>{e.field} {e.action}</td><td>{show(e.from)}</td><td>{show(e.to)}</td></tr>
                ))}</tbody>
              </table></div>
            )}
            {hist.rows?.length > 0 && (
              <div className="table-responsive"><table className="pl_table">
                <thead><tr><th>When</th><th>Field</th><th>Value</th><th>Before</th><th>Source</th><th>Decision</th></tr></thead>
                <tbody>{hist.rows.map((r) => (
                  <tr key={r._id}><td>{dateTime(r.source_event_date || r.imported_at || r.createdAt) || "—"}</td><td>{r.field}</td><td>{show(r.value)}</td>
                    <td>{show(r.prior_value)}</td><td>{r.source}{r.by_name ? ` (${r.by_name})` : ""}</td><td>{r.decision}{r.status ? ` · ${r.status.replace(/_/g, " ").toLowerCase()}` : ""}</td></tr>
                ))}</tbody>
              </table></div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// Communication Preferences: how the customer likes to be reached (editable, same fields as the profile) and what they
// allowed - SMS opt-in per number, their latest opt-out / opt-in per channel, the DMS's do-not flags. Consent itself is
// changed only by the customer's own words or the opt-out flow, never here.
export function CommPrefsModal({ show, onHide, customer, dms, activity = [], leads = [], putCustomer }) {
  const latest = (channel) => activity.filter((e) => (e.kind === "opt_out" || e.kind === "opt_in") && new RegExp(channel, "i").test(e.text || ""))
    .sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))[0];
  const texts = latest("texts");
  const emails = latest("emails");
  const optedOutLeads = leads.filter((l) => (l.fe_lead_status || l.lead_status) === "DND" || (l.fe_lead_status || l.lead_status) === "Opted Out").length;
  const dnot = dms?.person?.do_not || {};
  const state = (e) => (!e ? <Badge bg="success">Allowed</Badge> : e.kind === "opt_out"
    ? <><Badge bg="danger">Opted out</Badge> <small className="text-muted">{dateTime(e.at)}</small></>
    : <><Badge bg="success">Opted back in</Badge> <small className="text-muted">{dateTime(e.at)}</small></>);
  return (
    <Modal show={show} onHide={onHide} centered size="lg">
      <Modal.Header closeButton><Modal.Title as="h5">Communication Preferences</Modal.Title></Modal.Header>
      <Modal.Body className="pl" style={{ background: "#fff", margin: 0 }}>
        <div className="pl_kv mb-3">
          <div><span className="pl_label">Preferred contact</span>
            <InlineField label="" value={customer.preferred_communication_mode} options={CONTACT_MODES}
              display={nameOf(CONTACT_MODES, customer.preferred_communication_mode)} onSave={(v) => putCustomer({ preferred_communication_mode: v })} /></div>
          <div><span className="pl_label">Follow-up preference</span>
            <InlineField label="" value={customer.followup_preference} options={FOLLOWUP}
              display={nameOf(FOLLOWUP, customer.followup_preference)} onSave={(v) => putCustomer({ followup_preference: v })} /></div>
          <div><span className="pl_label">Language</span>
            <InlineField label="" value={customer.user_language} options={LANGUAGES}
              display={nameOf(LANGUAGES, customer.user_language)} onSave={(v) => putCustomer({ user_language: v })} /></div>
        </div>
        <table className="pl_table mb-3">
          <thead><tr><th>Channel</th><th>Status</th><th>Detail</th></tr></thead>
          <tbody>
            <tr><td>Texts</td><td>{state(texts)}</td><td>{(customer.phones || []).map((p) => `${fmtPhone(p.value)}${p.sms_opt_in ? " (SMS opt-in)" : ""}`).join(", ") || "No phone"}</td></tr>
            <tr><td>Emails</td><td>{state(emails)}</td><td>{(customer.emails || []).map((e) => e.value).join(", ") || "No email"}</td></tr>
            <tr><td>Leads opted out</td><td>{optedOutLeads ? <Badge bg="danger">{optedOutLeads}</Badge> : <Badge bg="success">None</Badge>}</td><td>Leads whose status is Opt-Out</td></tr>
          </tbody>
        </table>
        <span className="pl_label">The dealership&apos;s DMS marks</span>
        {dms?.person ? (
          <div className="d-flex flex-wrap gap-2">
            {[["call", "Do not call"], ["email", "Do not email"], ["mail", "Do not mail"], ["opt_out", "Opted out"]].map(([k, l]) => (
              <Badge key={k} bg={dnot[k] ? "danger" : "light"} text={dnot[k] ? undefined : "dark"}>{l}: {dnot[k] ? "Yes" : "No"}</Badge>
            ))}
          </div>
        ) : <div className="pl_empty">No DMS sales file for this customer.</div>}
        <p className="small text-muted mt-3 mb-0">Opt-outs come from the customer (for example a STOP reply) and are kept per channel. They are shown here, not changed here.</p>
      </Modal.Body>
    </Modal>
  );
}
