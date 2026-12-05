"use client";
import { useEffect, useState } from "react";
import { Badge, Button, Form, ListGroup, Spinner } from "react-bootstrap";
import { aiFetch } from "../ai/components/aiShared";

const carName = (c) => [c.year, c.make, c.model, c.trim].filter(Boolean).join(" ") || c.vin || "Vehicle";
const looksLikeVin = (t) => /^[A-HJ-NPR-Z0-9]{11,17}$/i.test(t) && /[A-Z]/i.test(t) && /\d/.test(t);
export const BLANK_CAR = { year: "", make: "", model: "", series: "", trim: "", miles: "", color: "", condition: "", stock: "", vin: "" };

export default function InventoryPicker({ dealerId, onPick, onTypeIn, typingIn }) {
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
    onPick({ ...(c.spec || {}), year: c.year ? String(c.year) : "", make: c.make || "", model: c.model || "", trim: c.trim || "",
      vin: c.vin || "", stock: c.stock_number || "", from_inventory: true });
    setQ(""); setCars([]); setSearched("");
  };
  const term = q.trim();
  const noMatch = !looking && !!term && searched === term && !cars.length;
  return (
    <div className="position-relative">
      <Form.Control size="sm" placeholder="Search inventory: stock #, VIN, year, make or model" value={q}
        autoComplete="off" onChange={(e) => setQ(e.target.value)} />
      {looking && <Spinner animation="border" size="sm" className="mt-1" />}
      {cars.length > 0 && (
        <ListGroup className="position-absolute w-100 shadow-sm" style={{ zIndex: 5, maxHeight: 260, overflowY: "auto" }}>
          {cars.map((c) => (
            <ListGroup.Item key={c.vin || c.stock_number} as="button" type="button" action onClick={() => pick(c)} className="py-1 small">
              <strong>{c.stock_number || "No stock #"}</strong> {carName(c)}
              {!c.in_stock && <Badge bg="secondary" className="ms-1">Not in stock</Badge>}
              <small className="d-block text-muted">{[c.condition, c.color, c.mileage ? `${c.mileage.toLocaleString()} mi` : null,
                c.price ? `$${c.price.toLocaleString()}` : null, c.vin].filter(Boolean).join(" - ")}</small>
            </ListGroup.Item>
          ))}
        </ListGroup>
      )}
      {noMatch && <small className="d-block text-muted mt-1">No car in stock with stock #, VIN or name &quot;{term}&quot;.</small>}
      {!typingIn && (
        <Button size="sm" variant="link" className="p-0 mt-1" onClick={() => {
          onTypeIn(!noMatch ? { ...BLANK_CAR } : looksLikeVin(term) ? { ...BLANK_CAR, vin: term.toUpperCase() } : { ...BLANK_CAR, stock: term });
          setQ(""); setSearched("");
        }}>Type one in</Button>
      )}
    </div>
  );
}
