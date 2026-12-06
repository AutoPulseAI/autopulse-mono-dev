"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dropdown, Modal } from "react-bootstrap";
import TradeInForm from "../../customers/[id]/components/TradeInForm";
import { leadStatusLabel } from "@lib/statusLabels";
import { contactTypeLabel } from "@lib/leadContactType";
import { DEPARTMENT_NAMES, leadDepartment } from "@lib/departmentNames";
import { useCan } from "../../../hooks/PermissionsContext";
import CallButton from "../../components/CallButton";
import ExportFormButton from "../../customers/[id]/components/ExportFormButton";
import PlTasks from "../../customers/[id]/pulseloop/PlTasks";
import OpportunityActions from "../../customers/[id]/components/OpportunityActions";
import OpportunityMenu from "../../components/OpportunityMenu";
import { vehicleFacts } from "../../../lib/vehicleFacts";
import { vehicleSpec } from "@lib/vehicleSpec";
import VehicleSpec, { DetailsButton } from "../../components/VehicleSpec";
import { formatTimestamp } from "../../../utils/dateUtils";
import { time12 } from "@lib/bookingConflict";
import { leadTypeName, LeadNextStep, OwnerLine } from "./LeadInfoCard";
import "../../customers/[id]/pulseloop/pulseloop.css";
import "./leadProfile.css";

const auth = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });
const money = (n) => (Number(n) > 0 ? Number(n).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }) : null);
const initials = (name) => String(name || "").split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
const fmtPhone = (p) => {
  const d = String(p || "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p || "";
};
const leadVehicle = (lead) => [lead?.vehicle_year, lead?.vehicle_make, lead?.vehicle_model].filter(Boolean).join(" ");

const dayOnly = (v) => (v ? new Date(v).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "");
const shortStamp = (v, tz) => (v ? new Date(v).toLocaleString("en-US", { timeZone: tz || undefined, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "-");

export const leadNumber = (lead) => `AP${String(lead?._id || "").slice(-6).toUpperCase()}`;

export function useLeadProfile(lead) {
  const [staff, setStaff] = useState([]);
  const [c360, setC360] = useState(null);
  const [times, setTimes] = useState(null);
  const [details, setDetails] = useState(null);
  const [car, setCar] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!lead?.dealer_id) return;
    fetch(`/api/staff/list?dealer_id=${lead.dealer_id}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((b) => setStaff(b?.staff || [])).catch(() => {});
  }, [lead?.dealer_id]);
  useEffect(() => {
    setC360(null);
    if (!lead?.customer_id || !lead?.dealer_id) return undefined;
    let gone = false;
    fetch(`/api/customers/${lead.customer_id}/360?dealer_id=${lead.dealer_id}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((b) => { if (!gone) setC360(b?.data || null); }).catch(() => {});
    return () => { gone = true; };
  }, [lead?._id, lead?.customer_id, lead?.dealer_id, tick]);
  useEffect(() => {
    setTimes(null);
    if (!lead?._id) return undefined;
    let gone = false;
    fetch(`/api/leads/milestones?lead_ids=${lead._id}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (!gone) { setTimes(d?.milestones?.[lead._id] || {}); setDetails(d?.details?.[lead._id] || null); } }).catch(() => {});
    return () => { gone = true; };
  }, [lead?._id, lead?.fe_lead_status, tick]);
  useEffect(() => {
    setCar(null);
    const q = lead?.vin || lead?.data?.vehicle?.stock;
    if (!q || !lead?.dealer_id) return undefined;
    let gone = false;
    fetch(`/api/vehicles?dealer_id=${lead.dealer_id}&page=1&limit=1&search=${encodeURIComponent(q)}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        const list = b?.data || [];
        const hit = list.find((v) => String(v.vin || "").toUpperCase() === String(q).toUpperCase()
          || String(v.stock_number || v.stockNumber || "") === String(q)) || null;
        if (!gone) setCar(hit);
      }).catch(() => {});
    return () => { gone = true; };
  }, [lead?._id, lead?.vin, lead?.dealer_id]);
  return { staff, c360, times, details, car, reload: () => setTick((t) => t + 1) };
}

function PersonPick({ label, icon, value, staff, canEdit, onPick }) {
  const person = staff.find((s) => String(s._id) === String(value?._id || value || ""));
  const name = person?.name || value?.name || "Unassigned";
  if (!canEdit) return <span className="lp_person"><i className={icon} />{label}: {name}</span>;
  return (
    <Dropdown>
      <Dropdown.Toggle as="button" type="button" className="lp_person">
        <i className={icon} />{label}: {name}
      </Dropdown.Toggle>
      <Dropdown.Menu className="lp_menu" popperConfig={{ strategy: "fixed" }}>
        <Dropdown.Item onClick={() => onPick(null)}>Unassigned</Dropdown.Item>
        <Dropdown.Divider />
        {staff.map((s) => <Dropdown.Item key={s._id} active={String(s._id) === String(value?._id || value || "")} onClick={() => onPick(s._id)}>{s.name}</Dropdown.Item>)}
      </Dropdown.Menu>
    </Dropdown>
  );
}

function AiHoldControls({ lead, timezone, viewOnly }) {
  const [until, setUntil] = useState(lead?.ai_hold_until || null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setUntil(lead?.ai_hold_until || null); }, [lead?._id, lead?.ai_hold_until]);
  if (!lead?.added_manually) return null;
  const tz = timezone || "America/New_York";
  const dayOf = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: tz });
  const held = until && new Date(until).getTime() > Date.now();
  const today = lead.createdAt && dayOf(lead.createdAt) === dayOf(Date.now());
  const call = async (method) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/dealer-ai/leads/${lead._id}/hold`, { method, headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` } });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || out.message || "That did not work. Try again.");
      setUntil(method === "POST" ? out.ai_hold_until : null);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const when = held ? new Date(until).toLocaleString("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" }) : "";
  return (
    <>
      <span className="lp_manual_tag" title="Added by hand (Add Lead or Import)">Added manually</span>
      {held && <span className="lp_hold_chip" title="No AI text or email until then; the AI still answers if the customer writes in">
        <i className="fa-solid fa-moon me-1" />AI paused until {when}
        {!viewOnly && <button type="button" onClick={() => call("DELETE")} disabled={busy}>Start AI now</button>}</span>}
      {!held && today && !viewOnly && <button type="button" className="lp_hold_btn" onClick={() => call("POST")} disabled={busy}
        title="No AI text or email today; the AI starts at the dealership's opening time tomorrow. It still answers if the customer writes in.">
        <i className="fa-solid fa-moon me-1" />Suppress AI for today</button>}
      {error && <span className="text-danger small">{error}</span>}
    </>
  );
}

export function LeadTopBar({ lead, staff, c360, onSave, onHot, onDepartment, timezone, onBack, onStatus, onNote, onAdf, onEdit, onPrev, onNext, navigating, listOpen, onToggleList, showCheckIn, inProfile = false, noList = false, viewOnly = null, takeSlot = null }) {
  const canAssign = useCan("Assign Leads") && !viewOnly;
  const deals = c360?.deals?.length || 0;
  const services = c360?.repair_orders?.length || 0;
  const history = [deals ? `${deals} car${deals === 1 ? "" : "s"} bought` : null, services ? `${services} service visit${services === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ");
  const status = leadStatusLabel(lead) || lead?.fe_lead_status || "New Lead";
  const topRef = useRef(null);
  useEffect(() => {
    const el = topRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const set = () => document.documentElement.style.setProperty("--lp-top-h", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="lp_top" ref={topRef}>
      <div className="lp_strip">
        {!inProfile && !noList && <button type="button" className="lp_icon" onClick={onToggleList} aria-pressed={listOpen} title={listOpen ? "Hide the lead list" : "Show the lead list"}>
          <i className={`fa-solid ${listOpen ? "fa-angles-left" : "fa-list"}`} />
        </button>}
        <span className="lp_num">Lead #{leadNumber(lead)}</span>
        <button type="button" className="lp_status_pill" onClick={viewOnly ? undefined : onStatus} disabled={!!viewOnly} title="Change the status"><i className="fa-regular fa-calendar-check" />{status}</button>
        {viewOnly && <span className="lp_viewonly"><i className="fa-solid fa-lock me-1" />{viewOnly}</span>}
        <AiHoldControls lead={lead} timezone={timezone} viewOnly={viewOnly} />
        {lead?.customer_id && !inProfile && (
          <a className="lp_profile_btn" href={`/dealer/customers/${lead.customer_id}`} title="The customer's whole history before you call">
            <i className="fa-solid fa-user" />View PulseLoop360<sup>™</sup> Profile{history ? <small>{history}</small> : null}
          </a>
        )}
        <div className="lp_people">
          <PersonPick label="Sales" icon="fa-solid fa-user" value={lead?.salesperson} staff={staff} canEdit={canAssign} onPick={(id) => onSave({ salesperson: id })} />
          <PersonPick label="BDC Agent" icon="fa-solid fa-headset" value={lead?.bdc_agent} staff={staff} canEdit={canAssign} onPick={(id) => onSave({ bdc_agent: id })} />
          <PersonPick label="Manager" icon="fa-solid fa-user-tie" value={lead?.manager} staff={staff} canEdit={canAssign} onPick={(id) => onSave({ manager: id })} />
          {!inProfile && !noList && <span className="lp_nav">
            <button type="button" className="lp_icon" onClick={onPrev} disabled={navigating} title="Previous lead"><i className="fa-solid fa-chevron-left" /></button>
            <button type="button" className="lp_icon" onClick={onNext} disabled={navigating} title="Next lead"><i className="fa-solid fa-chevron-right" /></button>
          </span>}
        </div>
      </div>
      <div className="lp_bar">
        {!inProfile && <button type="button" className="lp_back" onClick={onBack} title="Back to the lead list"><i className="fa-solid fa-arrow-left" /></button>}
        <span className="lp_name">{lead?.name || "Lead"}</span>
        {!viewOnly && <button type="button" className="lp_pencil" onClick={onEdit} title="Edit the buyer"><i className="fa-solid fa-pen" /></button>}
        {viewOnly ? <span className="lp_status"><span className="lp_dot" />{status}</span>
          : <button type="button" className="lp_status" onClick={onStatus}><span className="lp_dot" />{status}<i className="fa-solid fa-chevron-down" /></button>}
        {!viewOnly && <button type="button" className={`lp_hot${lead?.hot ? " on" : ""}`} onClick={() => onHot?.(!lead?.hot)} aria-pressed={!!lead?.hot}
          title={lead?.hot ? "Marked hot - click to unmark" : "Mark this lead hot"}><i className="fa-solid fa-fire" />{lead?.hot ? "HOT" : "Mark hot"}</button>}
        <div className="lp_actions">
          {takeSlot}
          {!viewOnly && <button type="button" className="lp_btn" onClick={onStatus}><i className="fa-solid fa-sliders" />Change Status</button>}
          <button type="button" className="lp_btn" onClick={onNote}><i className="fa-regular fa-file-lines" />Add Note</button>
          <button type="button" className="lp_btn lp_btn_dark" onClick={onAdf}><i className="fa-regular fa-file-code" />View ADF</button>
          {showCheckIn && (
            <a className="lp_btn" href={`/dealer/desk-log?check_in=${lead?._id}`} title="Check the customer in on the Desk Log">
              <i className="fa-solid fa-user-check" />Check in customer</a>
          )}
          {lead?.customer_id && (
            <ExportFormButton customerId={String(lead.customer_id)} dealerId={lead.dealer_id} leadId={lead._id}
              pill={{ label: "Forms", title: "Fill in one of the dealership's forms for this customer", className: "lp_btn" }} />
          )}
          {lead?.phone && !viewOnly && <CallButton phone={lead.phone} leadId={lead._id} dealerId={lead.dealer_id} customerName={lead.name} size="sm" variant="link" label="Call" className="lp_btn" />}
          {!viewOnly && <OpportunityMenu lead={lead} timezone={timezone} onDepartment={onDepartment} hideAdf />}
        </div>
      </div>
    </div>
  );
}

function Fold({ title, icon, extra, children, count }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="lp_card lp_fold">
      <button type="button" className="lp_fold_head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <i className={icon} /><b>{title} ({count})</b>{extra}<i className={`fa-solid fa-chevron-${open ? "up" : "down"} ms-auto`} />
      </button>
      {open && <div className="lp_fold_body">{children}</div>}
    </div>
  );
}

export function LeadLeftColumn({ lead, c360, car, plan, details, timezone, onText, onEmail, onChanged, onEdit, children }) {
  const customer = c360?.customer || null;
  const address = (customer?.addresses || []).filter((a) => !a.is_deleted).sort((a, b) => Number(b.is_primary) - Number(a.is_primary))[0];
  const coBuyer = customer?.details?.co_buyer_name || "";
  const tradeIns = (c360?.trade_ins || []).filter((t) => !t.lead_id || String(t.lead_id) === String(lead?._id));
  const [addTrade, setAddTrade] = useState(false);
  const vois = lead?.vehicles_of_interest || [];
  const facts = car ? vehicleFacts(car) : null;
  const price = facts?.facts.find((f) => f.key === "price")?.value;
  const title = leadVehicle(lead) || lead?.data?.vehicle?.model || "";
  const condition = lead?.data?.vehicle?.condition || lead?.condition || car?.condition || "";
  const leadSpec = { ...vehicleSpec(lead?.data?.vehicle), ...vehicleSpec({ year: lead?.vehicle_year, make: lead?.vehicle_make,
    model: lead?.vehicle_model, vin: lead?.vin, condition }), ...vehicleSpec(car) };
  if (!leadSpec.year && !leadSpec.make && !leadSpec.model && title) leadSpec.model = title;
  const tradeValue = tradeIns.reduce((sum, t) => sum + (Number(t.trade_acv_amount) || Number(t.trade_offer_amount) || 0), 0);
  return (
    <div className="lp_col">
      <div className="lp_card">
        <div className="lp_who">
          <div className="lp_avatar">{initials(lead?.name)}</div>
          <div className="lp_who_text">
            <div className="lp_who_name">{lead?.name || "No name"}{customer?.tier ? <span className={`lp_tier ${customer.tier}`}>{customer.tier.toUpperCase()}</span> : null}
              {onEdit && <button type="button" className="lp_pencil ms-1" onClick={() => onEdit("buyer")} title="Edit the buyer"><i className="fa-solid fa-pen" /></button>}</div>
            {lead?.phone && (
              <div className="lp_line"><i className="fa-solid fa-phone" /><span className="lp_nowrap">{fmtPhone(lead.phone)}</span>
                <button type="button" className="lp_mini" onClick={onText} title="Send a text"><i className="fa-solid fa-message" /></button>
              </div>
            )}
            {lead?.email && <div className="lp_line"><i className="fa-solid fa-envelope" /><span className="lp_break">{lead.email}</span>
              <button type="button" className="lp_mini" onClick={onEmail} title="Send an email"><i className="fa-solid fa-paper-plane" /></button></div>}
            {address && <div className="lp_line"><i className="fa-solid fa-location-dot" /><span className="lp_break">{[address.city, [address.state, address.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ")}</span></div>}
            {(coBuyer || onEdit) && <div className="lp_line"><i className="fa-solid fa-user-group" /><span className="lp_break">{coBuyer ? `Co-buyer: ${coBuyer}` : "No co-buyer"}</span>
              {onEdit && <button type="button" className="lp_pencil ms-1" onClick={() => onEdit("cobuyer")} title={coBuyer ? "Edit the co-buyer" : "Add a co-buyer"}><i className={`fa-solid ${coBuyer ? "fa-pen" : "fa-plus"}`} /></button>}</div>}
          </div>
        </div>
        {onEdit && <div className="lp_card_title mt-2">LEAD<button type="button" className="lp_pencil ms-auto" onClick={() => onEdit("lead")} title="Edit the lead type, department, source and vehicle"><i className="fa-solid fa-pen" /></button></div>}
        <dl className="lp_facts">
          <dt><i className="fa-solid fa-arrow-right-to-bracket" />Source</dt><dd>{lead?.lead_source || lead?.source || "Not set"}</dd>
          <dt><i className="fa-solid fa-diagram-project" />Sub-source</dt><dd>{lead?.sub_source || "None"}</dd>
          <dt><i className="fa-solid fa-building" />Department</dt><dd>{DEPARTMENT_NAMES[leadDepartment(lead)]}</dd>
          <dt><i className="fa-solid fa-door-open" />Up type</dt><dd>{contactTypeLabel(lead)}</dd>
          <dt><i className="fa-solid fa-robot" />AI type</dt><dd>{plan?.sales_type || leadTypeName(lead)}</dd>
          <dt><i className="fa-solid fa-car" />Vehicle wanted</dt><dd>{plan?.vehicle_wanted || (condition ? condition.charAt(0).toUpperCase() + condition.slice(1) : "Not known yet")}</dd>
        </dl>
      </div>
      {title && (
        <div className="lp_card lp_car">
          {facts?.photos?.[0]
            ? <img src={facts.photos[0]} alt="" className="lp_car_img" loading="lazy" />
            : <div className="lp_car_img lp_car_none"><i className="fa-solid fa-car-side" /></div>}
          <div className="lp_car_text">
            <b>{title}</b>
            {(lead?.data?.vehicle?.stock || car?.stock_number) && <small>Stock: {lead?.data?.vehicle?.stock || car?.stock_number}</small>}
            {lead?.vin && <small>VIN: {lead.vin}</small>}
            {price && <span className="lp_price">{price}</span>}
            {car && leadSpec.vin && <span><DetailsButton dealerId={lead?.dealer_id} vin={leadSpec.vin} /></span>}
          </div>
        </div>
      )}
      <Fold title="Trade-In" icon="fa-solid fa-right-left" count={tradeIns.length}
        extra={tradeIns.length ? <span className="lp_est">{money(tradeValue) ? `Est. Value: ${money(tradeValue)}` : "No value yet"}</span> : null}>
        {tradeIns.length ? tradeIns.map((t) => (
          <div key={t._id} className="lp_row">
            <b>{[t.year, t.make, t.model, t.trim].filter(Boolean).join(" ") || t.vin || "Trade-in"}</b>
            <small>{[t.miles ? `${Number(t.miles).toLocaleString("en-US")} mi` : null, t.vin, money(t.trade_acv_amount) ? `ACV ${money(t.trade_acv_amount)}` : null,
              money(t.trade_offer_amount) ? `Offer ${money(t.trade_offer_amount)}` : null].filter(Boolean).join(" · ")}</small>
          </div>
        )) : <small className="text-muted">No trade-in on this lead.</small>}
        {lead?.customer_id && (
          <div className="d-flex gap-3">
            <button type="button" className="lp_link btn btn-link p-0" onClick={() => setAddTrade(true)}>Add trade-in</button>
            <a className="lp_link" href={`/dealer/customers/${lead.customer_id}?tab=tradeins`}>Open trade-ins</a>
          </div>
        )}
        <Modal show={addTrade} onHide={() => setAddTrade(false)} centered size="lg">
          <Modal.Body>
            {addTrade && (
              <TradeInForm customerId={String(lead.customer_id?._id || lead.customer_id)} dealerId={lead.dealer_id} editTradeIn={{}}
                setEditTradeIn={(value) => { if (!value) { setAddTrade(false); onChanged?.(); } }} leads={[lead]} />
            )}
          </Modal.Body>
        </Modal>
      </Fold>
      <Fold title="Vehicles of Interest" icon="fa-solid fa-car-side" count={vois.length + (title ? 1 : 0)}>
        {title && <VehicleSpec spec={leadSpec} note={car ? "From the lead, details from inventory" : "From the lead"} dealerId={lead?.dealer_id} inInventory={!!car} />}
        {lead?._id && <OpportunityActions part="vehicles" lead={lead} onChanged={onChanged} />}
      </Fold>
      <div className="lp_card">
        <div className="lp_card_title">LEAD DETAILS{onEdit && <button type="button" className="lp_pencil ms-auto" onClick={() => onEdit("lead")} title="Edit the lead type, department, source and vehicle"><i className="fa-solid fa-pen" /></button>}</div>
        <dl className="lp_facts lp_facts_tight">
          <dt>Lead date</dt><dd>{shortStamp(lead?.createdAt, timezone)}</dd>
          <dt>Owner</dt><dd>{lead?.assigned_to?.name || "Unassigned"}</dd>
          <dt>Lead age</dt><dd>{lead?.createdAt ? `${Math.max(0, Math.floor((Date.now() - new Date(lead.createdAt).getTime()) / 864e5))} days` : "-"}</dd>
          <dt>Preferred language</dt><dd>{lead?.user_language ? lead.user_language.charAt(0).toUpperCase() + lead.user_language.slice(1) : "English"}</dd>
          <dt>In market</dt><dd>{lead?._id && <OpportunityActions part="market" lead={lead} onChanged={onChanged} />}</dd>
          <dt>Showroom visits</dt><dd>{(details?.visits || []).length ? (details.visits.map((v) => (
            <a key={v.id} className="d-block lp_link" href={`/dealer/desk-log?visit=${v.id}`}>{shortStamp(v.at, timezone)} · {v.outcome || "still open"}</a>
          ))) : "None yet"}</dd>
        </dl>
        {children}
      </div>
    </div>
  );
}

const STEPS = [["received", "New Lead"], ["first_reply", "Contact Made"], ["appointment", "Appointment Set"], ["visit", "Appointment Shown"], ["sold", "Sold"]];

const STATUS_STEP = { "Lead": 0, "New": 0, "Lead Not Contacted": 0, "Contacted - No Next Action": 1, "Contacted - Specific Follow-up": 1,
  "Contacted": 1, "Managerial Review": 1, "Appointment Booked": 2, "No Show": 2, "Visited": 3, "Unsold": 3, "Sold Pending": 4,
  "Sold Delivered": 4 };

export function EngagementProgress({ times, timezone, status = null, showed = false }) {
  const t = times || {};
  let at = STATUS_STEP[status] ?? 0;
  if (showed && at < 3) at = 3;
  STEPS.forEach(([k], i) => { if (t[k] && !(k === "sold" && status === "Unsold")) at = Math.max(at, i); });
  return (
    <div className="lp_card lp_progress">
      <div className="lp_card_title"><i className="fa-solid fa-bullseye" />Engagement Progress{t.lost && !t.sold ? <span className="lp_lost">Closed - lost</span> : null}</div>
      <div className="lp_steps">
        {STEPS.map(([k, label], i) => (
          <div key={k} className={`lp_step${i <= at ? " done" : ""}${i === at ? " now" : ""}`} title={t[k] ? formatTimestamp(t[k], timezone) : i <= at ? "Reached" : "Not yet"}>
            <span className="lp_step_dot">{i <= at ? <i className="fa-solid fa-check" /> : null}</span>
            <span className="lp_step_label">{label}</span>
            {t[k] && i <= at && <span className="lp_step_date">{new Date(t[k]).toLocaleString("en-US", { timeZone: timezone || undefined, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function intentScore({ lead, times, glance, c360, inbound }) {
  const reasons = [];
  let points = 0;
  const add = (n, why) => { points += n; reasons.push(why); };
  const t = times || {};
  if (t.first_reply) add(20, "Replied to us");
  if (inbound >= 3) add(10, `Wrote ${inbound} messages`);
  const chips = glance?.chips || [];
  if (chips.some((c) => ["budget", "monthly", "payoff"].includes(c.key))) add(20, "Talked about price or payments");
  if (chips.some((c) => c.key === "timeline")) add(10, "Gave a timeline");
  if (chips.some((c) => c.key === "trade") || (c360?.trade_ins || []).length) add(10, "Has a trade-in");
  if (t.appointment) add(25, "Appointment set");
  if (t.visit) add(30, "Visited the showroom");
  if ((c360?.deals || []).length || (c360?.repair_orders || []).length) add(15, "Bought or serviced here before");
  if ((c360?.leads || []).length > 1) add(10, `${c360.leads.length} leads with us`);
  if (t.lost && !t.sold) return { level: "Low", reasons: ["Lead closed"], points: 0 };
  const level = points >= 60 ? "High" : points >= 30 ? "Medium" : "Low";
  if (!reasons.length) reasons.push(lead?.fe_lead_status === "Lead" ? "New lead, no reply yet" : "No reply yet");
  return { level, reasons, points };
}

export function LeadRightColumn({ lead, c360, times, glance, inbound, staff, timezone, onSaved, onReload, consent, aiPanel, onPlan, viewOnly = false, onSetAppointment = null }) {
  const now = Date.now();
  const booking = (c360?.bookings || []).filter((b) => String(b.lead_id || "") === String(lead?._id) && b.at && new Date(b.at).getTime() >= now
    && !["Cancelled", "Shown", "No show", "Completed"].includes(b.status)).sort((a, b) => new Date(a.at) - new Date(b.at))[0]
    || (lead?.booking?.booking_date ? { at: lead.booking.booking_date, time: lead.booking.booking_time } : null);
  const tasks = (c360?.open_tasks || []).filter((t) => String(t.lead_id || "") === String(lead?._id));
  const intent = useMemo(() => intentScore({ lead, times, glance, c360, inbound }), [lead, times, glance, c360, inbound]);
  const mine = (c360?.activity || []).filter((a) => String(a.lead_id || "") === String(lead?._id));
  const activity = [...mine].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)).slice(0, 5);
  const reassigned = c360?.reassigned?.[String(lead?._id)] ?? mine.filter((a) => a.kind === "lead_reassigned").length;
  return (
    <div className="lp_col">
      <div className="lp_foot">
        <span><i className="fa-solid fa-circle-check" />Consent: {consent}</span>
        <span className={lead?.fe_lead_status === "DND" || lead?.dnd ? "bad" : ""}><i className="fa-solid fa-ban" />DNC: {lead?.fe_lead_status === "DND" || lead?.dnd ? "Yes" : "No"}</span>
        <span title="How many times this lead moved to another person"><i className="fa-solid fa-rotate" />Reassigned: {reassigned ? `${reassigned}x` : "No"}</span>
        {lead?.wrong_number && <span className="bad" title={`Marked by ${lead.wrong_number.by_name || "staff"} after a call`}><i className="fa-solid fa-phone-slash" />Wrong number{lead.wrong_number.phone ? `: ${lead.wrong_number.phone}` : ""}</span>}
      </div>
      <div className="lp_card">
        <div className="lp_card_title"><i className="fa-solid fa-bullseye" />Next Action<span className="ms-auto">{viewOnly ? null : aiPanel}</span></div>
        {lead?._id && <LeadNextStep key={`n-${lead._id}-${lead.fe_lead_status || ""}`} lead={lead} timezone={timezone} hideFacts onPlan={onPlan} />}
        {!viewOnly && onSetAppointment && <button type="button" className="lp_big_btn" onClick={onSetAppointment}><i className="fa-regular fa-calendar-plus" />Set Appointment</button>}
        <OwnerLine lead={lead} onSaved={onSaved} />
      </div>
      <div className="lp_card">
        <div className="lp_card_title"><i className="fa-regular fa-calendar" />Upcoming Appointment</div>
        {booking ? (
          <div className="lp_row"><b>{dayOnly(booking.at)}{booking.time ? ` at ${time12(booking.time)}` : ""}</b>
            <small>{[booking.type === "service" ? "Service" : "Sales", booking.owner].filter(Boolean).join(" · ")}</small></div>
        ) : <small className="text-muted">None booked.</small>}
      </div>
      <div className="lp_card">
        <div className="lp_card_title"><i className="fa-solid fa-wand-magic-sparkles" />Lead Insights</div>
        <div className="lp_insight">
          <span className={`lp_intent ${intent.level.toLowerCase()}`}>{intent.level} Intent</span>
          <ul>{intent.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      </div>
      <div className="pl lp_tasks"><PlTasks tasks={tasks} dealerId={lead?.dealer_id} onChanged={onReload} leads={[lead]} staffList={staff} customerName={lead?.name || ""} /></div>
      <div className="lp_card">
        <div className="lp_card_title"><i className="fa-solid fa-clock-rotate-left" />Recent Activity
          {lead?.customer_id && <a className="lp_link ms-auto" href={`/dealer/customers/${lead.customer_id}?tab=history`}>View All</a>}</div>
        {activity.length ? activity.map((a, i) => (
          <div key={a._id || i} className="lp_row">
            <b>{String(a.kind || a.type || "activity").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}</b>
            <small>{a.text}</small>
            <small className="text-muted">{shortStamp(a.at, timezone)}</small>
          </div>
        )) : <small className="text-muted">No activity yet.</small>}
      </div>
    </div>
  );
}
