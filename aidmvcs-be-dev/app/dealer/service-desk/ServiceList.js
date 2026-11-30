"use client";
// The Service Appointments page's two extra views (29 Nov 2026 Service workspace mockup; app/dealer/booking with
// ?department=service): "DMS Appointments" - the service appointments the dealer's DMS sends (DealerVault SV_APPT) -
// and "Due & Recalls" - reminders sent, recalls, cars with no service visit in 12 months, and (once Vehicle Databases
// is connected) cars due for service. Same filter row and CRM date picker as the Appointments list.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Alert, Button, Col, Form, Row, Spinner, Table } from "react-bootstrap";
import moment from "moment-timezone";
import { useUser } from "../context/UserContext";
import DateRangePickerComponent from "../components/DateRangePicker";
import { serviceGet } from "./serviceAccess";
import "./serviceDesk.css";

const DUE = [["reminders", "Reminders sent"], ["recalls", "Recalls"], ["at_risk", "No service visit in 12 months"],
  ["due", "Due for service"]];
const NO_DATES = new Set(["due", "at_risk"]); // current state: the dates don't apply
const thisWeek = (tz) => ({ startDate: moment.tz(tz).startOf("week").utc().toDate(), endDate: moment.tz(tz).endOf("week").utc().toDate() });
const day = (d, tz) => moment.utc(new Date(d).toISOString()).tz(tz).format("YYYY-MM-DD");
const NAME = (r) => (r.lead_id ? <Link href={`/dealer/leads?selectedLead=true&leadId=${r.lead_id}`}>{r.customer || "No name"}</Link>
  : r.customer_id ? <Link href={`/dealer/customers/${r.customer_id}`}>{r.customer || "Customer"}</Link> : (r.customer || ""));

export default function ServiceList({ kind }) {
  const { dealerParent } = useUser();
  const dealerId = dealerParent?.id || dealerParent?._id || null;
  const tz = dealerParent?.dealer_account_information?.time_zone || "America/New_York";
  const [range, setRange] = useState(() => thisWeek(tz));
  const [list, setList] = useState(kind === "dms" ? "appointments" : "reminders");
  const [q, setQ] = useState("");
  const [advisor, setAdvisor] = useState("");
  const [flag, setFlag] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { setList(kind === "dms" ? "appointments" : "reminders"); setQ(""); setAdvisor(""); setFlag(""); }, [kind]);

  useEffect(() => {
    if (!dealerId) return;
    if (list === "due") { setData({ state: "needs_data" }); return; }
    let live = true;
    setData(null);
    const dates = range.startDate && range.endDate ? { start_date: day(range.startDate, tz), end_date: day(range.endDate, tz) } : {};
    serviceGet({ dealer_id: dealerId, list, ...dates })
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [dealerId, list, range, tz]);

  const all = useMemo(() => (data?.rows || []).filter((r) => list !== "appointments" || r.from === "DMS"), [data, list]);
  const advisors = useMemo(() => [...new Set(all.map((r) => r.advisor).filter(Boolean))].sort(), [all]);
  const needle = q.trim().toLowerCase();
  const rows = all.filter((r) => (!needle || [r.customer, r.vehicle, r.vin, r.concern, r.ro_number, r.summary, r.phone, r.email]
    .some((v) => String(v || "").toLowerCase().includes(needle)))
    && (!advisor || r.advisor === advisor)
    && (!flag || (flag === "ro" ? r.ro_number : flag === "no_ro" ? !r.ro_number : r.status === flag)));
  const filtered = q || advisor || flag;
  const clear = () => { setQ(""); setAdvisor(""); setFlag(""); setRange(thisWeek(tz)); };

  return (
    <div className="w_card">
      <Row className="search_filters gx-1 gy-1 mb-3">
        <Col lg={3} md={6} sm={12}>
          <Form.Control size="sm" placeholder="Search name, car, VIN, RO #..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
        </Col>
        {kind === "due" && (
          <Col lg={3} md={6} sm={12}>
            <Form.Select size="sm" value={list} onChange={(e) => setList(e.target.value)} aria-label="Show">
              {DUE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Form.Select>
          </Col>
        )}
        {kind === "dms" && (<>
          <Col lg={2} md={6} sm={12}>
            <Form.Select size="sm" value={advisor} onChange={(e) => setAdvisor(e.target.value)} aria-label="Advisor">
              <option value="">All Advisors</option>{advisors.map((a) => <option key={a}>{a}</option>)}
            </Form.Select>
          </Col>
          <Col lg={2} md={6} sm={12}>
            <Form.Select size="sm" value={flag} onChange={(e) => setFlag(e.target.value)} aria-label="Status">
              <option value="">All Statuses</option><option value="Waiting">Waiting</option><option value="Loaner">Loaner</option>
              <option value="ro">Has a repair order</option><option value="no_ro">No repair order yet</option>
            </Form.Select>
          </Col>
        </>)}
        {!NO_DATES.has(list) && (
          <Col lg={3} md={6} sm={12}>
            <DateRangePickerComponent dateRange={range} timezone={tz}
              onDateRangeChange={({ startDate, endDate }) => setRange({ startDate, endDate })} />
          </Col>
        )}
        <Col xs="auto" className="d-flex align-items-center">
          <Button size="sm" variant="link" className="p-0 fw-semibold" disabled={!filtered} onClick={clear}>Clear Filters</Button>
        </Col>
      </Row>

      {error && <Alert variant="danger">{error}</Alert>}
      {!data && !error && <div className="text-center py-4"><Spinner animation="border" size="sm" /></div>}
      {list === "due" && data && (
        <div className="sd_empty"><strong className="d-block text-body mb-1">Not available yet</strong>
          A car&apos;s next service date needs the maker&apos;s service schedule (Vehicle Databases) plus its last repair order
          and mileage from the DMS. Once Vehicle Databases is connected, this lists every car due in the next 30 / 60 days.</div>
      )}
      {list !== "due" && data && (
        <>
          <div className="small text-muted mb-2">{NO_DATES.has(list) ? "As of now (the dates don't apply). " : ""}
            {rows.length} {rows.length === 1 ? "row" : "rows"}{list === "appointments" ? " · from the DMS file (once a day)" : ""}</div>
          {data.state && data.state !== "live" ? <div className="sd_empty">{data.reason || "Not available yet."}</div>
            : !rows.length ? <div className="sd_empty">Nothing here for these filters.</div> : (
              <div className="sd_list_wrap">
                <Table size="sm" hover className="sd_table mb-0" responsive>
                  {list === "appointments" ? (<>
                    <thead><tr><th>Date</th><th>Time</th><th>Customer</th><th>Vehicle</th><th>Concern</th><th>Advisor</th><th>Status</th><th>RO #</th></tr></thead>
                    <tbody>{rows.map((r) => (
                      <tr key={r.id}><td className="text-nowrap">{moment.tz(r.day, "YYYY-MM-DD", tz).format("ddd MMM D")}</td>
                        <td className="text-nowrap">{r.time}</td><td>{NAME(r)}</td><td>{r.vehicle}</td><td>{r.concern}</td>
                        <td>{r.advisor}</td><td>{r.status}</td><td>{r.ro_number}</td></tr>
                    ))}</tbody>
                  </>) : list === "at_risk" ? (<>
                    <thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Vehicle</th><th>VIN</th><th>Last visit</th><th>Last visit was</th></tr></thead>
                    <tbody>{rows.map((r) => (
                      <tr key={r.id}><td>{r.customer}</td><td className="text-nowrap">{r.phone}</td><td>{r.email}</td><td>{r.vehicle}</td>
                        <td className="small">{r.vin}</td><td className="text-nowrap">{r.last_visit}</td><td>{r.last_visit_kind}</td></tr>
                    ))}</tbody>
                  </>) : (<>
                    <thead><tr><th>Raised</th><th>Type</th><th>Customer</th><th>Vehicle</th><th>VIN</th><th>{list === "recalls" ? "What" : "Status"}</th></tr></thead>
                    <tbody>{rows.map((r) => (
                      <tr key={r.id}><td className="text-nowrap">{r.at ? moment(r.at).tz(tz).format("MMM D, h:mm A") : r.created_at}</td>
                        <td>{r.type}</td><td>{NAME(r)}</td><td>{r.vehicle}</td><td className="small">{r.vin}</td>
                        <td className="small">{list === "recalls" ? r.summary || r.status : r.status}</td></tr>
                    ))}</tbody>
                  </>)}
                </Table>
              </div>
            )}
        </>
      )}
    </div>
  );
}
