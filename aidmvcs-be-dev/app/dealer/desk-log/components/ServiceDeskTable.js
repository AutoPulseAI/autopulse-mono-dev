"use client";
// The Service Desk Log's table (29 Nov 2026 mockup): the Desk Log table for service visits. In place of the sales
// columns (stock #, trade, stage, salesperson, sales manager, outcome) it shows what the service desk works with - the
// reason for the visit, the advisor, waiting / drop-off / loaner, RO # and mileage typed at check-in - and the repair
// order as the dealer's DMS has it (DealerVault SV file: RO status, promised, picked up), matched by RO # or VIN.
// The strip on each row: grey = no repair order in the DMS yet, blue = RO open, green = RO closed / picked up.
import { useState } from "react";
import Link from "next/link";
import moment from "moment-timezone";
import { rememberBack } from "../../components/backLink";
import CallButton from "../../components/CallButton";
import Customer360Panel from "../../components/Customer360Panel";
import { TYPE_LABEL, TYPE_STYLE, vehicleText } from "./deskLogUi";

const TRANSPORT = { waiter: "Waiting", drop_off: "Drop-off", loaner: "Loaner", shuttle: "Shuttle" };
const BACK = ["/dealer/desk-log?department=service", "Service Desk Log"];
const leadLink = (id) => `/dealer/leads?selectedLead=true&leadId=${id}`;
const personLink = (row) => (row.customer_id ? `/dealer/customers/${row.customer_id}` : leadLink(row.lead_id));
export const RO_STRIP = { none: "#adb5bd", open: "#1d6fe0", closed: "#2fb344" };
const roState = (ro) => (!ro ? "none" : ro.closed || ro.picked_up ? "closed" : "open");

export default function ServiceDeskTable({ rows, tz, dealerId, onOpen, onStatus, empty }) {
  const [panel360, setPanel360] = useState(null);
  const dash = <span className="text-muted">-</span>;
  return (
    <>
      <div className="dl_table_wrap">
        <table className="dl_table" style={{ width: "100%", minWidth: 1100, tableLayout: "fixed" }}>
          <thead>
            <tr>
              <th className="dl_strip" aria-hidden="true" style={{ width: 4 }} />
              <th style={{ width: 62 }}>Date / Time</th><th style={{ width: 130 }}>Customer</th><th style={{ width: 110 }}>Year / Make / Model</th>
              <th style={{ width: 130 }}>Reason for visit</th><th style={{ width: 78 }}>Lead Type</th><th style={{ width: 105 }}>Lead Source</th>
              <th style={{ width: 95 }}>Advisor</th><th style={{ width: 72 }}>Wait / drop</th><th style={{ width: 70 }}>Mileage in</th>
              <th style={{ width: 130 }}>Repair order (DMS)</th><th style={{ width: 120 }}>Notes (Latest)</th><th style={{ width: 118 }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!rows.length && <tr><td colSpan={13} className="p-4 text-center text-muted">{empty}</td></tr>}
            {rows.map((row) => {
              const at = moment(row.checked_in_at).tz(tz);
              const ro = row.dms_ro;
              const sv = row.service || {};
              const dnd = row.lead_status === "DND";
              const vehicle = vehicleText(row.vehicle) || ro?.vehicle || ""; // the RO's car when the visit has none
              return (
                <tr key={row.id}>
                  <td className="dl_strip" style={{ background: RO_STRIP[roState(ro)] }} aria-hidden="true" />
                  <td className="text-nowrap">{at.format("MM/DD")}<small className="d-block text-muted">{at.format("h:mm A")}</small></td>
                  <td className="dl_customer">
                    <div className="dl_cust_line">
                      <Link href={personLink(row)} onClick={() => rememberBack(personLink(row), ...BACK)} className="dl_cust_name"
                        title={[row.customer || "No name", row.phone].filter(Boolean).join(" · ")}>{row.customer || "No name"}</Link>
                      <button type="button" className="dl_360" title="360 View" aria-label="360 View"
                        onClick={() => setPanel360({ customerId: row.customer_id, leadId: row.lead_id, name: row.customer, dnd })}>
                        <i className="fa-regular fa-id-card" /></button>
                    </div>
                    {row.phone && <small className="text-muted">{row.phone}</small>}
                  </td>
                  <td><span className="dl_clamp2" title={vehicle || undefined}>{vehicle || dash}</span></td>
                  <td><span className="dl_clamp2" title={sv.reason || undefined}>{sv.reason || dash}</span></td>
                  <td><span className="dl_type" style={TYPE_STYLE[row.lead_type]}>{TYPE_LABEL[row.lead_type] || row.lead_type || "-"}</span></td>
                  <td><span className="dl_clamp2" title={row.source || undefined}>{row.source || dash}</span></td>
                  <td>{sv.advisor || ro?.advisor || dash}{!sv.advisor && ro?.advisor && <small className="d-block text-muted">from the DMS</small>}</td>
                  <td>{TRANSPORT[sv.transport] || dash}</td>
                  <td>{sv.mileage != null ? Number(sv.mileage).toLocaleString() : dash}</td>
                  <td>
                    {ro ? (
                      <>
                        <span className="fw-semibold">RO {ro.ro_number}</span>
                        <small className="d-block">{ro.status || (roState(ro) === "closed" ? "Closed" : "Open")}</small>
                        {ro.promised && <small className="d-block text-muted">Promised {ro.promised}</small>}
                        {ro.picked_up && <small className="d-block text-muted">Picked up {ro.picked_up}</small>}
                      </>
                    ) : (
                      <small className="text-muted">{sv.ro_number ? `RO ${sv.ro_number} - not in the DMS file yet` : "No RO in the DMS yet"}</small>
                    )}
                  </td>
                  <td className="dl_note">
                    {row.latest_note?.text ? (
                      <button type="button" className="dl_note_text" title={row.latest_note.text}
                        onClick={() => onOpen({ id: row.id, name: row.customer })}>{row.latest_note.text}</button>
                    ) : dash}
                  </td>
                  <td>
                    <div className="dl_actions">
                      {!dnd && row.phone ? <CallButton phone={row.phone} leadId={row.lead_id} dealerId={dealerId}
                        variant="link" size="sm" className="dl_act" iconOnly />
                        : <span className="dl_act off" title={dnd ? "Do not contact (DND)" : "No phone number"}><i className="fa-solid fa-phone"></i></span>}
                      <Link href={leadLink(row.lead_id)} className="dl_act" title="Text / email (opens the conversation)" aria-label="Message"
                        onClick={() => rememberBack(leadLink(row.lead_id), ...BACK)}><i className="fa-regular fa-comment-dots"></i></Link>
                      {onStatus ? (
                        <button type="button" className="dl_act" title="Book an appointment / change the lead's status" aria-label="Appointment"
                          onClick={() => onStatus({ leadId: row.lead_id, name: row.customer, status: row.lead_status })}>
                          <i className="fa-regular fa-calendar-plus"></i></button>
                      ) : null}
                      <button type="button" className="dl_act" title="Details, notes and history" aria-label="Details"
                        onClick={() => onOpen({ id: row.id, name: row.customer })}><i className="fa-solid fa-ellipsis-vertical"></i></button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="small text-muted mt-1 d-flex gap-3 flex-wrap">
        <span><span className="d-inline-block me-1" style={{ width: 10, height: 10, background: RO_STRIP.none }} />No repair order in the DMS yet</span>
        <span><span className="d-inline-block me-1" style={{ width: 10, height: 10, background: RO_STRIP.open }} />RO open</span>
        <span><span className="d-inline-block me-1" style={{ width: 10, height: 10, background: RO_STRIP.closed }} />RO closed / picked up</span>
        <span>The DMS file arrives once a day, so today&apos;s visits show their RO after the next import.</span>
      </div>
      <Customer360Panel show={!!panel360} onHide={() => setPanel360(null)} customerId={panel360?.customerId}
        leadId={panel360?.leadId} name={panel360?.name} dnd={panel360?.dnd} />
    </>
  );
}
