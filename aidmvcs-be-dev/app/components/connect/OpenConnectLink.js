"use client";
import { useState } from "react";
import { Alert, Button, Modal, Spinner } from "react-bootstrap";

export default function OpenConnectLink({ tokenKey }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const close = () => { if (!busy) { setShow(false); setError(""); } };

  const open = async () => {
    setBusy(true);
    setError("");
    const tab = window.open("about:blank", "_blank");
    try {
      const token = localStorage.getItem(tokenKey);
      const res = await fetch("/api/connect/open", { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) throw new Error(data.message || "Could not open AutoPulse Connect.");
      if (tab) {
        tab.opener = null;
        tab.location.replace(data.url);
      } else {
        window.location.assign(data.url);
      }
      setShow(false);
    } catch (err) {
      if (tab) tab.close();
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <a href="#" className="nav-link" onClick={(e) => { e.preventDefault(); setShow(true); }}>
        <i className="fa-regular fa-message-bot"></i>Autopulse Chat
      </a>
      <Modal show={show} onHide={close} centered>
        <Modal.Header closeButton={!busy}>
          <Modal.Title as="h5">Open AutoPulse Connect</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <p className="mb-0">You are leaving AutoPulse CRM and opening AutoPulse Connect in a new tab.</p>
          {error && <Alert variant="danger" className="small mt-3 mb-0">{error}</Alert>}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={close} disabled={busy}>Cancel</Button>
          <Button variant="primary" onClick={open} disabled={busy}>
            {busy ? <Spinner animation="border" size="sm" /> : "Open Connect"}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}
