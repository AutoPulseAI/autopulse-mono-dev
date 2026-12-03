"use client";
import { useEffect, useState } from "react";
import { Alert, Button, Modal, Spinner } from "react-bootstrap";
import { deskLogDelete, deskLogDeletePreview } from "../deskLogApi";

export default function DeleteCheckInModal({ row, onHide, onDeleted }) {
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    deskLogDeletePreview(row.id)
      .then((d) => { if (live) setConfirm(d.confirm); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [row.id]);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await deskLogDelete(row.id);
      await onDeleted();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <Modal show onHide={busy ? undefined : onHide} centered>
      <Modal.Header closeButton={!busy}>
        <Modal.Title as="h5">{confirm?.title || `Delete ${row.customer || "this customer"}'s check-in?`}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {!confirm && !error && <Spinner size="sm" />}
        {confirm?.lines?.map((line) => <p key={line} className="mb-2">{line}</p>)}
        {error && <Alert variant="danger" className="mb-0">{error}</Alert>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="secondary" onClick={onHide} disabled={busy}>Cancel</Button>
        <Button variant="danger" onClick={go} disabled={busy || !confirm}>{busy ? "Deleting..." : "Confirm"}</Button>
      </Modal.Footer>
    </Modal>
  );
}
