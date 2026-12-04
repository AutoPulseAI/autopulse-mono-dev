"use client";
import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Form, ListGroup, Modal, Spinner } from "react-bootstrap";
import CallButton from "../../../components/CallButton";
import { aiFetch } from "../../../ai/components/aiShared";
import { formatTimestamp } from "../../../../utils/dateUtils";

const carName = (c) => [c.year, c.make, c.model, c.trim].filter(Boolean).join(" ") || c.vin || "Vehicle";

const looksLikeVin = (t) => /^[A-HJ-NPR-Z0-9]{11,17}$/i.test(t) && /[A-Z]/i.test(t) && /\d/.test(t);
const BLANK_CAR = { year: "", make: "", model: "", stock: "", vin: "" };

function InventoryPicker({ dealerId, onPick, onTypeIn }) {
  const [q, setQ] = useState("");
  const [cars, setCars] = useState([]);
  const [looking, setLooking] = useState(false);
  const [searched, setSearched] = useState("");
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || !dealerId) { setCars([]); setSearched(""); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      setLooking(true);
      try {
        const data = await aiFetch(`/api/inventory/lookup?dealer_id=${encodeURIComponent(dealerId)}&q=${encodeURIComponent(term)}`);
        if (live) { setCars(data.cars || []); setSearched(term); }
      } catch { if (live) { setCars([]); setSearched(term); } }
      finally { if (live) setLooking(false); }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [q, dealerId]);
  const pick = (c) => {
    onPick({ year: c.year ? String(c.year) : "", make: c.make || "", model: c.model || "", trim: c.trim || "",
      vin: c.vin || "", stock: c.stock_number || "" });
    setQ(""); setCars([]); setSearched("");
  };
  const term = q.trim();
  return (
    <div className="position-relative">
      <Form.Control size="sm" placeholder="Search inventory: stock #, VIN, year, make or model" value={q}
        autoComplete="off" onChange={(e) => setQ(e.target.value)} />
      {looking && <Spinner animation="border" size="sm" className="mt-1" />}
      {cars.length > 0 && (
        <ListGroup className="position-absolute w-100 shadow-sm" style={{ zIndex: 5, maxHeight: 260, overflowY: "auto" }}>
          {cars.map((c) => (
            <ListGroup.Item key={c.vin || c.stock_number} action onClick={() => pick(c)} className="py-1 small">
              <strong>{c.stock_number || "No stock #"}</strong> {carName(c)}
              {!c.in_stock && <Badge bg="secondary" className="ms-1">Not in stock</Badge>}
              <small className="d-block text-muted">{[c.condition, c.color, c.mileage ? `${c.mileage.toLocaleString()} mi` : null,
                c.price ? `$${c.price.toLocaleString()}` : null, c.vin].filter(Boolean).join(" - ")}</small>
            </ListGroup.Item>
          ))}
        </ListGroup>
      )}
      {!looking && term && searched === term && !cars.length && (
        <small className="d-block text-muted mt-1">No car in stock with stock #, VIN or name &quot;{term}&quot;.{" "}
          <Button size="sm" variant="link" className="p-0 align-baseline small" onClick={() => {
            onTypeIn(looksLikeVin(term) ? { ...BLANK_CAR, vin: term.toUpperCase() } : { ...BLANK_CAR, stock: term });
            setQ(""); setSearched("");
          }}>Type one in</Button></small>
      )}
    </div>
  );
}

function VehicleAdder({ lead, busy, act }) {
  const [manual, setManual] = useState(null);
  const canAdd = manual && ((manual.make.trim() && manual.model.trim()) || manual.vin.trim());
  return (
    <>
      <div className="d-flex flex-wrap align-items-center gap-2">
        <div style={{ minWidth: 260, flex: 1 }}><InventoryPicker dealerId={lead.dealer_id} onTypeIn={setManual}
          onPick={(vehicle) => act({ action: "vehicle_add", vehicle })} /></div>
        <Button size="sm" variant="link" className="p-0" onClick={() => setManual({ ...BLANK_CAR })}>Type one in</Button>
      </div>
      {manual && (
        <div className="d-flex flex-wrap gap-1 mt-1">
          {["year", "make", "model", "stock", "vin"].map((k) => (
            <Form.Control key={k} size="sm" style={{ maxWidth: k === "year" ? 80 : 160 }}
              placeholder={{ year: "Year", make: "Make", model: "Model", stock: "Stock # (optional)", vin: "VIN (optional)" }[k]}
              value={manual[k]} onChange={(e) => setManual({ ...manual, [k]: e.target.value })} />
          ))}
          <Button size="sm" variant="custom" disabled={busy || !canAdd} title={canAdd ? "" : "Give the make and model, or a VIN"}
            onClick={async () => { if (await act({ action: "vehicle_add", vehicle: manual })) setManual(null); }}>Add</Button>
          <Button size="sm" variant="link" onClick={() => setManual(null)}>Cancel</Button>
        </div>
      )}
    </>
  );
}

export default function OpportunityActions({ lead, onChanged, part = null }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reminder, setReminder] = useState(null);
  const [task, setTask] = useState(null);
  const url = `/api/leads/${lead._id}/opportunity`;

  const load = useCallback(() => aiFetch(url).then(setData).catch((e) => setError(e.message)), [url]);
  useEffect(() => { load(); }, [load]);

  const act = async (body) => {
    setBusy(true); setError(null);
    try { setData(await aiFetch(url, { method: "POST", body: JSON.stringify(body) })); onChanged?.(); return true; }
    catch (e) { setError(e.message); return false; } finally { setBusy(false); }
  };
  const logTask = async () => {
    if (!task?.trim()) return;
    setBusy(true); setError(null);
    try {
      await aiFetch("/api/conversations/notes", { method: "POST", body: JSON.stringify({ lead_id: lead._id,
        dealer_id: lead.dealer_id, internal_use: true, content: `Task done: ${task.trim()}` }) });
      setTask(null); onChanged?.();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (!data) return <div className="small text-muted mb-2">{error || <Spinner size="sm" />}</div>;
  const open = data.reminders.filter((r) => !r.done_at);

  if (part === "vehicles") {
    return (
      <div className="small">
        {error && <Alert variant="danger" className="py-1 px-2 mb-2">{error}</Alert>}
      {data.vehicles_of_interest.length === 0 && <div className="text-muted mb-1">None added (the lead&apos;s own vehicle is shown above).</div>}
      <ul className="list-unstyled mb-1">
        {data.vehicles_of_interest.map((v) => (
          <li key={v.id} className="d-flex flex-wrap align-items-center gap-2">
            <span>{carName(v)}</span>
            <span className="text-muted">{v.stock ? `#${v.stock}` : ""}{v.vin ? ` ${v.vin}` : ""}</span>
            <Button size="sm" variant="link" className="p-0 text-danger" disabled={busy}
              onClick={() => window.confirm(`Remove ${carName(v)}?`) && act({ action: "vehicle_remove", vehicle_id: v.id })}>Remove</Button>
          </li>
        ))}
      </ul>
      <VehicleAdder lead={lead} busy={busy} act={act} />

      </div>
    );
  }
  if (part === "market") {
    return (
      <Form.Check type="switch" className="mb-0" id={`in-market-p-${lead._id}`} disabled={busy}
        label={data.in_market ? "Active" : "Not in market"} checked={data.in_market}
        title="A flag for your team; the AI's follow-ups don't change"
        onChange={(e) => act({ action: "in_market", value: e.target.checked })} />
    );
  }
  if (part === "log") {
    return (
      <div className="d-flex flex-wrap align-items-center gap-2 small">
        {error && <Alert variant="danger" className="py-1 px-2 mb-0 w-100">{error}</Alert>}
        <span className="text-muted">Log</span>
        <CallButton logOnly phone={lead.phone} leadId={lead._id} dealerId={lead.dealer_id} label="Phone call" onLogged={onChanged} />
        <Button size="sm" variant="outline-custom" onClick={() => setTask("")}><i className="fa-solid fa-ellipsis me-1" />Other task</Button>
        <Modal show={task !== null} onHide={() => setTask(null)} centered>
          <Modal.Header closeButton><Modal.Title as="h6">Log a task</Modal.Title></Modal.Header>
          <Modal.Body>
            <Form.Control as="textarea" rows={2} size="sm" maxLength={500} placeholder="What was done, e.g. Sent the trade photos to the manager"
              value={task || ""} onChange={(e) => setTask(e.target.value)} />
            <small className="text-muted d-block mt-2">Saved as a note on the lead and on the customer&apos;s timeline.</small>
          </Modal.Body>
          <Modal.Footer>
            <Button size="sm" variant="outline-custom" onClick={() => setTask(null)}>Cancel</Button>
            <Button size="sm" variant="custom" disabled={busy || !task?.trim()} onClick={logTask}>Save</Button>
          </Modal.Footer>
        </Modal>
      </div>
    );
  }

  return (
    <div className="border rounded p-2 mb-3 small">
      {error && <Alert variant="danger" className="py-1 px-2 mb-2">{error}</Alert>}
      <div className="d-flex flex-wrap align-items-center gap-3 mb-2">
        <span className="d-flex align-items-center gap-1"><span className="text-muted me-1">Schedule</span>
          <Button size="sm" variant="outline-custom" onClick={() => setReminder({ due_at: "", note: "", assigned_to: "" })}>
            <i className="fa-regular fa-bell me-1" />Reminder</Button>
          <Button size="sm" variant="outline-custom" href="/dealer/booking"><i className="fa-regular fa-calendar me-1" />Appointment</Button>
        </span>
        <span className="d-flex align-items-center gap-1"><span className="text-muted me-1">Log</span>
          <CallButton logOnly phone={lead.phone} leadId={lead._id} dealerId={lead.dealer_id} label="Phone call" onLogged={onChanged} />
          <Button size="sm" variant="outline-custom" onClick={() => setTask("")}><i className="fa-solid fa-ellipsis me-1" />Other task</Button>
        </span>
        <Form.Check type="switch" className="ms-auto mb-0" id={`in-market-${lead._id}`} disabled={busy}
          label={data.in_market ? "Active" : "Not in market"} checked={data.in_market}
          title="A flag for your team; the AI's follow-ups don't change"
          onChange={(e) => act({ action: "in_market", value: e.target.checked })} />
      </div>

      {open.length > 0 && (
        <ul className="list-unstyled mb-2">
          {open.map((r) => (
            <li key={r.id} className="d-flex flex-wrap align-items-center gap-2 mb-1">
              <i className="fa-regular fa-bell text-warning" />
              <span>{r.note}</span>
              <span className="text-muted">due {formatTimestamp(r.due_at)}{r.assigned_name ? ` · ${r.assigned_name}` : ""}</span>
              <Button size="sm" variant="link" className="p-0" disabled={busy} onClick={() => act({ action: "reminder_done", reminder_id: r.id })}>Done</Button>
            </li>
          ))}
        </ul>
      )}

      <div className="fw-semibold mb-1"><i className="fa-solid fa-car me-1" />Vehicles of interest
        <Badge bg="light" text="dark" className="ms-1">{data.vehicles_of_interest.length}</Badge></div>
      {data.vehicles_of_interest.length === 0 && <div className="text-muted mb-1">None added (the lead&apos;s own vehicle is shown above).</div>}
      <ul className="list-unstyled mb-1">
        {data.vehicles_of_interest.map((v) => (
          <li key={v.id} className="d-flex flex-wrap align-items-center gap-2">
            <span>{carName(v)}</span>
            <span className="text-muted">{v.stock ? `#${v.stock}` : ""}{v.vin ? ` ${v.vin}` : ""}</span>
            <Button size="sm" variant="link" className="p-0 text-danger" disabled={busy}
              onClick={() => window.confirm(`Remove ${carName(v)}?`) && act({ action: "vehicle_remove", vehicle_id: v.id })}>Remove</Button>
          </li>
        ))}
      </ul>
      <VehicleAdder lead={lead} busy={busy} act={act} />

      <Modal show={!!reminder} onHide={() => setReminder(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Reminder</Modal.Title></Modal.Header>
        <Modal.Body>
          <Form.Label className="small mb-0">When</Form.Label>
          <Form.Control size="sm" type="datetime-local" className="mb-2" value={reminder?.due_at || ""}
            onChange={(e) => setReminder({ ...reminder, due_at: e.target.value })} />
          <Form.Label className="small mb-0">What for</Form.Label>
          <Form.Control size="sm" className="mb-2" maxLength={300} placeholder="e.g. Call back about the trade value" value={reminder?.note || ""}
            onChange={(e) => setReminder({ ...reminder, note: e.target.value })} />
          <Form.Label className="small mb-0">For</Form.Label>
          <Form.Select size="sm" value={reminder?.assigned_to || ""} onChange={(e) => setReminder({ ...reminder, assigned_to: e.target.value })}>
            <option value="">Anyone</option>
            {data.staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Form.Select>
          <small className="text-muted d-block mt-2">Shows in Open tasks on the customer&apos;s profile until marked done. The customer gets nothing.</small>
        </Modal.Body>
        <Modal.Footer>
          <Button size="sm" variant="outline-custom" onClick={() => setReminder(null)}>Cancel</Button>
          <Button size="sm" variant="custom" disabled={busy || !reminder?.due_at || !reminder?.note?.trim()}
            onClick={async () => { if (await act({ action: "reminder", ...reminder, due_at: new Date(reminder.due_at).toISOString() })) setReminder(null); }}>Save</Button>
        </Modal.Footer>
      </Modal>

      <Modal show={task !== null} onHide={() => setTask(null)} centered>
        <Modal.Header closeButton><Modal.Title as="h6">Log a task</Modal.Title></Modal.Header>
        <Modal.Body>
          <Form.Control as="textarea" rows={2} size="sm" maxLength={500} placeholder="What was done, e.g. Sent the trade photos to the manager"
            value={task || ""} onChange={(e) => setTask(e.target.value)} />
          <small className="text-muted d-block mt-2">Saved as a note on the lead and on the customer&apos;s timeline.</small>
        </Modal.Body>
        <Modal.Footer>
          <Button size="sm" variant="outline-custom" onClick={() => setTask(null)}>Cancel</Button>
          <Button size="sm" variant="custom" disabled={busy || !task?.trim()} onClick={logTask}>Save</Button>
        </Modal.Footer>
      </Modal>
    </div>
  );
}
