"use client";

import { useEffect, useState } from "react";
import { Alert, Button, Dropdown, Form, Modal, Spinner } from "react-bootstrap";
import { CALL_OUTCOMES, aiFetch, callOutcomeLabel, telHref } from "../ai/components/aiShared";

export default function CallButton({ phone, leadId, dealerId, size = "sm", variant = "outline-custom", label = "Call",
  className = "", iconOnly = false, onLogged, logOnly = false, icon = null, openTick = 0, hideButton = false }) {
  const [show, setShow] = useState(false);
  useEffect(() => { if (openTick) { setOutcome(""); setNotes(""); setError(""); setShow(true); } }, [openTick]);
  const [outcome, setOutcome] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const href = telHref(phone);
  if (!href && !logOnly) return null;

  const open = () => {
    setTimeout(() => { setOutcome(""); setNotes(""); setError(""); setShow(true); }, 400);
  };
  const save = async () => {
    if (!outcome) { setError("Pick how the call went."); return; }
    if (!leadId) { setError("This customer has no lead to log the call on."); return; }
    setSaving(true); setError("");
    try {
      await aiFetch("/api/conversations/notes", {
        method: "POST",
        body: JSON.stringify({ lead_id: leadId, dealer_id: dealerId, internal_use: true, call: true,
          content: `Called the customer${phone ? ` (${phone})` : ""}: ${callOutcomeLabel(outcome)}.${notes.trim() ? ` Notes: ${notes.trim()}` : ""}` }),
      });
      await aiFetch("/api/dealer-ai/call-tasks/log", {
        method: "POST",
        body: JSON.stringify({ lead_id: leadId, dealer_id: dealerId, outcome, note: notes.trim() || null, phone }),
      }).catch(() => null);
      setShow(false);
      onLogged?.();
    } catch (e) {
      setError(e.message || "Could not save the call");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {hideButton ? null : logOnly ? (
        <Button size={size} variant={variant} className={className} title="Log a call made from another phone"
          onClick={() => { setOutcome(""); setNotes(""); setError(""); setShow(true); }}>
          <i className={`${icon || "fa-solid fa-phone-volume"}${iconOnly ? "" : " me-1"}`} />{iconOnly ? null : label}
        </Button>
      ) : (
        <Dropdown className="d-inline-block">
          <Dropdown.Toggle size={size} variant={variant} className={className} title={`Call ${phone} or record a call`}
            aria-label={`Call ${phone} or record a call`}>
            <i className={`${icon || "fa-solid fa-phone"}${iconOnly ? "" : " me-1"}`} />{iconOnly ? null : label}
          </Dropdown.Toggle>
          <Dropdown.Menu>
            <Dropdown.Item href={href} onClick={open}><i className="fa-solid fa-phone me-2" />Call {phone}</Dropdown.Item>
            <Dropdown.Item as="button" type="button" onClick={() => { setOutcome(""); setNotes(""); setError(""); setShow(true); }}>
              <i className="fa-solid fa-clipboard-check me-2" />Record an outcome</Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown>
      )}
      <Modal show={show} onHide={() => setShow(false)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">How did the call go?</Modal.Title></Modal.Header>
        <Modal.Body>
          {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}
          <Form.Select size="sm" className="mb-2" value={outcome} onChange={(e) => setOutcome(e.target.value)} aria-label="Call result">
            <option value="">Pick one</option>
            {CALL_OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Form.Select>
          <Form.Control as="textarea" rows={2} size="sm" placeholder="Notes (optional)" value={notes}
            onChange={(e) => setNotes(e.target.value)} />
          <small className="text-muted d-block mt-2">Saved as a note on the lead and completes its open call task.
            Spoke with the customer sets the lead to Contacted. Closing this box saves nothing.</small>
        </Modal.Body>
        <Modal.Footer>
          <Button size="sm" variant="outline-custom" onClick={() => setShow(false)}>Cancel</Button>
          <Button size="sm" variant="custom" disabled={saving} onClick={save}>{saving ? <Spinner size="sm" /> : "Save"}</Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
