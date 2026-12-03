"use client";
import Link from "next/link";
import { useCan, useConnectEnabled, useLeadMenu } from "../../hooks/PermissionsContext";
import OpenConnectLink from "../../components/connect/OpenConnectLink";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useSidebarTitles } from "../../hooks/useSidebar";
import { ALERTS_CHANGED_EVENT, aiFetch } from "../ai/components/aiShared";
import { deskLogMenuVisible } from "../desk-log/deskLogAccess";
import { LEAD_PAGES as LP, PAGE_PERMISSIONS as PG, USE_AI } from "../../lib/jobRoles";

const AI_ALERT_COUNT_REFRESH_MS = 120_000;

const Sidebar = ({ isOpen, onClose, onOpen }) => {
  const openGroup = (open, setOpen) => { if (!isOpen && onOpen) { onOpen(); setOpen(true); return; } setOpen(!open); };

  const manage_role = useCan("Manage Employee's  Role");
  const manage_staff = useCan("Manage Employee");
  const hasManageLeads = useCan("Manage Leads");
  const canAssignRules = useCan("Lead assignment rules");
  const viewAssignedOnly = useCan("View Assigned Leads");
  const viewAllReadOnly = useCan("View All Leads (Read Only)");
  const hasViewAssigned = viewAssignedOnly || viewAllReadOnly;
  const canFollowupSettings = useCan("Manage Follow-up setting");
  const canMessageTemplate = useCan("Manage Message Template");
  const canSubscription = useCan("Manage Subscription");
  const canSupport = useCan("Manage Support Ticket");
  const canManageDealer = useCan("manage_dealer");
  const canEmailAccounts = useCan("Manage Email Accounts");
  const canForms = useCan("Manage Forms");
  const pg = {
    salesDash: useCan(PG.sales_dashboard), serviceDash: useCan(PG.service_dashboard), deskLog: useCan(PG.desk_log),
    serviceCustomers: useCan(PG.service_customers), serviceAppts: useCan(PG.service_appointments),
    parts: useCan(PG.parts_inventory), sold: useCan(PG.sold_customers), inventory: useCan(PG.inventory), activity: useCan(PG.activity),
  };
  const useAi = useCan(USE_AI);
  const connectEnabled = useConnectEnabled();
  const leadTop = useLeadMenu();
  const lp = { panel: useCan(LP.lead_panel), list: useCan(LP.lead_list), add: useCan(LP.add_lead), imp: useCan(LP.import_leads), sources: useCan(LP.lead_sources) };
  const leadMenu = leadTop || lp.panel;

  const pathname = usePathname();
  const onLeadPages = /^\/dealer\/(leads|lead-sources)(\/|$)/.test(pathname || "");
  const [leadsOpen, setLeadsOpen] = useState(onLeadPages);
  useEffect(() => { if (onLeadPages) setLeadsOpen(true); }, [onLeadPages]);
  const sidebarRef = useRef();
  useSidebarTitles(sidebarRef, isOpen);

  const leadsHref = hasManageLeads ? "/dealer/leads" : "/dealer/leads?assignment=my";
  const bookingHref = hasManageLeads ? "/dealer/booking" : "/dealer/booking?assignment=my";

  const adminLinks = ["/dealer/admin", "/dealer/roles", "/dealer/staff", "/dealer/email-accounts", "/dealer/settings",
    "/dealer/do-not-contact", "/dealer/email-domains", "/dealer/lead-sources", "/dealer/ip-restriction"];
  const isAdminActive = adminLinks.includes(pathname);
  const [adminOpen, setAdminOpen] = useState(isAdminActive);

  const canSeeAi = (hasManageLeads || hasViewAssigned) && useAi;
  const SERVICE_PAGES = ["/dealer/service", "/dealer/service-appointments", "/dealer/parts-inventory"];
  const isServicePage = SERVICE_PAGES.includes(pathname);
  const [salesOpen, setSalesOpen] = useState(!isServicePage);
  const [serviceOpen, setServiceOpen] = useState(isServicePage);
  const [aiAlertCount, setAiAlertCount] = useState(0);
  useEffect(() => {
    if (!canSeeAi) return undefined;
    const loadCount = () => aiFetch("/api/dealer-ai/alerts?count_only=1")
      .then((data) => setAiAlertCount(data.unhandled_count || 0))
      .catch(() => setAiAlertCount(0));
    loadCount();
    const timer = setInterval(loadCount, AI_ALERT_COUNT_REFRESH_MS);
    window.addEventListener(ALERTS_CHANGED_EVENT, loadCount);
    return () => {
      clearInterval(timer);
      window.removeEventListener(ALERTS_CHANGED_EVENT, loadCount);
    };
  }, [canSeeAi]);

  const [showDeskLog, setShowDeskLog] = useState(false);
  useEffect(() => { setShowDeskLog(deskLogMenuVisible()); }, []);

  const getLinkClass = (href) => {
    return pathname === href ? "nav-link active" : "nav-link";
  };

  useEffect(() => {
    const handleClick = (event) => {
      if (!isOpen || window.innerWidth >= 991) return;

      const target = event.target;
      const insideSidebar = sidebarRef.current?.contains(target);

      if (!insideSidebar) {
        onClose?.();
      }

      else if (target.closest(".nav-link")) {
        if (!target.closest(".submenu-toggle")) {
          onClose?.();
        }
      }
    };

    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, [isOpen, onClose]);

  return (
    <div ref={sidebarRef} className={`sidebar ${isOpen ? "open" : "narrow"}`}>
      <ul className="list-unstyled">

        {(pg.salesDash || (showDeskLog && pg.deskLog) || hasManageLeads || hasViewAssigned) && <MenuGroup icon="fa-chart-column" label="Sales" open={salesOpen} onToggle={() => openGroup(salesOpen, setSalesOpen)}>
          {pg.salesDash && (
            <Suspense fallback={<DashboardLink department="sales" active={false} />}>
              <DashboardLinkFromUrl department="sales" onDashboard={pathname === "/dealer/dashboard"} />
            </Suspense>
          )}
          {showDeskLog && pg.deskLog && (
            <li>
              <Link href="/dealer/desk-log" className={getLinkClass("/dealer/desk-log")}>
                <i className="fa-regular fa-clipboard-list"></i>Desk Log
              </Link>
            </li>
          )}

          {canSeeAi && <TasksLink active={pathname === "/dealer/ai/actions"} alerts={aiAlertCount} />}
          {leadMenu && (hasManageLeads || hasViewAssigned) && (
            <li className="lead_menu">
              <div className="d-flex align-items-center">
                <Link href={leadsHref} className={`${getLinkClass("/dealer/leads")} flex-grow-1`}>
                  <i className="fa-regular fa-magnet"></i>Leads
                </Link>
                <button type="button" className="lead_menu_toggle" aria-label={leadsOpen ? "Hide lead pages" : "Show lead pages"} aria-expanded={leadsOpen}
                  onClick={() => setLeadsOpen((v) => !v)}><i className={`fa-solid fa-chevron-${leadsOpen ? "up" : "down"}`} /></button>
              </div>
              {leadsOpen && (
                <ul className="lead_menu_list list-unstyled">
                  {(leadTop || lp.list) && <li><Link href={leadsHref} className={getLinkClass("/dealer/leads")}>Lead List</Link></li>}
                  {(leadTop || lp.add) && <li><Link href="/dealer/leads/new" className={getLinkClass("/dealer/leads/new")}>Add Lead</Link></li>}
                  {(leadTop || lp.imp) && <li><Link href="/dealer/leads/import" className={getLinkClass("/dealer/leads/import")}>Import Leads</Link></li>}
                  {canAssignRules && <li><Link href="/dealer/leads/assignment" className={getLinkClass("/dealer/leads/assignment")}>Lead Assignment</Link></li>}
                  {(leadTop || lp.sources) && <li><Link href="/dealer/lead-sources" className={getLinkClass("/dealer/lead-sources")}>Lead Sources</Link></li>}
                </ul>
              )}
            </li>
          )}
          {(hasManageLeads || hasViewAssigned) && (
            <li>
              <Link href="/dealer/customers" className={getLinkClass("/dealer/customers")}>
                <i className="fa-regular fa-users"></i>Customers
              </Link>
            </li>
          )}
          {(hasManageLeads || hasViewAssigned) && (
            <li>
              <Link href={bookingHref} className={getLinkClass("/dealer/booking")}>
                <i className="fa-regular fa-calendar-check"></i>Appointments
              </Link>
            </li>
          )}
          {canSeeAi && (
            <>
              <li>
                <Link href="/dealer/ai/messages" className={getLinkClass("/dealer/ai/messages")}>
                  <i className="fa-regular fa-message-bot"></i>AI Messages
                </Link>
              </li>
              <li>
                <Link href="/dealer/ai/insights" className={getLinkClass("/dealer/ai/insights")}>
                  <i className="fa-regular fa-chart-line"></i>AI Insights
                </Link>
              </li>
            </>
          )}
        </MenuGroup>}

        {(pg.serviceDash || pg.serviceCustomers || pg.serviceAppts || pg.parts) && <MenuGroup icon="fa-screwdriver-wrench" label="Service" open={serviceOpen} onToggle={() => openGroup(serviceOpen, setServiceOpen)}>
          {pg.serviceDash && (
            <Suspense fallback={<DashboardLink department="service" active={false} />}>
              <DashboardLinkFromUrl department="service" onDashboard={pathname === "/dealer/dashboard"} />
            </Suspense>
          )}
          {pg.serviceCustomers && (
            <li>
              <Link href="/dealer/service" className={getLinkClass("/dealer/service")}>
                <i className="fa-regular fa-car-wrench"></i>Service Customers
              </Link>
            </li>
          )}
          {pg.serviceAppts && (
            <li>
              <Link href="/dealer/service-appointments" className={getLinkClass("/dealer/service-appointments")}>
                <i className="fa-regular fa-calendar-clock"></i>Service Appointments
              </Link>
            </li>
          )}
          {pg.parts && (
            <li>
              <Link href="/dealer/parts-inventory" className={getLinkClass("/dealer/parts-inventory")}>
                <i className="fa-regular fa-boxes-stacked"></i>Parts Inventory
              </Link>
            </li>
          )}
        </MenuGroup>}

        {pg.activity && (
          <li>
            <Link href="/dealer/activity" className={getLinkClass("/dealer/activity")}>
              <i className="fa-regular fa-clock-rotate-left"></i>Activity
            </Link>
          </li>
        )}

        {hasManageLeads && (
          <li>
            <Link href="/dealer/campaigns" className={getLinkClass("/dealer/campaigns")}>
              <i className="fa-regular fa-bullhorn"></i>Campaigns
            </Link>
          </li>
        )}

        {pg.sold && (
          <li>
            <Link href="/dealer/sales" className={getLinkClass("/dealer/sales")}>
              <i className="fa-regular fa-file-invoice-dollar"></i>Sold Customers
            </Link>
          </li>
        )}

        {canMessageTemplate && (
          <li>
            <Link href="/dealer/message-template" className={getLinkClass("/dealer/message-template")}>
              <i className="fa-regular fa-gear"></i>Message Template
            </Link>
          </li>
        )}

        {canSubscription && (
          <>

            <li>
              <Link href="/dealer/subscribe" className={getLinkClass("/dealer/subscribe")}>
                <i className="fa-regular fa-calendar-range"></i>My Subscription
              </Link>
            </li>
          </>
        )}

        {canSupport && (
          <li>
            <Link href="/dealer/support" className={getLinkClass("/dealer/support")}>
              <i className="fa-regular fa-square-question"></i>Support Ticket
            </Link>
          </li>
        )}

        {canManageDealer && (
          <li>
            <Link href="/dealer/dealers" className={getLinkClass("/dealer/dealers")}>
              <i className="fa-regular fa-users"></i>Dealer
            </Link>
          </li>
        )}

        {pg.inventory && (
          <li>
            <Link href="/dealer/vehicle" className={getLinkClass("/dealer/vehicle")}>
              <i className="fa-regular fa-car"></i>Manage Vehicle
            </Link>
          </li>
        )}

        {connectEnabled && (
          <li>
            <OpenConnectLink tokenKey="dealertoken" />
          </li>
        )}

        {(manage_role || manage_staff || canForms || canFollowupSettings) && (
          <li className="submenu">
            <button
              className={`nav-link submenu-toggle ${adminOpen ? "open" : ""}`}
              onClick={() => openGroup(adminOpen, setAdminOpen)}
            >
              <i className="fa-regular fa-user-gear"></i>Admin
              <i className={`fa-solid fa-chevron-${adminOpen ? "up" : "down"} ms-auto`}></i>
            </button>

            {adminOpen && (
              <ul className="submenu-list">
                <li>
                  <Link href="/dealer/admin" className={getLinkClass("/dealer/admin")}>
                    <i className="fa-regular fa-sliders"></i>Administration
                  </Link>
                </li>
                {(manage_staff || manage_role) && (
                  <li>
                    <Link href="/dealer/staff" className={getLinkClass("/dealer/staff")}>
                      <i className="fa-regular fa-users-line"></i>Employee Management
                    </Link>
                  </li>
                )}

                {canEmailAccounts && (
                  <li>
                    <Link href="/dealer/email-accounts" className={getLinkClass("/dealer/email-accounts")}>
                      <i className="fa-regular fa-envelopes"></i>Email Setup
                    </Link>
                  </li>
                )}

                {canFollowupSettings && (
                  <li>

                    <Link href="/dealer/settings" className={getLinkClass("/dealer/settings")}>
                      <i className="fa-regular fa-gear"></i>Settings
                    </Link>
                  </li>
                )}
                {canForms && (
                  <li>
                    <Link href="/dealer/forms" className={getLinkClass("/dealer/forms")}>
                      <i className="fa-regular fa-file-pdf"></i>Forms Library
                    </Link>
                  </li>
                )}
                {canFollowupSettings && (
                  <li>
                    <Link href="/dealer/report-schedule" className={getLinkClass("/dealer/report-schedule")}>
                      <i className="fa-regular fa-calendar"></i>Report Scheduling
                    </Link>
                  </li>
                )}
              </ul>
            )}
          </li>
        )}
      </ul>
    </div>
  );
};

export default Sidebar;

function DashboardLinkFromUrl({ department, onDashboard }) {
  const current = useSearchParams().get("department") || "";
  return <DashboardLink department={department} active={onDashboard && current === department} />;
}

function DashboardLink({ department, active }) {
  return (
    <li>
      <Link href={`/dealer/dashboard?department=${department}`} className={active ? "nav-link active" : "nav-link"}>
        <i className={`fa-regular ${department === "service" ? "fa-gauge" : "fa-chart-column"}`}></i>
        {department === "service" ? "Service Dashboard" : "Sales Dashboard"}
      </Link>
    </li>
  );
}

function MenuGroup({ icon, label, open, onToggle, children }) {
  return (
    <li className="submenu">
      <button className={`nav-link submenu-toggle ${open ? "open" : ""}`} onClick={onToggle} aria-expanded={open}>
        <i className={`fa-regular ${icon}`}></i>{label}
        <i className={`fa-solid fa-chevron-${open ? "up" : "down"} ms-auto`}></i>
      </button>
      {open && <ul className="submenu-list">{children}</ul>}
    </li>
  );
}

function TasksLink({ active, alerts }) {
  return (
    <li>
      <Link href="/dealer/ai/actions?tab=tasks" className={active ? "nav-link active" : "nav-link"}>
        <i className="fa-regular fa-list-check"></i>Tasks
        {alerts > 0 && (
          <span className="badge rounded-pill bg-danger ms-auto" title="Customers waiting on us">{alerts}</span>
        )}
      </Link>
    </li>
  );
}
