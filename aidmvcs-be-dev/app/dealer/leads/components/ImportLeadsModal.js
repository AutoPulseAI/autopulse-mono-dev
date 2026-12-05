"use client";
import { useState, useRef, useEffect } from "react";
import { Modal, Button, Form, Alert, ProgressBar, Spinner } from "react-bootstrap";
import { useUser } from "../../context/UserContext";

const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

export default function ImportLeadsModal({ show, onHide, onSuccess }) {
  const [file, setFile] = useState(null);
  const [assign, setAssign] = useState("");
  const [suppressAi, setSuppressAi] = useState(false);
  const [staff, setStaff] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [run, setRun] = useState(null);
  const [done, setDone] = useState(0);
  const [tick, setTick] = useState(0);
  const fileInputRef = useRef(null);
  const { user, dealerParent } = useUser();
  const dealerId = (dealerParent || user)?.id;

  useEffect(() => {
    if (!dealerId) return;
    fetch(`/api/staff/list?dealer_id=${dealerId}`, { headers: auth() })
      .then((r) => (r.ok ? r.json() : null)).then((d) => setStaff((d?.staff || []).slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))))
      .catch(() => setStaff([]));
  }, [dealerId]);

  useEffect(() => {
    if (!run || done >= run.total) return;
    const t = setTimeout(async () => {
      const r = await fetch(`/api/leads/import?dealer_id=${dealerId}&import_id=${run.import_id}`, { headers: auth() }).catch(() => null);
      const d = r?.ok ? await r.json().catch(() => null) : null;
      if (d) setDone(d.done);
      setTick((n) => n + 1);
    }, 2000);
    return () => clearTimeout(t);
  }, [run, done, tick, dealerId]);

  const pickFile = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (f.type === "text/csv" || f.name.toLowerCase().endsWith(".csv")) { setFile(f); setError(""); }
    else { setError("Please pick a CSV file."); setFile(null); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!file || !dealerId) return;
    setBusy(true);
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("dealer_id", dealerId);
      formData.append("assign", assign);
      if (suppressAi) formData.append("suppress_ai", "1");
      const res = await fetch("/api/leads/import", { method: "POST", headers: auth(), body: formData });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The import could not start");
      setDone(0);
      setRun({ ...data, file: file.name });
    } catch (err) {
      setError(err.message || "The import could not start");
    } finally {
      setBusy(false);
    }
  };

  const another = () => {
    setRun(null);
    setFile(null);
    setDone(0);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const pct = run ? Math.min(100, Math.round((done / Math.max(1, run.total)) * 100)) : 0;

  return (
    <Modal show={show} onHide={onHide} centered size="lg">
      <Modal.Header closeButton>
        <Modal.Title>Import Leads from CSV</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger">{error}</Alert>}
        {run ? (
          <div>
            <p className="mb-2"><b>{run.file}</b>: {run.total} leads{run.shares?.length ? ` → ${run.shares.map((s) => `${s.name} (${s.count})`).join(", ")}` : " (no one assigned)"}</p>
            {run.no_contact > 0 && <p className="small text-muted mb-2">{run.no_contact} have no phone or email: they are added, but nobody can contact them.</p>}
            {run.ai_hold_until && <p className="small text-muted mb-2">AI suppressed for today: it starts {new Date(run.ai_hold_until).toLocaleString()}.</p>}
            <ProgressBar now={pct} label={`${done} of ${run.total}`} className="mb-2" />
            <p className="small text-muted">{done >= run.total ? "All leads are in." : "Adding the leads in the background. You can close this window."}</p>
            <div className="d-flex justify-content-end gap-2">
              <Button variant="secondary" onClick={another}>Import another file</Button>
              <Button variant="custom" onClick={onSuccess}>Go to Lead List</Button>
            </div>
          </div>
        ) : (
          <Form onSubmit={submit}>
            <Form.Group className="mb-3">
              <Form.Label>CSV file</Form.Label>
              <Form.Control type="file" accept=".csv" onChange={pickFile} ref={fileInputRef} disabled={busy} required />
              <Form.Text className="text-muted">
                Columns it reads: name (or first / last name), phone, email, vehicle (or year, make, model), vin, source, date in, salesperson, comments.{" "}
                <a href="/csv/lead.csv" download target="_blank" rel="noopener noreferrer">Download sample CSV</a>
              </Form.Text>
            </Form.Group>
            <Form.Group className="mb-3">
              <Form.Label>Assign to</Form.Label>
              <Form.Select value={assign} onChange={(e) => setAssign(e.target.value)} disabled={busy}>
                <option value="">Nobody (leave unassigned)</option>
                <option value="rr_bdc">Round robin between all BDC agents (Sales Managers when there are none)</option>
                {staff.map((s) => <option key={s._id} value={s._id}>{s.name}{s.role?.name ? ` - ${s.role.name}` : ""}</option>)}
              </Form.Select>
              <Form.Text className="text-muted">The person becomes the owner and the BDC Agent of every lead in the file.</Form.Text>
            </Form.Group>
            <Form.Check type="switch" id="import-suppress-ai" className="mb-3" checked={suppressAi} onChange={(e) => setSuppressAi(e.target.checked)}
              label="Suppress AI for today (the AI starts at tomorrow's opening time; it still answers if a customer writes in)" />
            <div className="d-flex justify-content-end gap-2">
              <Button variant="secondary" onClick={onHide} disabled={busy}>Cancel</Button>
              <Button variant="custom" type="submit" disabled={!file || busy}>
                {busy ? <><Spinner size="sm" className="me-1" />Reading the file...</> : "Import Leads"}
              </Button>
            </div>
          </Form>
        )}
      </Modal.Body>
    </Modal>
  );
}
