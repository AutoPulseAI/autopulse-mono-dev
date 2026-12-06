"use client";

import { useState } from "react";
import { Alert, Button, Col, Form, Row } from "react-bootstrap";

const TRADE_IN_STATUSES = [
  "open",
  "closed",
  "appointment booked",
  "Awaiting Customer response",
  "contacted",
];

const VIN_REGEX = /^[A-HJ-NPR-Z0-9]{17}$/i;
const YEAR_REGEX = /^\d{4}$/;

function validateField(name, value) {
  const stringValue = value ? value.toString().trim() : "";
  switch (name) {
    case "vin":
      if (!stringValue) return "";
      if (!VIN_REGEX.test(stringValue)) return "Invalid VIN format";
      return "";
    case "year":
      if (stringValue && !YEAR_REGEX.test(stringValue)) return "Year must be 4 digits";
      return "";
    case "status":
      if (!stringValue) return "Status is required";
      return "";
    default:
      return "";
  }
}

const leadLabel = (l) => [[l.vehicle_year, l.vehicle_make, l.vehicle_model].filter(Boolean).join(" ") || "No vehicle",
  l.fe_lead_status, l.createdAt ? new Date(l.createdAt).toLocaleDateString("en-US") : null].filter(Boolean).join(" · ");

export default function TradeInForm({ customerId, dealerId, editTradeIn, setEditTradeIn, canSeeFinance = false, leads = [] }) {
  const isEditMode = !!editTradeIn?._id;

  const [formData, setFormData] = useState({
    // G-062: the lead (opportunity) this trade-in is proposed on; a lead can have several trade-ins.
    lead_id: editTradeIn?.lead_id ? String(editTradeIn.lead_id) : (editTradeIn?._id ? "" : leads[0]?._id || ""),
    vin: editTradeIn?.vin || "",
    year: editTradeIn?.year ?? "",
    make: editTradeIn?.make || "",
    model: editTradeIn?.model || "",
    trim: editTradeIn?.trim || "",
    miles: editTradeIn?.miles ?? "",
    exterior_color: editTradeIn?.exterior_color || "",
    interior_color: editTradeIn?.interior_color || "",
    trade_offer_amount: editTradeIn?.trade_offer_amount ?? "",
    trade_acv_amount: editTradeIn?.trade_acv_amount ?? "",
    trade_stock_number: editTradeIn?.trade_stock_number || "",
    status: editTradeIn?.status || "open",
    condition: editTradeIn?.condition || "",
    notes: editTradeIn?.notes || "",
    // Managers only (G-063); the server refuses them from anyone else.
    ...(canSeeFinance ? { payoff_amount: editTradeIn?.payoff_amount ?? "", lienholder: editTradeIn?.lienholder || "" } : {}),
  });
  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleChange = (event) => {
    const { name, value } = event.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: "", form: "" }));
  };

  const validateForm = () => {
    const newErrors = {
      vin: validateField("vin", formData.vin) || (!String(formData.vin || "").trim() && !String(formData.make || "").trim() && !String(formData.model || "").trim() ? "Enter the VIN or the make and model" : ""),
      year: validateField("year", formData.year),
      status: validateField("status", formData.status),
    };
    setErrors(newErrors);
    return !Object.values(newErrors).some(Boolean);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validateForm()) return;

    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/customers/${customerId}/trade-ins`, {
        method: isEditMode ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${localStorage.getItem("dealertoken")}`,
        },
        body: JSON.stringify({
          ...formData,
          _id: editTradeIn?._id,
          dealer_id: dealerId,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.message || body.error || "Failed to save trade-in");
      setEditTradeIn(null, { created: !isEditMode, warnings: body.warnings || [] });
    } catch (submitError) {
      setErrors((prev) => ({ ...prev, form: submitError.message || "Failed to save trade-in" }));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="w_card">
      <h3 className="w_card_title">{isEditMode ? "Edit Trade In" : "Add Trade In"}</h3>

      {errors.form && (
        <Alert variant="danger" dismissible onClose={() => setErrors((prev) => ({ ...prev, form: "" }))}>
          {errors.form}
        </Alert>
      )}

      <Form onSubmit={handleSubmit}>
        <Row>
          <Form.Group as={Col} lg={12} className="mb-3">
            <Form.Label>Lead (the deal this trade-in is proposed on)</Form.Label>
            <Form.Select name="lead_id" value={formData.lead_id} onChange={handleChange}>
              <option value="">Not tied to a lead</option>
              {leads.map((l) => <option key={l._id} value={l._id}>{leadLabel(l)}</option>)}
            </Form.Select>
            <Form.Text>A proposed trade-in belongs to its lead; it is not added to the customer&apos;s own vehicles.</Form.Text>
          </Form.Group>
          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>VIN</Form.Label>
            <Form.Control
              name="vin"
              value={formData.vin}
              onChange={handleChange}
              maxLength={17}
              isInvalid={!!errors.vin}
            />
            <Form.Control.Feedback type="invalid">{errors.vin}</Form.Control.Feedback>
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Year</Form.Label>
            <Form.Control
              name="year"
              type="number"
              value={formData.year}
              onChange={handleChange}
              isInvalid={!!errors.year}
            />
            <Form.Control.Feedback type="invalid">{errors.year}</Form.Control.Feedback>
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Make</Form.Label>
            <Form.Control name="make" value={formData.make} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Model</Form.Label>
            <Form.Control name="model" value={formData.model} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Trim</Form.Label>
            <Form.Control name="trim" value={formData.trim} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Miles</Form.Label>
            <Form.Control name="miles" type="number" value={formData.miles} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Exterior Color</Form.Label>
            <Form.Control name="exterior_color" value={formData.exterior_color} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Interior Color</Form.Label>
            <Form.Control name="interior_color" value={formData.interior_color} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Trade Offer ($)</Form.Label>
            <Form.Control name="trade_offer_amount" type="number" value={formData.trade_offer_amount} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Trade ACV ($)</Form.Label>
            <Form.Control name="trade_acv_amount" type="number" value={formData.trade_acv_amount} onChange={handleChange} />
          </Form.Group>

          {canSeeFinance && (
            <>
              <Form.Group as={Col} lg={4} md={6} className="mb-3">
                <Form.Label>Payoff ($)</Form.Label>
                <Form.Control name="payoff_amount" type="number" min="0" value={formData.payoff_amount} onChange={handleChange} />
              </Form.Group>
              <Form.Group as={Col} lg={4} md={6} className="mb-3">
                <Form.Label>Lienholder</Form.Label>
                <Form.Control name="lienholder" value={formData.lienholder} onChange={handleChange} />
              </Form.Group>
            </>
          )}

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Condition</Form.Label>
            <Form.Control name="condition" value={formData.condition} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Trade Stock Number</Form.Label>
            <Form.Control name="trade_stock_number" value={formData.trade_stock_number} onChange={handleChange} />
          </Form.Group>

          <Form.Group as={Col} lg={4} md={6} className="mb-3">
            <Form.Label>Status</Form.Label>
            <Form.Select name="status" value={formData.status} onChange={handleChange} isInvalid={!!errors.status}>
              {TRADE_IN_STATUSES.map((statusOption) => (
                <option key={statusOption} value={statusOption}>{statusOption}</option>
              ))}
            </Form.Select>
            <Form.Control.Feedback type="invalid">{errors.status}</Form.Control.Feedback>
          </Form.Group>

          <Form.Group as={Col} lg={12} className="mb-3">
            <Form.Label>Notes</Form.Label>
            <Form.Control as="textarea" rows={2} name="notes" value={formData.notes} onChange={handleChange} />
          </Form.Group>

          <Col lg={12} className="text-center mt-0 mt-md-3">
            <Button variant="custom" type="submit" disabled={isSubmitting} className="me-2">
              {isSubmitting ? "Saving..." : "Save Trade In"}
            </Button>
            <Button variant="secondary" onClick={() => setEditTradeIn(null)} disabled={isSubmitting}>
              Cancel
            </Button>
          </Col>
        </Row>
      </Form>
    </div>
  );
}
