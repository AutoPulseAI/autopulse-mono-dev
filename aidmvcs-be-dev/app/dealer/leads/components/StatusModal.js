"use client";
import { statusLabel } from "@lib/statusLabels";
import { useState, useEffect } from "react";
import moment from "moment-timezone";
import { Modal, Button, Form } from "react-bootstrap";
import SlotFullNotice from "../../components/SlotFullNotice";
import { useUser } from "../../context/UserContext";

// One status modal for the lead list, the booking page and the conversation views (stream R: the booking and
// conversations folders re-export this one). `onStatusChange` may return a promise: when it rejects with a
// full-slot answer (app/lib/bookingConflict.js `throwIfStatusFailed`), the modal stays open, shows the message
// and offers "Book {next available}" in one click.

export default function StatusModal({ 
  show, 
  onHide, 
  currentStatus, 
  onStatusChange,
  startStatus = null
}) {
  const [tempStatus, setTempStatus] = useState(startStatus || currentStatus || "");
  const [bookingDate, setBookingDate] = useState("");
  const [bookingTime, setBookingTime] = useState("");
  // Sales or service: each has its own slot capacity (app/lib/bookingService.js). Empty = decided from the lead.
  const [appointmentType, setAppointmentType] = useState("");
  const [managerOutcome, setManagerOutcome] = useState("");
  const [vehicleStatus, setVehicleStatus] = useState("");
  const [conflict, setConflict] = useState(null);
  const [busy, setBusy] = useState(false);
  // Client, 20 Oct 2026 (Betsy: staff set "Contact Made" without speaking to the customer - "Mercy is messing up
  // reporting"): a contact status needs a confirmed conversation and a note of what was said, which the AI reads.
  const [spoke, setSpoke] = useState(false);
  const [contactNote, setContactNote] = useState("");
  const needsContact = tempStatus === "Contacted - No Next Action" && currentStatus !== tempStatus;
  const soldPending = tempStatus === "Sold Pending" || (tempStatus === "Visited" && managerOutcome === "Sold Pending");

  useEffect(() => {
    setTempStatus(startStatus || currentStatus || "");
  }, [currentStatus, startStatus]);

  useEffect(() => {
    if (!show) setConflict(null);
  }, [show]);

  // Betsy, 2 Nov 2026 meeting (Dante Brown: Bibi booked "today 12:45 PM" from Pakistan, where it was already 3 Nov, and
  // the visit was saved for the next day): the date and time are the dealership's - its today is the default.
  const { dealerParent } = useUser() || {};
  const dealerTz = dealerParent?.dealer_account_information?.time_zone || "America/New_York";
  useEffect(() => {
    if (show && tempStatus === "Appointment Booked" && !bookingDate) {
      setBookingDate(moment.tz(dealerTz).format("YYYY-MM-DD"));
    }
  }, [show, tempStatus, bookingDate, dealerTz]);

  const statusOptions = [
    // In the order of the client's status list (scope §16; Betsy, 12 Oct 2026: "statuses do not look exactly as I
    // specified" - no plain "Contacted" or "Sold", which her workflows don't have). Shown with app/lib/statusLabels.js.
    "Lead",
    "Lead Not Contacted",
    "Contacted - No Next Action",
    "Appointment Booked",
    "No Show",
    "Visited",
    "DND",
    "Managerial Review",
    "Opted Out",
    "Sold Pending",
    "Sold Delivered",
    "Unsold",
    "Closed - Lost",
    "Duplicate",

  ];
  // Statuses only the AI sets (app/lib/ai/aiDnd.js READ_ONLY_STATUSES).
  const readOnlyStatuses = ["Closed - No Longer Owns", "Contacted - Specific Follow-up"];
  // MASTER_PLAN_3 C5: a visit needs the manager's outcome (client: "Sales Visit -> manager outcome required").
  const managerOutcomes = ["Sold Pending", "Sold Delivered", "Unsold"];

  const submit = async (status, extra) => {
    setBusy(true);
    setConflict(null);
    try {
      await onStatusChange(status, extra);
      onHide();
    } catch (err) {
      if (err?.slotConflict) setConflict(err.slotConflict);
      else onHide();
    } finally {
      setBusy(false);
    }
  };

  const handleStatusUpdate = (date = bookingDate, time = bookingTime) => {
    const extra = {};
    if (tempStatus === "Appointment Booked") {
      if (!date || !time) {
        alert("Please select booking date and time.");
        return;
      }
      extra.booking_date = date;
      extra.booking_time = time;
      if (appointmentType) extra.appointment_type = appointmentType;
    }
    if (needsContact) {
      if (!spoke || !contactNote.trim()) {
        alert("Please confirm you spoke with the customer and note what was discussed.");
        return;
      }
      extra.contact_note = contactNote.trim();
    }
    if (tempStatus === "Visited") {
      if (!managerOutcome) {
        alert("Please pick the visit's outcome.");
        return;
      }
      extra.manager_outcome = managerOutcome;
    }
    if (soldPending) {
      if (!vehicleStatus) {
        alert("Please pick the vehicle status (Available or In-Transit).");
        return;
      }
      extra.vehicle_status = vehicleStatus;
    }
    submit(tempStatus, extra);
  };

  // "Book {next available}": the suggested time goes into the form and is submitted at once.
  const bookSuggested = (date, time) => {
    setBookingDate(date);
    setBookingTime(time);
    handleStatusUpdate(date, time);
  };

  return (
    <Modal show={show} onHide={onHide} centered>
      <Modal.Header closeButton>
        <Modal.Title>Update Lead Status</Modal.Title>
      </Modal.Header>
      <Modal.Body className="bg_gray">
        <Form.Group controlId="statusSelect">
          <Form.Label>Select Status</Form.Label>
          <Form.Select
            value={tempStatus}
            onChange={(e) => setTempStatus(e.target.value)}
          >
            <option value="">Select Status</option>
            {/* PLAN_4 stream X2: a delivered sale isn't "lost" (aiDnd.statusChangeError). */}
            {statusOptions.filter((status) => !(currentStatus === "Sold Delivered" && status === "Closed - Lost"))
              .map((status) => (
              <option key={status} value={status}>
                {statusLabel(status)}
              </option>
            ))}
            {/* Set only by the AI (PLAN_4 stream S): shown when it is the lead's status, never offered. */}
            {readOnlyStatuses.includes(currentStatus) && (
              <option value={currentStatus} disabled>
                {statusLabel(currentStatus)} (set by the AI)
              </option>
            )}
          </Form.Select>
        </Form.Group>

        {tempStatus === "Appointment Booked" && (
          <div className="mt-3">
            <Form.Group controlId="bookingDate" className="mb-2">
              <Form.Label>
                Booking Date <small className="text-muted">(dealership time: now {moment.tz(dealerTz).format("ddd MMM D, h:mm A")})</small>
              </Form.Label>
              <Form.Control
                type="date"
                value={bookingDate}
                onChange={(e) => setBookingDate(e.target.value)}
              />
            </Form.Group>
            <Form.Group controlId="bookingTime">
              <Form.Label>Booking Time</Form.Label>
              <Form.Control
                type="time"
                value={bookingTime}
                onChange={(e) => setBookingTime(e.target.value)}
              />
            </Form.Group>
            <Form.Group controlId="appointmentType" className="mt-2">
              <Form.Label>Appointment Type</Form.Label>
              <Form.Select value={appointmentType} onChange={(e) => setAppointmentType(e.target.value)}>
                <option value="">From the lead</option>
                <option value="sales">Sales</option>
                <option value="service">Service</option>
              </Form.Select>
            </Form.Group>
            <SlotFullNotice conflict={conflict} onBook={bookSuggested} busy={busy} />
          </div>
        )}

        {needsContact && (
          <div className="mt-3">
            <Form.Check id="spokeWithCustomer" checked={spoke} onChange={(e) => setSpoke(e.target.checked)}
              label="I spoke with the customer (call, text or in person)" />
            <Form.Group controlId="contactNote" className="mt-2">
              <Form.Label>What was discussed? (the AI reads this to continue the conversation)</Form.Label>
              <Form.Control as="textarea" rows={2} value={contactNote} onChange={(e) => setContactNote(e.target.value)}
                placeholder="e.g. Wants a lower payment, has a 2018 Altima to trade, call after 5" />
            </Form.Group>
            {!spoke && (
              <p className="small text-secondary-light mt-1 mb-0">
                If you haven&apos;t spoken with the customer yet, keep the current status: the AI keeps following up.
              </p>
            )}
          </div>
        )}

        {tempStatus === "Visited" && (
          <Form.Group controlId="managerOutcome" className="mt-3">
            <Form.Label>Outcome of the visit (required)</Form.Label>
            <Form.Select value={managerOutcome} onChange={(e) => setManagerOutcome(e.target.value)}>
              <option value="">Select Outcome</option>
              {managerOutcomes.map((outcome) => (
                <option key={outcome} value={outcome}>{outcome}</option>
              ))}
            </Form.Select>
          </Form.Group>
        )}
        {soldPending && (
          <Form.Group controlId="vehicleStatus" className="mt-3">
            <Form.Label>Vehicle status (required)</Form.Label>
            <Form.Select value={vehicleStatus} onChange={(e) => setVehicleStatus(e.target.value)}>
              <option value="">Select vehicle status</option>
              <option value="available">Available</option>
              <option value="in_transit">In-Transit</option>
            </Form.Select>
          </Form.Group>
        )}
      </Modal.Body>
      <Modal.Footer className="border-0 pt-0 justify-content-center bg_gray">
        <Button variant="secondary" onClick={onHide}>
          Cancel
        </Button>
        <Button
          variant="custom"
          onClick={() => handleStatusUpdate()}
          disabled={busy || (tempStatus === "Appointment Booked" && (!bookingDate || !bookingTime)) ||
            (tempStatus === "Visited" && !managerOutcome) || (soldPending && !vehicleStatus) || (needsContact && (!spoke || !contactNote.trim()))}
        >
          Update Status
        </Button>
      </Modal.Footer>
    </Modal>
  );
}   