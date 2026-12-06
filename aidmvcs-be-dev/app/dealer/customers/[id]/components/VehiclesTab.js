"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Card, Col, Row, Button } from "react-bootstrap";
import { interestedVehicles } from "../../../../lib/interestedVehicles";

function vehicleTitle(vehicle) {
  const parts = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean);
  return parts.length ? parts.join(" ") : vehicle.vin_missing ? "Vehicle" : vehicle.vin;
}

export default function VehiclesTab({ vehicles, leads = [], customerId, dealerId, onChanged }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  // SOW G-085: staff mark whether the customer still owns it; kept over older DMS records.
  const markOwnership = async (vin, owns) => {
    setBusy(vin); setError(null);
    try {
      const res = await fetch(`/api/customers/${customerId}/ownership`, { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("dealertoken")}` },
        body: JSON.stringify({ dealer_id: dealerId, vin, owns }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save");
      onChanged?.();
    } catch (e) { setError(e.message); } finally { setBusy(null); }
  };
  const router = useRouter();
  const interested = interestedVehicles(leads);

  return (
    <div className="w_card">
      {interested.length > 0 && (
        <>
          <h3 className="w_card_title mb-3">Interested in</h3>
          <Row className="gy-3 mb-4">
            {interested.map((vehicle) => (
              <Col md={6} lg={4} key={vehicle.vin || `${vehicle.lead_id}-${vehicleTitle(vehicle)}`}>
                <Card className="h-100">
                  <Card.Body>
                    <div className="d-flex align-items-start justify-content-between mb-2">
                      <Card.Title className="mb-0">{vehicleTitle(vehicle) || "Vehicle"}</Card.Title>
                      <Badge bg="primary">Lead</Badge>
                    </div>
                    {vehicle.vin && <div className="text-muted small mb-1">VIN: {vehicle.vin_missing ? "VIN missing" : vehicle.vin}</div>}
                    {vehicle.sold_here && <div className="small mb-1"><b>Sold here</b> {vehicle.sold_here.at ? new Date(vehicle.sold_here.at).toLocaleDateString("en-US") : ""}{vehicle.sold_here.by ? ` by ${vehicle.sold_here.by}` : ""}{vehicle.sold_here.price ? ` · ${Number(vehicle.sold_here.price).toLocaleString("en-US", { style: "currency", currency: "USD" })}${vehicle.sold_here.price_is_listed ? " (listed price)" : ""}` : ""}</div>}
                    <div className="text-muted small">
                      {vehicle.source || "Lead"}{vehicle.at ? ` · ${new Date(vehicle.at).toLocaleDateString("en-US")}` : ""}
                    </div>
                  </Card.Body>
                </Card>
              </Col>
            ))}
          </Row>
        </>
      )}
      <h3 className="w_card_title mb-3">Vehicles</h3>
      {error && <div className="alert alert-danger py-1 small">{error}</div>}
      <p className="text-muted small">
        Vehicles referenced in this customer&apos;s sales and service records — not necessarily
        vehicles they currently own, since a VIN can pass between customers over time.
      </p>
      {vehicles.length === 0 ? (
        <div className="text-center py-4 text-muted">No vehicles found for this customer.</div>
      ) : (
        <Row className="gy-3">
          {vehicles.map((vehicle) => (
            <Col md={6} lg={4} key={vehicle.vin}>
              <Card className="h-100">
                <Card.Body>
                  <div className="d-flex align-items-start justify-content-between mb-2">
                    <Card.Title className="mb-0">{vehicleTitle(vehicle)}</Card.Title>
                    <Badge bg="secondary">Referenced</Badge>
                  </div>
                  <div className="text-muted small mb-2">VIN: {vehicle.vin}</div>
                  {vehicle.ownership_source && vehicle.ownership_source !== "dms" && (
                    <div className={`small mb-2 ${vehicle.is_current_owner ? "text-success" : "text-muted"}`}>
                      <i className="fa-solid fa-user-check me-1" />{vehicle.ownership_note}
                    </div>
                  )}
                  {!vehicle.is_current_owner && vehicle.current_owner_customer_id && vehicle.ownership_source === "dms" && (
                    <div className="small text-warning mb-2">
                      <i className="fa-solid fa-triangle-exclamation me-1" />
                      Currently associated with a different customer
                    </div>
                  )}
                  <div className="d-flex gap-2 mt-3">
                    <Button
                      variant="outline-custom"
                      size="sm"
                      onClick={() => router.push(`/dealer/sales?vin=${encodeURIComponent(vehicle.vin)}`)}
                    >
                      View Sales
                    </Button>
                    <Button
                      variant="outline-custom"
                      size="sm"
                      onClick={() => router.push(`/dealer/service?vin=${encodeURIComponent(vehicle.vin)}`)}
                    >
                      View Service
                    </Button>
                    {customerId && (
                      <Button variant="link" size="sm" className="p-0 ms-auto" disabled={busy === vehicle.vin}
                        onClick={() => markOwnership(vehicle.vin, !vehicle.is_current_owner)}
                        title="Kept even if an older DMS record says otherwise">
                        {vehicle.is_current_owner ? "No longer owns" : "Still owns"}
                      </Button>
                    )}
                  </div>
                </Card.Body>
              </Card>
            </Col>
          ))}
        </Row>
      )}
    </div>
  );
}
