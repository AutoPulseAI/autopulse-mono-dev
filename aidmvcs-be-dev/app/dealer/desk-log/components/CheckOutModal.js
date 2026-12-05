"use client";
import { useState } from "react";
import { Alert, Button, Form, Modal } from "react-bootstrap";
import moment from "moment-timezone";

const CHOICES = [
  { value: "in_showroom", label: "In showroom" },
  { value: "checked_out", label: "Checked out" },
  { value: "left_without_buying", label: "Left without buying" },
];

export default function CheckOutModal({ row, tz, onHide, onSave }) {
  const [status, setStatus] = useState(row.checkout_status && row.checkout_status !== "in_showroom" ? row.checkout_status : "checked_out");
  const [at, setAt] = useState(moment(row.checked_out_at || new Date()).tz(tz).format("YYYY-MM-DDTHH:mm"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const inAt = moment(row.checked_in_at).tz(tz);

  const done = async () => {
    setError(null);
    let when = null;
    if (status !== "in_showroom") {
      const m = moment.tz(at, "YYYY-MM-DDTHH:mm", tz);
      if (!m.isValid()) return setError("Pick a check-out time.");
      if (m.isBefore(inAt, "minute")) return setError(`The check-out time is before the check-in (${inAt.format("MMM D, h:mm A")}).`);
      if (m.isAfter(moment().add(1, "minute"))) return setError("The check-out time is in the future.");
      when = m.toISOString();
    }
    setBusy(true);
    try {
      await onSave({ checkout: { status, at: when } });
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal show onHide={busy ? undefined : onHide} centered>
      <Form onSubmit={(e) => { e.preventDefault(); done(); }}>
        <Modal.Header closeButton={!busy}>
          <Modal.Title as="h5">Check out {row.customer || "this customer"}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <p className="small text-muted mb-2">Checked in {inAt.format("MMM D, h:mm A")}</p>
          {CHOICES.map((c) => (
            <Form.Check key={c.value} type="radio" id={`co_${c.value}`} name="checkout_status" label={c.label}
              checked={status === c.value} onChange={() => setStatus(c.value)} disabled={busy} />
          ))}
          {status !== "in_showroom" && (
            <Form.Group className="mt-3">
              <Form.Label className="small mb-1">Check-out time</Form.Label>
              <Form.Control type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} disabled={busy}
                min={inAt.format("YYYY-MM-DDTHH:mm")} max={moment().tz(tz).format("YYYY-MM-DDTHH:mm")} />
            </Form.Group>
          )}
          {error && <Alert variant="danger" className="mt-3 mb-0">{error}</Alert>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={onHide} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "Saving..." : "Done"}</Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}
