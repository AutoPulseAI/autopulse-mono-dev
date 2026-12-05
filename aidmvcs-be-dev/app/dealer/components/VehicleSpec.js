"use client";
import { useState } from "react";
import { Button, Spinner } from "react-bootstrap";
import { specRows } from "@lib/vehicleSpec";
import VehicleDetail from "../vehicle/components/VehicleDetail";

const SHOWN = ["series", "trim", "condition", "miles", "color", "stock", "vin", "price"];
const grid = { display: "grid", gridTemplateColumns: "auto 1fr", gap: "2px 10px", margin: "4px 0 0", fontSize: 12.5 };
const label = { color: "#5b6b82", fontWeight: 600, textTransform: "uppercase", fontSize: 11, alignSelf: "center" };
const value = { margin: 0, color: "#102a43", fontWeight: 600, overflowWrap: "anywhere" };
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem("dealertoken")}` });

export function DetailsButton({ dealerId, vin }) {
  const [car, setCar] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const open = async () => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/inventory/vehicle?dealer_id=${encodeURIComponent(dealerId)}&vin=${encodeURIComponent(vin)}`, { headers: auth() });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || "Could not open the car");
      setCar(out.vehicle);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <Button size="sm" variant="link" className="p-0" disabled={busy} onClick={open}>
        {busy ? <Spinner animation="border" size="sm" /> : "View details"}
      </Button>
      {error && <small className="text-danger">{error}</small>}
      {car && <VehicleDetail vehicle={car} onBack={() => setCar(null)} />}
    </>
  );
}

export default function VehicleSpec({ spec, note, actions, dealerId, inInventory }) {
  const rows = specRows(spec).filter((r) => SHOWN.includes(r.key));
  return (
    <div className="py-1">
      <div className="d-flex flex-wrap align-items-center gap-2">
        <b style={{ fontSize: 13.5 }}>{[spec?.year, spec?.make, spec?.model].filter(Boolean).join(" ") || spec?.vin || "Vehicle"}</b>
        {inInventory && dealerId && spec?.vin && <DetailsButton dealerId={dealerId} vin={spec.vin} />}
        {actions}
      </div>
      {note && <small className="text-muted d-block">{note}</small>}
      {rows.length > 0 && (
        <dl style={grid}>
          {rows.map((r) => [<dt key={`${r.key}-l`} style={label}>{r.label}</dt>, <dd key={`${r.key}-v`} style={value}>{r.value}</dd>])}
        </dl>
      )}
    </div>
  );
}
