"use client";
import { useEffect, useState } from "react";
import { Button, Modal } from "react-bootstrap";
import { useUser } from "../context/UserContext";

const KEY = "away_prompt_seen";

export default function AwayBackPrompt() {
  const { user } = useUser() || {};
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!user?.away?.due_back || !user?.parent_id || user?.impersonated) return;
    try {
      if (sessionStorage.getItem(KEY) === String(user.id)) return;
      sessionStorage.setItem(KEY, String(user.id));
    } catch {}
    setShow(true);
  }, [user?.away?.due_back, user?.id, user?.parent_id]);

  const back = async () => {
    setSaving(true); setError(null);
    try {
      const res = await fetch("/api/team/back", { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("dealertoken")}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not save");
      setShow(false);
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };

  if (!user?.away) return null;
  return (
    <Modal show={show} onHide={() => setShow(false)} centered>
      <Modal.Header closeButton><Modal.Title as="h5">Are you back?</Modal.Title></Modal.Header>
      <Modal.Body>
        <p className="mb-1">You are marked <b>{user.away.label || "Away"}</b>.</p>
        <p className="text-muted small mb-0">Yes sets you Active. Sending a message or doing any work also sets you Active.</p>
        {error && <div className="text-danger small mt-2">{error}</div>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={() => setShow(false)} disabled={saving}>Not yet</Button>
        <Button variant="custom" onClick={back} disabled={saving}>Yes, I'm back</Button>
      </Modal.Footer>
    </Modal>
  );
}
