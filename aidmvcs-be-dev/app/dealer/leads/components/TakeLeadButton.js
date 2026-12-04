"use client";
import { useState } from "react";
import { Button, Modal } from "react-bootstrap";

export default function TakeLeadButton({ lead, me, onTaken, size = "sm", className = "" }) {
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  if (!lead?._id || !me?.parent_id) return null;
  const ownerId = String(lead.assigned_to?._id || lead.assigned_to || "");
  if (ownerId === String(me.id)) return null;
  const takeover = Boolean(ownerId);
  if (takeover && me.role_level !== "staff") return null;
  const owner = lead.assigned_to?.name || "another person";
  const go = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/leads/${lead._id}/take`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not take the lead");
      setAsk(false);
      onTaken?.({ ...lead, assigned_to: data.assigned_to || { _id: me.id, name: me.name } });
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size={size} variant={takeover ? "outline-warning" : "custom"} className={className}
        onClick={(e) => { e.stopPropagation(); takeover ? setAsk(true) : go(); }} disabled={busy}
        title={takeover ? `Make this lead yours (it is ${owner}'s now)` : "Make this lead yours"}>
        <i className={`fa-solid ${takeover ? "fa-hand" : "fa-hand-holding"} me-1`} />{takeover ? "Take over this lead" : "Take it"}
      </Button>
      {error && !ask && <div className="small text-danger">{error}</div>}
      <Modal show={ask} onHide={() => setAsk(false)} centered onClick={(e) => e.stopPropagation()}>
        <Modal.Header closeButton><Modal.Title as="h6">Take over from {owner}?</Modal.Title></Modal.Header>
        <Modal.Body className="small">
          The lead becomes yours. {owner}, the BDC agent and the managers are told, and it is saved in the lead's history.
          {error && <div className="text-danger mt-2">{error}</div>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setAsk(false)}>Cancel</Button>
          <Button variant="warning" onClick={go} disabled={busy}>Take over</Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
