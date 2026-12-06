// The lead statuses as the client's workflow PDFs name them (client, 9 Oct 2026: "status names must be the same as
// in the PDF"). Display only: the stored values stay as they are, so every route, worker and AI rule that reads a
// status keeps working. Omnichannel PDF §1, SOLD PENDING / SOLD - DELIVERED PDFs.
export const STATUS_LABELS = Object.freeze({
  'Lead': 'New Lead',
  'Lead Not Contacted': 'No Contact Made',
  'Contacted - No Next Action': 'Contact Made - No Next Action',
  // Client, 12 Oct 2026 (Betsy): "Contact Made - Follow Up Assigned" when the customer asked for follow-up on
  // another day; and "Opt-Out" - the legal TCPA process, different from Closed Lost.
  'Contacted - Specific Follow-up': 'Contact Made - Follow Up Assigned',
  'Appointment Booked': 'Appointment Set',
  'No Show': 'Appointment No Show',
  'Visited': 'Sales Visit',
  'Sold Delivered': 'Sold - Delivered',
  'Closed - Lost': 'Closed Lost',
  'DND': 'Opt-Out',
  // Client, 12 Oct 2026 (Betsy): "change Manager Review to Dealership Action Required". A plain "Contacted" isn't
  // a workflow status (it's no longer offered when setting a status); as a Leads filter it means the customer
  // actually talked to us (app/lib/contactedLeads.js).
  'Managerial Review': 'Dealership Action Required',
  'Contacted': 'Customer Replied',
});

const UNSOLD_LABELS = Object.freeze({ DND: 'Angry DND', 'Future Follow-Up': 'Thinking Follow-Up' });

export function statusLabel(status) {
  return STATUS_LABELS[status] || status;
}

// A customer checked in on the Desk Log for their appointment (13 Nov 2026 meeting, Betsy: "it would need to show as
// shown"): the lead reads "Appointment Showed" until a manager outcome (Sold / Unsold) replaces its status. A newer
// appointment booked after that visit reads "Appointment Set" again. Display only, like the labels above.
export function leadStatusLabel(lead) {
  const status = lead?.fe_lead_status || lead?.lead_status || lead?.status || null;
  const showed = lead?.appointment_showed_at ? new Date(lead.appointment_showed_at).getTime() : null;
  const bookedFor = lead?.booking?.booking_at ? new Date(lead.booking.booking_at).getTime() : null;
  if (showed && ['Appointment Booked', 'No Show'].includes(status) && (!bookedFor || bookedFor <= showed + 12 * 3600000)) {
    return 'Appointment Showed';
  }
  if (status === 'Unsold' && lead?.unsold_reason) return `Unsold - ${UNSOLD_LABELS[lead.unsold_reason] || lead.unsold_reason}`;
  if (status === 'DND' && lead?.unsold_reason === 'DND') return 'Unsold - Angry DND';
  if (status === 'Closed - Lost' && lead?.closed_reason) return `Closed Lost (${lead.closed_reason})`;
  return statusLabel(status);
}
