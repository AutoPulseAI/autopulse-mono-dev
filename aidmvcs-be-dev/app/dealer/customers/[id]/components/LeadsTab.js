"use client";
import { markLeadRead } from "../../../utils/leadProfileLink";

import { leadStatusLabel } from "@lib/statusLabels";
import moment from "moment-timezone";
import { useCallback, useEffect, useRef, useState } from "react";
import { Accordion, Alert, Button, Col, Pagination, Row, Spinner } from "react-bootstrap";
import AppIcon, { IconLabel, statusIconName } from "../../../components/AppIcon";
import { useUser } from "../../../context/UserContext";
import { formatTimestamp } from "../../../../utils/dateUtils";
import ViewConversations from "../../../leads/components/viewConversations";
import { leadTypeName } from "../../../leads/components/LeadInfoCard";
import { DEPARTMENT_NAMES, leadDepartment } from "@lib/departmentNames";
import ViewAdfModal, { isAdfLead } from "../../../leads/components/ViewAdfModal";
import { Modal } from "react-bootstrap";
import LeadForm from "../../../leads/components/LeadForm";
import MergeLeads, { MergeDoneToast } from "../../../leads/components/MergeLeads";
import { useCan } from "../../../../hooks/PermissionsContext";

const defaultLeadsPagination = {
  currentPage: 1,
  totalPages: 1,
  totalItems: 0,
  itemsPerPage: 5,
  hasNextPage: false,
  hasPreviousPage: false,
};

const MILESTONES = [
  ["received", "Received"], ["first_response", "First response"], ["first_reply", "Customer replied"],
  ["appointment", "Appointment set"], ["visit", "Showroom visit"], ["sold", "Sold"], ["lost", "Closed - lost"],
];

function Milestones({ times }) {
  if (!times) return null;
  return (
    <div className="border rounded p-2 mb-3 small" aria-label="Lead milestones"
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: "8px 12px" }}>
      {MILESTONES.filter(([key]) => key !== "lost" || times.lost).map(([key, label]) => (
        <div key={key} style={{ minWidth: 0 }}>
          <div className="text-muted text-truncate" style={{ fontSize: "0.75rem" }} title={label}>{label}</div>
          <div className={`text-break ${times[key] ? "" : "text-muted"}`}>{times[key] ? formatTimestamp(times[key]) : "-"}</div>
        </div>
      ))}
    </div>
  );
}

const FOLLOW_UP_DAYS = 90;
function OpportunityHeader({ lead, owner, onHot }) {
  const days = lead.createdAt ? Math.max(0, Math.floor((Date.now() - new Date(lead.createdAt)) / 86400000)) : 0;
  const pct = Math.min(100, Math.round((days / FOLLOW_UP_DAYS) * 100));
  return (
    <div className="cp_opp mb-2">
      <span className="fw-semibold">Opportunity #{String(lead._id).slice(-6).toUpperCase()}</span>
      {owner && <span className="small"><i className="fa-solid fa-user-tie me-1" />{owner}</span>}
      <button type="button" className={`cp_hot${lead.hot ? " on" : ""}`} onClick={() => onHot(!lead.hot)}
        title={lead.hot ? "Marked hot - click to unmark" : "Mark this lead hot"}>
        <i className="fa-solid fa-fire me-1" />{lead.hot ? "HOT" : "Mark hot"}</button>
      <span className="cp_age ms-auto" title={`${days} of ${FOLLOW_UP_DAYS} follow-up days`}>
        <span className="cp_age_bar"><span style={{ width: `${pct}%` }} /></span>{days === 1 ? "1 day old" : `${days} days old`}</span>
    </div>
  );
}

export default function LeadsTab({ customerId, onChanged, initialLeadId = null }) {
  const { dealerParent, user, loadingParent } = useUser();
  const activeEntity = dealerParent || (user?.parent_id ? null : user);

  const [leads, setLeads] = useState([]);
  const [leadsPagination, setLeadsPagination] = useState(defaultLeadsPagination);
  const [leadsLoading, setLeadsLoading] = useState(true);
  const [leadsError, setLeadsError] = useState(null);
  const [activeLeadId, setActiveLeadId] = useState(null);
  useEffect(() => { if (activeLeadId) markLeadRead(activeLeadId); }, [activeLeadId]);
  const [adfModalLeadId, setAdfModalLeadId] = useState(null);
  const [milestones, setMilestones] = useState({});
  const [details, setDetails] = useState({});
  const [newLead, setNewLead] = useState(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeDone, setMergeDone] = useState(null);
  const canMerge = useCan("Merge Duplicates");
  const hasAutoOpenedRef = useRef(false);

  const fetchLeads = useCallback(async (page = 1) => {
    if (loadingParent || !activeEntity?.id || !customerId) return;
    setLeadsLoading(true);
    setLeadsError(null);
    try {
      const params = new URLSearchParams({
        dealer_id: activeEntity.id,
        customer_id: customerId,
        page: String(page),
        limit: String(defaultLeadsPagination.itemsPerPage),
      });
      const response = await fetch(`/api/leads?${params.toString()}`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "Failed to load leads");
      const closed = (l) => /closed|delivered|dnd|opted out|duplicate/i.test(String(l.fe_lead_status || l.lead_status || l.status || ""));
      setLeads([...(data.data || [])].sort((a, b) => Number(closed(a)) - Number(closed(b))));
      const ids = (data.data || []).map((l) => l._id).join(",");
      if (ids) {
        fetch(`/api/leads/milestones?lead_ids=${ids}`, {
          headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
        }).then((r) => (r.ok ? r.json() : null)).then((b) => { if (b) { setMilestones(b.milestones || {}); setDetails(b.details || {}); } }).catch(() => {});
      }
      setLeadsPagination(data.pagination || { ...defaultLeadsPagination, currentPage: page });
    } catch (fetchError) {
      setLeadsError(fetchError.message || "Failed to load leads");
    } finally {
      setLeadsLoading(false);
    }
  }, [activeEntity?.id, customerId, loadingParent]);

  useEffect(() => {
    fetchLeads(1);
  }, [fetchLeads]);

  useEffect(() => {
    if (!hasAutoOpenedRef.current && leads.length > 0) {
      const found = initialLeadId && leads.some((l) => String(l._id) === String(initialLeadId));
      const page = leadsPagination.currentPage || 1;
      if (initialLeadId && !found && page < (leadsPagination.totalPages || 1) && page < 20) {
        fetchLeads(page + 1);
        return;
      }
      hasAutoOpenedRef.current = true;
      setActiveLeadId(found ? initialLeadId : null);
      if (found && (page > 1 || String(leads[0]._id) !== String(initialLeadId))) setTimeout(() => document.getElementById(`lead-${initialLeadId}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
    }
  }, [leads]);

  const setHot = async (lead, hot) => {
    try {
      const res = await fetch(`/api/leads/${lead._id}/details`, { method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
        body: JSON.stringify({ changes: { hot: { from: lead.hot ?? null, to: String(hot) } } }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save");
      setLeads((list) => list.map((l) => (l._id === lead._id ? { ...l, hot } : l)));
    } catch (e) { setLeadsError(e.message); }
  };

  const handleLeadsPageChange = (page) => {
    if (page >= 1 && page <= leadsPagination.totalPages) fetchLeads(page);
  };

  return (
    <div className="w_card">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h3 className="w_card_title mb-0">Leads</h3>
        <div className="d-flex gap-2">
        {canMerge && (leadsPagination.totalItems || leads.length) > 1 && (
          <Button size="sm" variant="outline-custom" onClick={() => setMergeOpen(true)}>
            <i className="fa-solid fa-code-merge me-1" />Merge leads
          </Button>
        )}
        {leads.length > 0 && (
          <Button size="sm" variant="outline-custom" onClick={() => setNewLead({ name: leads[0].name || "",
            email: leads[0].email || "", phone: leads[0].phone || "", customer_id: leads[0].customer_id || null })}>
            <i className="fa-solid fa-plus me-1" />New lead for this customer
          </Button>
        )}
        </div>
      </div>
      <MergeLeads show={mergeOpen} dealerId={activeEntity?.id} customerId={customerId} onHide={() => setMergeOpen(false)}
        onMerged={(r) => { setMergeOpen(false); setMergeDone(r); fetchLeads(1); onChanged?.(); }} />
      <MergeDoneToast done={mergeDone} dealerId={activeEntity?.id} onClose={() => setMergeDone(null)} onUndone={() => { fetchLeads(1); onChanged?.(); }} />

      {leadsError && (
        <Alert variant="danger" dismissible onClose={() => setLeadsError(null)}>{leadsError}</Alert>
      )}

      {leadsLoading && leads.length === 0 ? (
        <div className="text-center py-4"><Spinner animation="border" size="sm" /></div>
      ) : leads.length === 0 ? (
        <div className="text-center py-4 text-muted">No leads found for this customer.</div>
      ) : (
        <Accordion activeKey={activeLeadId} onSelect={(key) => setActiveLeadId(key)}>
          {leads.map((lead) => {
            return (
              <Accordion.Item eventKey={lead._id} key={lead._id} id={`lead-${lead._id}`}>
                <Accordion.Header>
                  <Row className="align-items-center w-100 me-2 small">
                    <Col md={3} className="p_bold">{lead.name || "Unnamed lead"}</Col>
                    <Col md={2}>{lead.lead_source || lead.source || "Unknown"}{lead.sub_source ? ` · ${lead.sub_source}` : ""}</Col>
                    <Col md={2}>{leadStatusLabel(lead) || lead.fe_lead_status || "N/A"}
                      {lead.hot && <span className="cp_hot on ms-1 py-0"><i className="fa-solid fa-fire" /></span>}</Col>
                    <Col md={3}>{lead.email || lead.phone || "No contact"}</Col>
                    <Col md={2} className="text-md-end text-muted">{lead.createdAt ? formatTimestamp(lead.createdAt) : "N/A"}</Col>
                  </Row>
                </Accordion.Header>
                <Accordion.Body>
                  {details[lead._id]?.ai === "linked" && (
                    <Alert variant="light" className="border py-2 small mb-2">
                      <i className="fa-solid fa-link me-1" />
                      Its own lead (status, owner, source, appointments). The AI talks to this customer in one
                      conversation, on their lead for {details[lead._id].ai_lead_label?.[0] || "an earlier vehicle"}
                      {details[lead._id].ai_lead_label?.[1] ? ` from ${formatTimestamp(details[lead._id].ai_lead_label[1])}` : ""}
                      ; it is shown below too.
                    </Alert>
                  )}

                  {activeLeadId === lead._id && <div className="lp_in_profile"><ViewConversations lead={lead} embedded inProfile onLeadSaved={onChanged} onLeadSelected={(next) => next?._id && setLeads((list) => list.map((l) => (String(l._id) === String(next._id) ? { ...l, ...next } : l)))} /></div>}
                </Accordion.Body>
              </Accordion.Item>
            );
          })}
        </Accordion>
      )}

      {leadsPagination.totalPages > 1 && (
        <Pagination size="sm" className="justify-content-center mt-3 mb-0">
          <Pagination.Prev
            disabled={!leadsPagination.hasPreviousPage || leadsLoading}
            onClick={() => handleLeadsPageChange(leadsPagination.currentPage - 1)}
          />
          <Pagination.Item active>{leadsPagination.currentPage}</Pagination.Item>
          <Pagination.Next
            disabled={!leadsPagination.hasNextPage || leadsLoading}
            onClick={() => handleLeadsPageChange(leadsPagination.currentPage + 1)}
          />
        </Pagination>
      )}

      <Modal show={!!newLead} onHide={() => setNewLead(null)} size="lg" centered>
        <Modal.Header closeButton><Modal.Title as="h6">New lead for this customer</Modal.Title></Modal.Header>
        <Modal.Body>
          {newLead && <LeadForm editLead={newLead} setEditLead={() => { setNewLead(null); setTimeout(() => fetchLeads(1), 3000); }} />}
        </Modal.Body>
      </Modal>

      <ViewAdfModal
        show={!!adfModalLeadId}
        onHide={() => setAdfModalLeadId(null)}
        leadId={adfModalLeadId}
      />
    </div>
  );
}
