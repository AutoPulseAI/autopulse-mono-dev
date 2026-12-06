"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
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
import { auth, customerSince } from "./pulseAccess";
import "./pulseloop.css";

const TABS = [
  ["overview", "Overview"], ["leads", "Leads & Communications"], ["sales", "Sales"], ["service", "Service"],
  ["appointments", "Appointments"], ["vehicles", "Vehicles"], ["tradeins", "Trade In"], ["equity", "Equity"],
  ["notes", "Notes & Files"], ["history", "History"],
];

const staffCache = new Map();

export default function PulseLoopProfile({ customerId, previous, next, adjacentLoading, onNeighbours }) {
  const router = useRouter();
  const { user, dealerParent, loadingParent } = useUser();
  const activeEntity = dealerParent || (user?.parent_id ? null : user);
  const urlParams = useSearchParams();
  const urlTab = urlParams.get("tab");
  const [tab, setTabState] = useState(urlTab || "overview");
  useEffect(() => { if (urlTab) setTabState(urlTab); }, [urlTab]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [staffList, setStaffList] = useState([]);
  const [notice, setNotice] = useState(null);
  const [replyTo, setReplyTo] = useState(null);
  const [messageLead, setMessageLead] = useState(null);
  const [merging, setMerging] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [showList, setShowListState] = useState(() => {
    try { return localStorage.getItem("customerSideList") !== "closed"; } catch { return true; }
  });
  const setShowList = (fn) => setShowListState((v) => {
    const next = typeof fn === "function" ? fn(v) : fn;
    try { localStorage.setItem("customerSideList", next ? "open" : "closed"); } catch { /* stays for this page */ }
    return next;
  });
  const [showCheckIn, setShowCheckIn] = useState(false);
  const [tradeInCount, setTradeInCount] = useState(null);
  const canMerge = useCan("Merge Duplicates");
  const canAssign = useCan("Assign Leads");
  useEffect(() => { setShowCheckIn(deskLogMenuVisible()); }, []);

  const setTab = (key) => {
    setTabState(key);
    try {
      const u = new URL(window.location.href);
      if (key === "overview") u.searchParams.delete("tab"); else u.searchParams.set("tab", key);
      window.history.replaceState(null, "", u.toString());
    } catch {  }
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
    const key = String(activeEntity.id);
    const hit = staffCache.get(key);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) { setStaffList(hit.staff); return; }
    fetch(`/api/staff/list?dealer_id=${activeEntity.id}`, { headers: auth() })
      .then((r) => r.json()).then((b) => { staffCache.set(key, { staff: b.staff || [], at: Date.now() }); setStaffList(b.staff || []); }).catch(() => {});
  }, [activeEntity?.id]);

  const header = (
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
  );
  if (loadingParent || loading) {
    return showList ? (
      <div className="pl">{header}<div className="pl_layout with_list">
        <CustomerSideList dealerId={activeEntity?.id} currentId={customerId} onNeighbours={onNeighbours} />
        <div className="w_card text-center py-4">Loading customer...</div>
      </div></div>
    ) : <div className="w_card text-center py-4">Loading customer...</div>;
  }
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
  const isClosedLead = (l) => /closed|delivered|dnd|opted out|duplicate/i.test(String(l.fe_lead_status || l.lead_status || l.status || ""));
  const byNewest = [...(leads || [])].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  const mainLead = byNewest.find((l) => !isClosedLead(l)) || byNewest[0] || null;
  const mainLeadOpen = Boolean(mainLead && !isClosedLead(mainLead));
  const idOf = (v) => String(v?._id || v || "");
  const nameOf = (v) => staffList.find((s) => String(s._id) === idOf(v))?.name || v?.name || null;
  const onLeadPersonChange = async (field, value) => {
    try {
      const res = await fetch(`/api/leads/${mainLead._id}`, { method: "PUT", headers: auth(), body: JSON.stringify({ [field]: value || null }) });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.message || out.error || "Could not save");
      setNotice("Saved");
      load();
    } catch (e) { setNotice(null); setError(e.message); }
  };
  const onAssignmentChange = async (assignedTo) => {
    try { await putCustomer({ assigned_to: assignedTo || null }); } catch (e) { setNotice(null); setError(e.message); }
  };
  const message = (channel, phone) => {
    const email = primaryContact(customer.emails)?.value;
    const tel = phone?.value || primaryContact(customer.phones)?.value;
    if (leads?.length) {
      const lead = leads[0];
      setReplyTo({ lead: { ...lead, phone: channel === "sms" ? tel || lead.phone : lead.phone || tel, email: lead.email || email }, channel });
    } else {
      setMessageLead({ name: customer.name || "", email: email || "", phone: tel || "", source: "dealervault", customer_id: customer._id });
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
      {header}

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
              {mainLead ? [["salesperson", "Sales"], ["bdc_agent", "BDC Agent"]].map(([field, label]) => (canAssign ? (
                <select key={field} className="pl_owner" value={idOf(mainLead[field])} onChange={(e) => onLeadPersonChange(field, e.target.value)}
                  aria-label={label} title={`${label} on the lead ${mainLeadOpen ? "" : "(latest lead)"}`.trim()}>
                  <option value="">{label}: Unassigned</option>
                  {staffList.map((s) => <option key={s._id} value={s._id}>{label}: {s.name}</option>)}
                </select>
              ) : <span key={field} className="pl_owner">{label}: {nameOf(mainLead[field]) || "Unassigned"}</span>)) : canAssign ? (
                <select className="pl_owner" value={customer.assigned_to || ""} onChange={(e) => onAssignmentChange(e.target.value)} aria-label="Assigned to">
                  <option value="">Sales: Unassigned</option>
                  {staffList.map((s) => <option key={s._id} value={s._id}>Sales: {s.name}</option>)}
                </select>
              ) : <span className="pl_owner">Sales: {owner?.name || "Unassigned"}</span>}
            </div>
            {showCheckIn && (
              <a className="pl_pill" href={leads?.[0]?._id ? `/dealer/desk-log?check_in=${leads[0]._id}` : "/dealer/desk-log"} title="Check the customer in on the Desk Log">
                <i className="fa-solid fa-user-check me-1" />Check in</a>
            )}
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

          <PlTiles tab={tab} setTab={setTab} vehicles={vehicles} leads={leads} upcoming={upcoming} lastActivity={lastActivity} valueSnapshot={valueSnapshot}
            since={customerSince({ customer, deals, repairOrders, leads })} />

          <div className="pl_tab_body mt-3">
            {tab === "overview" && overviewBody}
            {tab === "leads" && <LeadsTab customerId={customerId} onChanged={load} initialLeadId={urlParams.get("lead")} />}
            {tab === "sales" && <SalesTab deals={deals} />}
            {tab === "service" && <ServiceTab repairOrders={repairOrders} appointments={appointments} />}
            {tab === "appointments" && <AppointmentsTab appointments={allAppointments} bookings={bookings || []} />}
            {tab === "vehicles" && <VehiclesTab vehicles={vehicles} customerId={customerId} dealerId={dealerId} onChanged={load} onOpenTab={setTab} />}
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
