"use client";
import { useEffect, useState } from "react";
import { Button, Modal, Spinner } from "react-bootstrap";
import { AwayFields, TimeOffList, awayOut } from "../staff/components/EmployeePanel";
import { teamFetch } from "../staff/team";
import "../staff/employees.css";

export default function MyTimeOffModal({ show, onHide }) {
  const [data, setData] = useState(null);
  const [value, setValue] = useState({ kind: "vacation", from_day: "", to_day: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  useEffect(() => {
    if (!show) return;
    setError(null); setDone(null); setData(null);
    teamFetch("/api/team/time-off").then((d) => { setData(d); setValue({ kind: "vacation", from_day: d.today, to_day: "" }); })
      .catch((e) => setError(e.message));
  }, [show]);

  const run = async (fn, message) => {
    setBusy(true); setError(null); setDone(null);
    try { const d = await fn(); setData(d); setDone(message); setValue({ kind: "vacation", from_day: d.today, to_day: "" }); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const add = () => {
    if (!value.from_day) return setError("Pick the first day off");
    return run(() => teamFetch("/api/team/time-off", { method: "POST", body: JSON.stringify(awayOut(value)) }),
      "Saved. Your manager and BDC agent were told.");
  };
  const cancel = (e) => run(() => teamFetch("/api/team/time-off", { method: "DELETE", body: JSON.stringify({ entry_id: e._id }) }),
    e.now ? "Your time off was ended. You are Active." : "Cancelled.");

  return (
    <Modal show={show} onHide={onHide} centered>
      <Modal.Header closeButton><Modal.Title as="h6"><i className="fa-regular fa-calendar-xmark me-2" />My time off</Modal.Title></Modal.Header>
      <Modal.Body>
        {!data && !error && <Spinner size="sm" animation="border" />}
        {data && (
          <>
            {data.entries.length > 0 && (
              <>
                <TimeOffList entries={data.entries} busy={busy} onCancel={cancel} />
                <div className="emp_lbl mt-3">Plan more time off</div>
              </>
            )}
            <AwayFields value={value} onChange={setValue} disabled={busy} today={data.today} allowActive={false} />
            <div className="small text-muted mt-2">Your manager and BDC agent are told. Your customers and tasks go to BDC while you are off.</div>
          </>
        )}
        {done && <div className="alert alert-success small py-2 mt-2 mb-0">{done}</div>}
        {error && <div className="alert alert-danger small py-2 mt-2 mb-0">{error}</div>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onHide}>Close</Button>
        <Button variant="custom" disabled={busy || !data} onClick={add}>{busy && <Spinner size="sm" animation="border" className="me-1" />}Plan time off</Button>
      </Modal.Footer>
    </Modal>
  );
}
