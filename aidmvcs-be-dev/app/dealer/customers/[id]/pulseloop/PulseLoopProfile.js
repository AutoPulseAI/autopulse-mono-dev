"use client";
// PulseLoop360™ Customer Profile - Betsy's mock-up "PULSELOOP360 CUSTOMER PROFILE" (email 29 Nov 2026). The customer
// profile for every role: the same screen, each role only loses the buttons it may not use.
//
// Where each piece of the classic profile went (nothing dropped):
//   name / parts, preferences, totals, emails / phones / addresses, More details  -> CUSTOMER card (left)
//   Assigned to                                    -> header strip ("Sales: …") and the SALES view
//   Open tasks (Add, Open, Complete, Dismiss)      -> Open Tasks card
//   Export to form                                 -> Forms ▾ (and Credit App = the credit application form)
//   Check in, Print, Merge, Google / Facebook / LinkedIn search -> … menu
//   Call / Text / Email                            -> the icons beside the numbers and the email
//   Possible duplicate banner, lease-end bar       -> above the strip, as before
//   DMS key information                            -> CUSTOMER card > More details
//   Recent Activity (search, filters)              -> History tab (View Full Activity History)
//   Leads & Communications, Sales, Service, Appointments, Vehicles, Trade In -> the bottom tabs, unchanged
//   Customer side list, Previous / Next            -> page head (Customer list, Previous, Next)
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Dropdown, Modal } from "react-bootstrap";
import { useUser } from "../../../context/UserContext";
import { useCan } from "../../../../hooks/PermissionsContext";
import { primaryContact } from "../components/CustomerHeader";
import { LeaseBar } from "../components/DmsDetails";
import PossibleMatch from "../components/PossibleMatch";
import LeadsTab from "../components/LeadsTab";
import SalesTab from "../components/SalesTab";
import ServiceTab from "../components/ServiceTab";
import AppointmentsTab from "../components/AppointmentsTab";
import VehiclesTab from "../components/VehiclesTab";
import TradeInTab from "../components/TradeInTab";
import ExportFormButton from "../components/ExportFormButton";
import MergeFinder from "../components/MergeFinder";
import CustomerSideList from "../components/CustomerSideList";
import LeadForm from "../../../leads/components/LeadForm";
import EmailReplyModal from "../../../leads/components/EmailReplyModal";
import { deskLogMenuVisible } from "../../../desk-log/deskLogAccess";
import { liveAddresses } from "../../../../lib/customerAddresses";
import PlCustomerCard from "./PlCustomerCard";
import PlTasks from "./PlTasks";
import { PlTiles, PlVehicles, PlTimeline } from "./PlOverviewRight";
import { CommPrefsModal, EquityTab, HistoryTab, NotesTab } from "./PlExtraTabs";
import { auth } from "./pulseAccess";
import "./pulseloop.css";

const TABS = [
  ["overview", "Overview"], ["leads", "Leads & Communications"], ["sales", "Sales"], ["service", "Service"],
  ["appointments", "Appointments"], ["vehicles", "Vehicles"], ["tradeins", "Trade In"], ["equity", "Equity"],
  ["notes", "Notes & Files"], ["history", "History"],
];

export default function PulseLoopProfile({ customerId, previous, next, adjacentLoading, onNeighbours }) {
  const router = useRouter();
  const { user, dealerParent, loadingParent } = useUser();
  const activeEntity = dealerParent || (user?.parent_id ? null : user);
  const [urlParams] = useState(() => (typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search)));
  const [tab, setTabState] = useState(urlParams.get("tab") || "overview");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [staffList, setStaffList] = useState([]);
  const [notice, setNotice] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [messageLead, setMessageLead] = useState(null);
  const [merging, setMerging] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [showList, setShowList] = useState(false);
  const [showCheckIn, setShowCheckIn] = useState(false);
  const [tradeInCount, setTradeInCount] = useState(null);
  const canMerge = useCan("Manage Leads");
  const canAssign = useCan("Assign Leads");
  useEffect(() => { setShowCheckIn(deskLogMenuVisible()); }, []);

  const setTab = (key) => {
    setTabState(key);
    try {
      const u = new URL(window.location.href);
      if (key === "overview") u.searchParams.delete("tab"); else u.searchParams.set("tab", key);
      window.history.replaceState(null, "", u.toString());
    } catch { /* the tab still changes */ }
  };

  const load = useCallback(async () => {
    if (loadingParent || !activeEntity?.id || !customerId) return;
    setError(null);
    try {
      const res = await fetch(`/api/customers/${customerId}/360?${new URLSearchParams({ dealer_id: activeEntity.id })}`, { headers: auth() });
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || "Failed to load customer");
      setData(body.data);
      setTradeInCount((body.data.trade_ins || []).length);
    } catch (e) {
      setError(e.message || "Failed to load customer");
    } finally {
      setLoading(false);
    }
  }, [activeEntity?.id, customerId, loadingParent]);
  useEffect(() => { setLoading(true); load(); }, [load]);

  useEffect(() => {
    if (!activeEntity?.id) return;
    fetch(`/api/staff/list?dealer_id=${activeEntity.id}`, { headers: auth() })
      .then((r) => r.json()).then((b) => setStaffList(b.staff || [])).catch(() => {});
  }, [activeEntity?.id]);

  if (loadingParent || loading) return <div className="w_card text-center py-4">Loading customer...</div>;
  if (error) {
    return (
      <div className="w_card"><Alert variant="danger">{error}</Alert>
        <button type="button" className="pl_head_btn" onClick={() => router.push("/dealer/customers")}><i className="fa-solid fa-arrow-left me-2" />Back to Customers</button>
      </div>
    );
  }
  if (!data) return null;

  const { customer, value_snapshot: valueSnapshot, overview, activity, deals, repair_orders: repairOrders, appointments,
    all_appointments: allAppointments, vehicles, leads, dms, bookings, open_tasks: openTasks, trade_ins: tradeIns } = data;
  const dealerId = customer.dealer_id;
  const now = Date.now();
  const upcoming = (allAppointments || []).filter((a) => a.computed_date && new Date(a.computed_date).getTime() >= now).length
    + (bookings || []).filter((b) => b.at && new Date(b.at).getTime() >= now && !["Cancelled", "Shown", "No show", "Completed"].includes(b.status)).length;
  const lastActivity = valueSnapshot?.last_activity_at;
  const customerNumber = customer.extra?.dealervault?.customer_numbers?.[0] || dms?.person?.customer_number || null;
  const shownId = customerNumber || String(customer._id).slice(-8).toUpperCase();
  const owner = staffList.find((s) => String(s._id) === String(customer.assigned_to));
  const counts = { leads: leads?.length || 0, sales: deals?.length || 0, service: repairOrders?.length || 0,
    appointments: allAppointments?.length || 0, vehicles: vehicles?.length || 0, tradeins: tradeInCount ?? (tradeIns || []).length };
  const tabLabel = (key, label) => (counts[key] ? `${label} (${counts[key]})` : label);

  const putCustomer = async (body) => {
    const res = await fetch(`/api/customers/${customer._id}`, { method: "PUT", headers: auth(), body: JSON.stringify({ dealer_id: dealerId, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.message || out.error || "Could not save");
    setNotice("Saved");
    load();
  };
  const sendContact = async (body) => {
    const res = await fetch(`/api/customers/${customer._id}/contacts`, { method: "POST", headers: auth(),
      body: JSON.stringify({ dealer_id: dealerId, update_open_leads: true, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.message || out.error || "Could not save");
    setNotice(`Saved${out.leads_updated ? ` · ${out.leads_updated} open lead(s) now use it` : ""}`);
    load();
  };
  const onAssignmentChange = async (assignedTo) => {
    try { await putCustomer({ assigned_to: assignedTo || null }); } catch (e) { setNotice(null); setError(e.message); }
  };
  // Text / email: the newest lead's reply window (as the classic profile); a customer with no lead gets the
  // new-lead-and-first-message form.
  const message = (channel, phone) => {
    const email = primaryContact(customer.emails)?.value;
    const tel = phone?.value || primaryContact(customer.phones)?.value;
    if (leads?.length) {
      const lead = leads[0];
      setReplyTo({ lead: { ...lead, phone: channel === "sms" ? tel || lead.phone : lead.phone || tel, email: lead.email || email }, channel });
    } else {
      setMessageLead({ name: customer.name || "", email: email || "", phone: tel || "", source: "dealervault" });
    }
  };
  const searchFor = encodeURIComponent([customer.name, liveAddresses(customer)[0]?.city].filter(Boolean).join(" "));

  const overviewBody = (
    <div className="pl_grid">
      <div className="pl_col">
        <PlCustomerCard customer={customer} valueSnapshot={valueSnapshot} dms={dms} deals={deals} leads={leads}
          repairOrders={repairOrders} appointments={appointments} bookings={bookings} staffList={staffList}
          putCustomer={putCustomer} sendContact={sendContact} onAssignmentChange={onAssignmentChange}
          onText={(p) => message("sms", p)} onEmail={() => message("email")} callLeadId={leads?.[0]?._id} dealerId={dealerId} />
        <PlTasks tasks={openTasks || []} dealerId={activeEntity?.id} onChanged={load} leads={leads || []} staffList={staffList}
          customerName={[customer.first_name, customer.last_name].filter(Boolean).join(" ")} />
      </div>
      <div className="pl_col">
        <PlVehicles vehicles={vehicles || []} dealerName={activeEntity?.name || activeEntity?.dealer_name} onOpenTab={setTab} />
        <PlTimeline overview={overview || []} activity={activity || []} onViewAll={() => setTab("history")} />
      </div>
    </div>
  );

  return (
    <div className="pl">
      <div className="pl_head">
        <button type="button" className="pl_head_btn" onClick={() => router.push("/dealer/customers")} title="Back to Customers"><i className="fa-solid fa-arrow-left" /></button>
        <h3>PulseLoop360<span className="tm">™</span> Customer Profile</h3>
        <button type="button" className="pl_head_btn" onClick={() => setShowList((v) => !v)} aria-pressed={showList}>
          <i className="fa-solid fa-list me-2" />{showList ? "Hide customer list" : "Customer list"}</button>
        <button type="button" className="pl_head_btn" disabled={adjacentLoading || !previous} onClick={() => previous && router.push(`/dealer/customers/${previous._id}`)}>
          <i className="fa-solid fa-arrow-left me-2" />Previous Customer</button>
        <button type="button" className="pl_head_btn" disabled={adjacentLoading || !next} onClick={() => next && router.push(`/dealer/customers/${next._id}`)}>
          Next Customer<i className="fa-solid fa-arrow-right ms-2" /></button>
      </div>

      <div className={`pl_layout${showList ? " with_list" : ""}`}>
        {showList && <CustomerSideList dealerId={activeEntity?.id} currentId={customerId} onNeighbours={onNeighbours} />}
        <div style={{ minWidth: 0 }}>
          <PossibleMatch customerId={customerId} dealerId={dealerId} />
          <LeaseBar dms={dms} />

          <div className="pl_strip">
            <div className="pl_strip_title">
              <span>Customer: {customer.name || "Unnamed customer"}</span>
              <span className="pl_strip_sep">|</span>
              <span title={customerNumber ? "The DMS customer number" : "The CRM customer record"}>Customer ID: {shownId}</span>
              {canAssign ? (
                <select className="pl_owner" value={customer.assigned_to || ""} onChange={(e) => onAssignmentChange(e.target.value)} aria-label="Assigned to">
                  <option value="">Sales: Unassigned</option>
                  {staffList.map((s) => <option key={s._id} value={s._id}>Sales: {s.name}</option>)}
                </select>
              ) : <span className="pl_owner">Sales: {owner?.name || "Unassigned"}</span>}
            </div>
            <button type="button" className="pl_pill" onClick={() => setPrefsOpen(true)}>Communication Preferences</button>
            <ExportFormButton customerId={String(customer._id)} dealerId={dealerId} onMessage={setNotice}
              pill={{ label: "Credit App", title: "Fill in the dealership's credit application for this customer", match: /credit/i,
                empty: "No credit application form yet - add one in Admin → Forms Library." }} />
            <ExportFormButton customerId={String(customer._id)} dealerId={dealerId} onMessage={setNotice} pill={{ label: "Forms", title: "Export to form" }} />
            <Dropdown align="end">
              <Dropdown.Toggle as="button" type="button" className="pl_pill pl_pill_icon" bsPrefix="x" aria-label="More actions">
                <i className="fa-solid fa-ellipsis" />
              </Dropdown.Toggle>
              <Dropdown.Menu className="pl_menu" popperConfig={{ strategy: "fixed" }}>
                {showCheckIn && <Dropdown.Item href={leads?.[0]?._id ? `/dealer/desk-log?check_in=${leads[0]._id}` : "/dealer/desk-log"}><i className="fa-solid fa-user-check" />Check in (Desk Log)</Dropdown.Item>}
                <Dropdown.Item onClick={() => window.print()}><i className="fa-solid fa-print" />Print</Dropdown.Item>
                {canMerge && <Dropdown.Item onClick={() => setMerging(true)}><i className="fa-solid fa-code-merge" />Merge with another customer</Dropdown.Item>}
                <Dropdown.Divider />
                <Dropdown.Item href={`https://www.google.com/search?q=${searchFor}`} target="_blank" rel="noopener noreferrer"><i className="fa-brands fa-google" />Search Google</Dropdown.Item>
                <Dropdown.Item href={`https://www.facebook.com/search/top?q=${searchFor}`} target="_blank" rel="noopener noreferrer"><i className="fa-brands fa-facebook-f" />Search Facebook</Dropdown.Item>
                <Dropdown.Item href={`https://www.linkedin.com/search/results/all/?keywords=${searchFor}`} target="_blank" rel="noopener noreferrer"><i className="fa-brands fa-linkedin-in" />Search LinkedIn</Dropdown.Item>
              </Dropdown.Menu>
            </Dropdown>
          </div>

          {notice && <Alert variant="success" className="py-1 small" dismissible onClose={() => setNotice(null)}>{typeof notice === "string" ? notice : notice.text}</Alert>}

          <PlTiles tab={tab} setTab={setTab} vehicles={vehicles} leads={leads} upcoming={upcoming} lastActivity={lastActivity} valueSnapshot={valueSnapshot} />

          <div className="pl_tab_body mt-3">
            {tab === "overview" && overviewBody}
            {tab === "leads" && <LeadsTab customerId={customerId} onChanged={load} initialLeadId={urlParams.get("lead")} />}
            {tab === "sales" && <SalesTab deals={deals} />}
            {tab === "service" && <ServiceTab repairOrders={repairOrders} appointments={appointments} />}
            {tab === "appointments" && <AppointmentsTab appointments={allAppointments} bookings={bookings || []} />}
            {tab === "vehicles" && <VehiclesTab vehicles={vehicles} leads={leads} customerId={customerId} dealerId={dealerId} onChanged={load} />}
            {tab === "tradeins" && <TradeInTab customerId={customerId} />}
            {tab === "equity" && <EquityTab tradeIns={tradeIns || []} dms={dms} />}
            {tab === "notes" && <NotesTab customer={customer} activity={activity || []} putCustomer={putCustomer} />}
            {tab === "history" && <HistoryTab customerId={customerId} dealerId={dealerId} overview={overview || []} activity={activity || []} />}
          </div>

          <nav className="pl_tabs" aria-label="Customer profile sections">
            {TABS.map(([key, label]) => (
              <button type="button" key={key} className={`pl_tab${tab === key ? " on" : ""}`} onClick={() => setTab(key)} aria-current={tab === key ? "page" : undefined}>
                {tabLabel(key, label)}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {canMerge && <MergeFinder show={merging} customerId={String(customer._id)} dealerId={dealerId}
        onHide={() => setMerging(false)} onMerged={() => { setMerging(false); load(); }} />}
      <CommPrefsModal show={prefsOpen} onHide={() => setPrefsOpen(false)} customer={customer} dms={dms} activity={activity || []}
        leads={leads || []} putCustomer={putCustomer} />
      {replyTo && (
        <EmailReplyModal lead={replyTo.lead} dealer_id={replyTo.lead.dealer_id || dealerId} communicationType={replyTo.channel}
          selectedConversation={{ lead_id: replyTo.lead._id }} onClose={() => setReplyTo(null)} onReplySuccess={load} />
      )}
      <Modal show={!!messageLead} onHide={() => { setMessageLead(null); load(); }} centered>
        <Modal.Header closeButton><Modal.Title>Send a message</Modal.Title></Modal.Header>
        <Modal.Body>{messageLead && <LeadForm editLead={messageLead} setEditLead={(v) => { setMessageLead(v); if (!v) load(); }} />}</Modal.Body>
      </Modal>
    </div>
  );
}
