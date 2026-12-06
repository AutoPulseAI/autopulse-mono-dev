"use client";
import { useState } from "react";
import { Dropdown, Form } from "react-bootstrap";
import { useCan } from "../../../../hooks/PermissionsContext";
import CallButton from "../../../components/CallButton";
import DmsDetails from "../components/DmsDetails";
import {
  AddressList, ContactList, CONTACT_MODES, DETAILS, EMAIL_LABELS, FOLLOWUP, fmtPhone, InlineField, LANGUAGES, nameOf,
  NameEditor, PHONE_LABELS, shortDate, primaryContact,
} from "../components/CustomerHeader";
import { liveAddresses } from "../../../../lib/customerAddresses";
import { CO_BUYER_FIELDS, coBuyerShow, coBuyerFromDms } from "@lib/coBuyer";
import { onlyEmpty, zipPlace } from "../../../../components/AddressInput";
import { customerSince, dateOnly, dateTime, initialsOf, money2, timeWithUs, TIERS } from "./pulseAccess";

const ORIGIN_COLOR = { DealerVault: "#cb5c63", "Inbound Lead": "#476c02", "Inbound & DealerVault": "#a16f3c", Manual: "#5a67d8", Unknown: "#fc9009" };
const PHONE_PREFIX = { mobile: "M", home: "H", work: "W", other: "O" };

function ViewTab({ id, label, view, setView }) {
  return (
    <button type="button" className={`pl_view${view === id ? " on" : ""}`} onClick={() => setView(id)} aria-pressed={view === id}>
      {label} <i className="fa-solid fa-chevron-down" />
    </button>
  );
}

function Fact({ label, children }) {
  return <div><span className="pl_label">{label}</span><div className="pl_value">{children}</div></div>;
}

function TierBadge({ tier, onSave }) {
  const [busy, setBusy] = useState(false);
  const pick = async (v) => { setBusy(true); try { await onSave(v); } finally { setBusy(false); } };
  const label = nameOf(TIERS, tier);
  return (
    <Dropdown>
      <Dropdown.Toggle as="button" type="button" disabled={busy} className={`pl_tier ${tier || "none"}`} title="Customer tier - click to change">
        {tier ? label.toUpperCase() : "+ Tier"}
      </Dropdown.Toggle>
      <Dropdown.Menu className="pl_menu">
        {TIERS.map(([k, l]) => <Dropdown.Item key={k} active={tier === k} onClick={() => pick(k)}>{l}</Dropdown.Item>)}
        <Dropdown.Divider />
        <Dropdown.Item onClick={() => pick("")}>No tier</Dropdown.Item>
      </Dropdown.Menu>
    </Dropdown>
  );
}

function SpecialNotes({ note, onSave }) {
  const [open, setOpen] = useState(false);
  if (!note && !open) {
    return <button type="button" className="pl_link mt-1" onClick={() => setOpen(true)}><i className="fa-solid fa-circle-plus" />Special Notes</button>;
  }
  return (
    <div className="pl_note">
      <i className="fa-solid fa-note-sticky me-2" style={{ color: "#d99a00" }} />
      <InlineField label="Special Notes" value={note || ""} allowEmpty display={note || "Not set"}
        onSave={async (v) => { await onSave(v); if (!v) setOpen(false); }} />
    </div>
  );
}

function PhoneLine({ phone, onText, leadId, dealerId }) {
  const prefix = PHONE_PREFIX[phone.label] || "P";
  const isMobile = !phone.label || phone.label === "mobile";
  return (
    <div className="pl_cline">
      <i className={`fa-solid ${isMobile ? "fa-user" : phone.label === "work" ? "fa-phone-office" : "fa-phone"} k`} aria-hidden="true" />
      <span>{prefix}: {fmtPhone(phone.value)}</span>
      {isMobile && onText && (
        <button type="button" className="pl_icon_btn" onClick={() => onText(phone)} title="Send a text" aria-label="Send a text">
          <i className="fa-solid fa-message" />
        </button>
      )}
      <CallButton phone={phone.value} leadId={leadId} dealerId={dealerId} iconOnly variant="link" className="pl_icon_btn p-0" />
    </div>
  );
}

function CoBuyer({ customer, dms, putCustomer }) {
  const d = customer.details || {};
  const fromDms = coBuyerFromDms(dms);
  const show = (key, v) => coBuyerShow(key, v, fmtPhone);
  return (
    <div className="pl_section">
      <span className="pl_label"><i className="fa-solid fa-user-group me-1" />Co-buyer</span>
      <div className="pl_facts" style={{ borderTop: 0 }}>
        {CO_BUYER_FIELDS.map(([key, label]) => (
          <Fact key={key} label={label}>
            <InlineField label="" value={key === "co_buyer_birthday" ? "" : d[key] || ""} allowEmpty
              inputType={key === "co_buyer_birthday" ? "date" : undefined}
              display={d[key] ? (key === "co_buyer_birthday" ? shortDate(d[key]).replace(/\d{4}$/, "****") : show(key, d[key])) : fromDms[key] ? `${show(key, fromDms[key])} (from the DMS)` : "Not set"}
              onSave={async (v) => {
                await putCustomer({ details: { [key]: v } });
                if (key !== "co_buyer_zip") return;
                const fill = onlyEmpty(await zipPlace(v), { city: d.co_buyer_city, state: d.co_buyer_state, county: d.co_buyer_county });
                if (Object.keys(fill).length) await putCustomer({ details: Object.fromEntries(Object.entries(fill).map(([k, x]) => [`co_buyer_${k}`, x])) });
              }}
              onAddressPick={key === "co_buyer_address" ? (a) => putCustomer({ details: Object.fromEntries(
                [["co_buyer_address", a.line1], ["co_buyer_city", a.city], ["co_buyer_state", a.state], ["co_buyer_zip", a.zip], ["co_buyer_county", a.county]]
                  .filter(([, x]) => x)) }) : undefined} />
          </Fact>
        ))}
      </div>
    </div>
  );
}

function CustomerView({ customer, valueSnapshot, dms, deals, repairOrders, leads, putCustomer, sendContact, onText, onEmail, callLeadId, dealerId }) {
  const [editContacts, setEditContacts] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const phones = [...(customer.phones || [])].sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
  const email = primaryContact(customer.emails);
  const addresses = liveAddresses(customer);
  const address = addresses.find((a) => a.is_primary) || addresses[0] || null;
  const dmsCounty = dms?.person?.county || null;
  const county = address?.county || dmsCounty;
  const sameAsDms = Boolean(address && dms?.person?.address
    && dms.person.address.toLowerCase().includes(String(address.line1 || "").toLowerCase().slice(0, 12)));
  const since = customerSince({ customer, deals, repairOrders, leads });
  const detailsFilled = DETAILS.filter(([key]) => key !== "note" && customer.details?.[key]).length;
  return (
    <>
      <div className="pl_id">
        <div className="pl_avatar" aria-hidden="true">{initialsOf(customer.name)}</div>
        <div style={{ minWidth: 0 }}>
          <div className="pl_name">
            <NameEditor customer={customer} dmsPerson={dms?.person} onSave={(parts) => putCustomer(parts)} />
            <TierBadge tier={customer.tier} onSave={(v) => putCustomer({ tier: v })} />
            {customer.origin_badge && (
              <span className="pl_origin" style={{ background: ORIGIN_COLOR[customer.origin_badge] || ORIGIN_COLOR.Unknown }}>{customer.origin_badge}</span>
            )}
          </div>
          <SpecialNotes note={customer.details?.note} onSave={(v) => putCustomer({ details: { note: v } })} />
          <div className="pl_contacts_head">
            <button type="button" className="pl_link" onClick={() => setEditContacts((v) => !v)} aria-expanded={editContacts}>
              <i className={`fa-solid ${editContacts ? "fa-check" : "fa-pen"}`} />{editContacts ? "Done editing" : "Edit phones, emails, addresses"}
            </button>
          </div>
          <div className="pl_contacts">
            <div>
              {phones.slice(0, 3).map((p) => <PhoneLine key={p.value} phone={p} onText={onText} leadId={callLeadId} dealerId={dealerId} />)}
              {!phones.length && <div className="pl_cline text-muted"><i className="fa-solid fa-phone k" />No phone on file</div>}
            </div>
            <div>
              <div className="pl_cline">
                {email ? (
                  <><span>{email.value}</span>
                    <button type="button" className="pl_icon_btn" onClick={onEmail} title="Send an email" aria-label="Send an email"><i className="fa-solid fa-envelope" /></button></>
                ) : <span className="text-muted">No email on file</span>}
              </div>
              {address ? (
                <>
                  <div className="pl_cline"><span>{[address.line1, address.line2].filter(Boolean).join(", ")}</span></div>
                  <div className="pl_cline">
                    <span>{[address.city, [address.state, address.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}
                      {county ? ` (${county.replace(/\s+county$/i, "")} County${!address.county ? ", from the DMS" : ""})` : ""}</span>
                    {sameAsDms && <i className="fa-solid fa-circle-check pl_verified" title="Same address as the DMS sales file" />}
                  </div>
                </>
              ) : <div className="pl_cline text-muted">No address on file</div>}
            </div>
          </div>
          <div className="pl_center">
            <button type="button" className="pl_link" onClick={() => setShowDetails((v) => !v)} aria-expanded={showDetails}>
              {showDetails ? "Hide Details" : "Show Details"}{detailsFilled ? ` (${detailsFilled})` : ""}
              <i className={`fa-solid fa-chevron-${showDetails ? "up" : "down"}`} /></button>
          </div>
        </div>
      </div>
      {showDetails && (
        <div className="pl_facts">
          {DETAILS.filter(([key]) => key !== "note").map(([key, label, , opts]) => {
            const v = customer.details?.[key] || "";
            return (
              <Fact key={key} label={label}>
                <InlineField label="" value={key === "birthday" ? "" : v} options={opts.options} inputType={opts.inputType} allowEmpty
                  display={v ? (opts.options ? nameOf(opts.options, v) : key === "birthday" ? shortDate(v).replace(/\d{4}$/, "****") : opts.inputType === "date" ? shortDate(v) : v) : "Not set"}
                  onSave={(nv) => putCustomer({ details: { [key]: nv } })} />
              </Fact>
            );
          })}
        </div>
      )}
      <div className="pl_facts">
        <Fact label="Preferred contact">
          <InlineField label="" value={customer.preferred_communication_mode} options={CONTACT_MODES}
            display={nameOf(CONTACT_MODES, customer.preferred_communication_mode)} onSave={(v) => putCustomer({ preferred_communication_mode: v })} />
        </Fact>
        <Fact label="Follow-up preference">
          <InlineField label="" value={customer.followup_preference} options={FOLLOWUP}
            display={nameOf(FOLLOWUP, customer.followup_preference)} onSave={(v) => putCustomer({ followup_preference: v })} />
        </Fact>
        <Fact label="Language">
          <InlineField label="" value={customer.user_language} options={LANGUAGES}
            display={nameOf(LANGUAGES, customer.user_language)} onSave={(v) => putCustomer({ user_language: v })} />
        </Fact>
        <Fact label="Customer since">{since ? <>{dateOnly(since)}<br /><small>{timeWithUs(since)} with us</small></> : "N/A"}</Fact>
        <Fact label="Last activity">{dateTime(valueSnapshot?.last_activity_at) || "N/A"}</Fact>
        <Fact label="Total sales">{money2(valueSnapshot?.total_deal_price || 0)}</Fact>
        <Fact label="Total service (all-pay)">{money2(valueSnapshot?.total_repair_order_sale || 0)}</Fact>
        <Fact label="Total service (customer-pay)">{money2(valueSnapshot?.total_repair_order_customer_sale || 0)}</Fact>
      </div>
      {editContacts && <div className="pl_lists">
        <div><span className="pl_label"><i className="fa-solid fa-envelope me-1" />Emails</span>
          <ContactList kind="email" entries={customer.emails} labels={EMAIL_LABELS} send={sendContact}
            removed={(customer.removed_contacts || []).filter((r) => r.kind === "email" && !(customer.emails || []).some((e) => e.value === r.value))} /></div>
        <div><span className="pl_label"><i className="fa-solid fa-phone me-1" />Phones</span>
          <ContactList kind="phone" entries={customer.phones} labels={PHONE_LABELS} send={sendContact}
            removed={(customer.removed_contacts || []).filter((r) => r.kind === "phone" && !(customer.phones || []).some((e) => e.value === r.value))} /></div>
        <div><span className="pl_label"><i className="fa-solid fa-location-dot me-1" />Addresses</span>
          <AddressList entries={customer.addresses} send={sendContact} withCounty /></div>
      </div>}
      <div className="pl_center" style={{ borderTop: "1px solid var(--pl-line)", paddingTop: 8 }}>
        <button type="button" className="pl_link" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore}>
          {showMore ? "Less details" : "More details"} <i className={`fa-solid fa-chevron-${showMore ? "up" : "down"}`} /></button>
      </div>
      {showMore && (
        <div className="pl_section">
          <CoBuyer customer={customer} dms={dms} putCustomer={putCustomer} />
          {dms?.finance?.length ? <DmsDetails dms={dms} hidePerson hideCoBuyer /> : null}
        </div>
      )}
    </>
  );
}

function SalesView({ customer, valueSnapshot, deals, dms, leads, staffList, onAssignmentChange }) {
  const canAssign = useCan("Assign Leads");
  const latest = [...(deals || [])].sort((a, b) => new Date(b.computed_date || 0) - new Date(a.computed_date || 0))[0];
  const finance = dms?.finance?.[0];
  const owner = staffList.find((s) => String(s._id) === String(customer.assigned_to))?.name;
  return (
    <div className="pl_facts" style={{ borderTop: 0 }}>
      <Fact label="Assigned to">
        {canAssign ? (
          <Form.Select size="sm" value={customer.assigned_to || ""} onChange={(e) => onAssignmentChange(e.target.value)} aria-label="Assigned to">
            <option value="">Unassigned</option>
            {staffList.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
          </Form.Select>
        ) : owner || "Unassigned"}
      </Fact>
      <Fact label="Total sales">{money2(valueSnapshot?.total_deal_price || 0)}</Fact>
      <Fact label="Purchases">{deals?.length || 0}</Fact>
      <Fact label="Leads">{leads?.length || 0}</Fact>
      <Fact label="Last purchase">{latest ? [latest.Year, latest.Make, latest.Model].filter(Boolean).join(" ") || latest.vin || "Vehicle" : "None"}</Fact>
      <Fact label="Purchase date">{latest ? dateOnly(latest.computed_date) || "N/A" : "N/A"}</Fact>
      <Fact label="Price">{latest?.computed_price ? money2(latest.computed_price) : "N/A"}</Fact>
      <Fact label="Salesperson">{latest?.computed_salesperson || "N/A"}</Fact>
      <Fact label="Deal type">{finance ? finance.deal_type || (finance.lease ? "Lease" : "Finance") : "N/A"}</Fact>
      <Fact label="Payment">{finance?.monthly_payment ? `${money2(finance.monthly_payment)}/mo` : "N/A"}</Fact>
      <Fact label="Term / APR">{finance ? [finance.term_months ? `${finance.term_months} mo` : null, finance.apr ? `${finance.apr}%` : null].filter(Boolean).join(" · ") || "N/A" : "N/A"}</Fact>
      <Fact label={dms?.lease_end ? "Lease ends" : "Bank"}>{dms?.lease_end ? dateOnly(dms.lease_end.date) : finance?.bank || "N/A"}</Fact>
    </div>
  );
}

function ServiceView({ valueSnapshot, repairOrders, appointments, bookings }) {
  const ros = [...(repairOrders || [])].sort((a, b) => new Date(b.computed_date || 0) - new Date(a.computed_date || 0));
  const last = ros[0];
  const now = Date.now();
  const nextDms = (appointments || []).filter((a) => a.computed_date && new Date(a.computed_date).getTime() >= now)
    .sort((a, b) => new Date(a.computed_date) - new Date(b.computed_date))[0];
  const nextCrm = (bookings || []).filter((b) => b.type === "service" && b.at && new Date(b.at).getTime() >= now && b.status !== "Cancelled")
    .sort((a, b) => new Date(a.at) - new Date(b.at))[0];
  const next = nextDms ? { at: nextDms.computed_date, advisor: nextDms["Service Advisor Name"] } : nextCrm ? { at: nextCrm.at, advisor: nextCrm.owner } : null;
  const advisor = next?.advisor || last?.["Service Advisor Name"] || last?.["Advisor Name"] || null;
  return (
    <div className="pl_facts" style={{ borderTop: 0 }}>
      <Fact label="Total service (all-pay)">{money2(valueSnapshot?.total_repair_order_sale || 0)}</Fact>
      <Fact label="Total service (customer-pay)">{money2(valueSnapshot?.total_repair_order_customer_sale || 0)}</Fact>
      <Fact label="Service visits">{ros.length}</Fact>
      <Fact label="Service advisor">{advisor || "N/A"}</Fact>
      <Fact label="Last visit">{last ? dateOnly(last.computed_date) || "N/A" : "None"}</Fact>
      <Fact label="Last vehicle">{last ? [last.Year, last.Make, last.Model].filter(Boolean).join(" ") || last.vin || "N/A" : "N/A"}</Fact>
      <Fact label="Last RO total">{last?.computed_totals?.total_sale ? money2(last.computed_totals.total_sale) : "N/A"}</Fact>
      <Fact label="Next appointment">{next ? dateTime(next.at) : "None booked"}</Fact>
    </div>
  );
}

export default function PlCustomerCard(props) {
  const [view, setView] = useState("customer");
  return (
    <div className="pl_card">
      <div className="pl_views" role="tablist">
        <ViewTab id="customer" label="CUSTOMER" view={view} setView={setView} />
        <ViewTab id="sales" label="SALES" view={view} setView={setView} />
        <ViewTab id="service" label="SERVICE" view={view} setView={setView} />
      </div>
      {view === "customer" && <CustomerView {...props} />}
      {view === "sales" && <SalesView {...props} />}
      {view === "service" && <ServiceView {...props} />}
    </div>
  );
}
