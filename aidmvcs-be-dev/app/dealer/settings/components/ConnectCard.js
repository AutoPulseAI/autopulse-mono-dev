"use client";
import { useState } from "react";
import { Alert, Form, Spinner } from "react-bootstrap";
import { aiFetch } from "../../ai/components/aiShared";

export default function ConnectCard({ enabled, changed, onSaved }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const toggle = async (next) => {
    setSaving(true);
    setError("");
    try {
      const data = await aiFetch("/api/dealer-ai/settings", { method: "PUT", body: JSON.stringify({ connect_enabled: next }) });
      onSaved(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="w_card">
      <div className="d-flex align-items-center">
        <div className="me-auto">
          <h3 className="w_card_title mb-0">AutoPulse Connect</h3>
          <p className="text-secondary-light mb-0"><small>Shows the Autopulse Chat button in this dealership&apos;s side menu. Only AutoPulse super admins see this switch.</small></p>
        </div>
        {saving && <Spinner animation="border" size="sm" className="me-2" />}
        <Form.Check type="switch" id="connect-enabled" aria-label="AutoPulse Connect" checked={enabled === true}
          disabled={saving} onChange={(e) => toggle(e.target.checked)} />
      </div>
      {changed?.at && (
        <div className="small text-muted mt-2">Turned {changed.on ? "on" : "off"} by {changed.by_name} on {new Date(changed.at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}</div>
      )}
      {error && <Alert variant="danger" className="small mt-2 mb-0">{error}</Alert>}
    </div>
  );
}
