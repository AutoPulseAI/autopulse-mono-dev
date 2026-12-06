import mongoose from "mongoose";
import { time12 } from "../../../../lib/bookingConflict.js";

const MAX = 200;
const INBOUND = ["received", "incoming"];
const STAFF_SOURCES = new Set(["staff_status", "manager_outcome"]);
const STAGE_LABELS = {
  new_lead: "New Lead", no_contact_made: "No Contact Made", contact_made_no_next_action: "Contact Made - No Next Action",
  contact_made_specific_followup: "Contact Made - Follow Up Assigned", appointment_set: "Appointment Set",
  appointment_no_show: "Appointment No Show", sales_visit: "Sales Visit", opted_out: "Opted Out",
  closed_lost: "Closed Lost", sold_pending: "Sold Pending", sold_delivered: "Sold - Delivered",
  closed_no_longer_owns: "Closed - No Longer Owns",
};
const short = (text, n = 140) => {
  const clean = String(text || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  return clean.length > n ? `${clean.slice(0, n - 1)}…` : clean;
};
const isRawLeadFile = (text) => typeof text === "string" && /<\?adf|<adf[\s>]/i.test(text);

export function messageEntry(m) {
  const inbound = INBOUND.includes(m.status);
  const channel = m.communication_type === "email" ? "Email" : "Text";
  if (m.is_note) {
    return { type: "activity", kind: "note", actor: m.ai_generated ? "ai" : "staff", at: m.timestamp || m.date,
      lead_id: m.lead_id, text: `Note: ${short(m.mail_content)}` };
  }
  const actor = inbound ? "customer" : m.ai_generated ? "ai" : m.message_by ? "staff" : "system";
  const verb = inbound ? `${channel} from the customer` : `${channel} sent${m.status && !["sent", "delivered"].includes(m.status) ? ` (${m.status})` : ""}`;
  const subject = m.communication_type === "email" && m.subject ? `${m.subject} — ` : "";
  const dept = m.department === "service" ? "[Service] " : m.department === "parts" ? "[Parts] " : "";
  const text = `${dept}${verb}: ${subject}${short(m.mail_content)}`;
  const full = `${dept}${verb}: ${subject}${short(m.mail_content, 4000)}`;
  return { type: "activity", kind: inbound ? "message_in" : "message_out", actor, at: m.timestamp || m.date,
    lead_id: m.lead_id, text, ...(full !== text ? { full } : {}) };
}

export function stageEntries(state) {
  return (state?.stage_history || [])
    .filter((h) => h?.to && !STAFF_SOURCES.has(h.source))
    .map((h) => ({ type: "activity", kind: "ai_stage", actor: "ai", at: h.at, lead_id: state.lead_id,
      text: `AI moved the lead to ${STAGE_LABELS[h.to] || h.to}${h.reason ? ` — ${short(h.reason, 100)}` : ""}` }));
}

export function consentEntry(c) {
  const on = c.consent_status === "opted_in";
  return { type: "activity", kind: on ? "opt_in" : "opt_out", actor: String(c.consent_source || "").startsWith("customer") ? "customer" : "staff",
    at: c.recorded_at || c.consent_timestamp, lead_id: c.lead_id || null,
    text: `${on ? "Opted back in to" : "Opted out of"} ${c.channel === "sms" ? "texts" : c.channel === "email" ? "emails" : c.channel}` };
}

export function staffEntry(a) {
  const who = a.actor_name || (a.actor_type === "staff" ? "Staff" : a.actor_type);
  const what = a.action === "status_changed" ? `changed the status${a.from ? ` from ${a.from}` : ""} to ${a.to}`
    : a.action === "ai_suppressed_today" ? "suppressed the AI for today" : a.action === "ai_hold_released" ? `started the AI${a.detail === "customer replied" ? " (the customer wrote in)" : a.detail === "time" ? " (opening time)" : ""}` : a.action === "ai_turned_off" ? "turned the AI off for this lead" : a.action === "ai_turned_on" ? "turned the AI back on for this lead" : a.action === "ai_turn_on_blocked" ? "tried to turn the AI back on (blocked: the customer opted out)"
    : a.action === "email_added_by_ai" || a.action === "phone_added_by_ai"
      ? `added the ${a.action.split("_")[0]} ${a.to}${a.detail ? ` (${a.detail})` : ""}`
    : a.action === "customer_merged" ? `merged the customer ${a.from || ""} into this one${a.detail ? ` (${a.detail})` : ""}`
    : a.action === "lead_edited" ? `changed the lead's ${a.detail || "details"} from ${a.from} to ${a.to}`
    : a.action === "contact_corrected" ? `changed the lead's ${a.detail || "contact"}${a.from ? ` from ${a.from}` : ""} to ${a.to}`
    : a.action === "contact_add" ? `added the ${a.from} ${a.to}`
    : a.action === "contact_replace" ? `changed the ${a.from} ${a.to}`
    : a.action === "customer_edited" ? `changed the customer's ${a.detail || "details"} from ${a.from || "empty"} to ${a.to || "empty"}`
    : a.action === "contact_remove" ? `removed the ${a.from} ${a.to}`
    : a.action === "contact_set_primary" ? `made ${a.to} the main ${a.from}`
    : a.action === "contact_label" ? `relabelled the ${a.from} ${a.to}`
    : a.action === "customer_merge_undone" ? `undid the merge of ${a.to || "a customer"} into this one`
    : a.action === "customer_merged_away" ? `merged this customer into ${a.to || "another customer"}`
    : a.action === "not_duplicate" ? (a.detail === "lead" ? "marked this lead as not a duplicate" : "marked this customer as a different person from a possible duplicate")
    : a.action === "lead_merged" ? `merged the lead ${a.from || ""} into this one`
    : a.action === "lead_merged_away" ? `merged this lead into ${a.to || "another lead"}`
    : a.action === "lead_unmerged" ? `unmerged ${a.to || "a lead"}`
    : a.action === "lead_reassigned"
      ? (a.to ? `reassigned the lead${a.from ? ` from ${a.from}` : ""} to ${a.to}` : `unassigned the lead${a.from ? ` from ${a.from}` : ""}`)
    : a.action === "desk_log_stage" ? `moved the showroom visit to ${a.to}${a.from ? ` (was ${a.from})` : ""} on the Desk Log`
    : a.action === "desk_log_person" ? `set the ${a.detail} to ${a.to} on the Desk Log`
    : a.action === "desk_log_check_out" ? `checked the customer out on the Desk Log: ${a.detail === "left without buying" ? "left without buying" : "left the showroom"}`
    : a.action === "desk_log_note" ? `added a Desk Log note: "${a.detail}"`
    : a.action === "desk_log_check_in_deleted" ? `deleted the Desk Log check-in${a.detail ? ` (${a.detail})` : ""}`
    : a.action === "showroom_check_in" ? `checked the customer in on the Desk Log${a.detail?.includes("appointment") ? " - appointment showed" : ""}`
    : a.action === "reminder_set" ? `set a reminder for ${a.to ? new Date(a.to).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "later"}`
    : a.action === "call_made" ? `called ${a.to || "the customer"}: ${a.from || "call recorded"}`
    : a.action === "reminder_done" ? "marked a reminder done"
    : a.action === "reminder_dismissed" ? "dismissed a task" : a.action === "reminder_undismissed" ? "brought a dismissed task back"
    : a.action === "campaign_added" ? `added the customer to the campaign "${a.to}"`
    : a.action === "in_market_changed" ? `marked the opportunity ${a.to}`
    : a.action === "vehicle_of_interest_added" ? `added ${a.to} to the vehicles of interest`
    : a.action === "vehicle_of_interest_removed" ? `removed ${a.to} from the vehicles of interest`
    : a.action === "name_updated_by_ai" ? `updated the name${a.from ? ` from ${a.from}` : ""} to ${a.to}${a.detail ? ` (${a.detail})` : ""}`
    : a.action.replace(/_/g, " ");
  return { type: "activity", kind: a.action, actor: a.actor_type, who: a.actor_name || null, detail: a.detail || null, at: a.at, lead_id: a.lead_id,
    text: `${who} ${what}${a.detail && a.action !== "not_duplicate" ? ` (${short(a.detail, 100)})` : ""}` };
}

const APPT_WHO = { ai: "ai", staff: "staff", customer: "customer", system: "system" };
const slotText = (v) => (v && (v.date || v.time) ? `${v.date || ""} ${v.time ? time12(v.time) : ""}`.trim() : "");
export function bookingEntries(b) {
  const kind = b.appointment_type === "service" ? "service" : "sales";
  const base = { type: "activity", lead_id: b.lead_id };
  const history = Array.isArray(b.history) ? b.history : [];
  if (!history.length) {
    return [{ ...base, kind: "appointment_created", actor: APPT_WHO[b.created_by] || "system", at: b.createdAt,
      text: `Appointment booked (${kind})${b.bookingTime ? ` for ${time12(b.bookingTime)}` : ""}` }];
  }
  return history.filter((h) => h?.at).map((h) => {
    const who = h.actor_name ? `${h.actor_name}: ` : "";
    const text = h.action === "created" ? `Appointment booked (${kind})${slotText(h.to) ? ` for ${slotText(h.to)}` : ""}`
      : h.action === "rescheduled" ? `Appointment moved${slotText(h.from) ? ` from ${slotText(h.from)}` : ""}${slotText(h.to) ? ` to ${slotText(h.to)}` : ""}`
      : h.action === "cancelled" ? "Appointment cancelled"
      : h.action === "showed" ? "Customer showed for the appointment"
      : h.action === "no_show" ? "Customer didn't show for the appointment"
      : h.action === "status_changed" ? `Appointment ${h.to?.booking_status || "updated"}`
      : `Appointment ${String(h.action || "updated").replace(/_/g, " ")}`;
    return { ...base, kind: `appointment_${h.action}`, actor: APPT_WHO[h.actor_type] || "system", at: h.at, text: `${who}${text}` };
  });
}

export async function buildActivity({ dealerId, customerId, customerIds = null, leadIds }, { db = mongoose.connection.db, ActivityLog } = {}) {
  const ids = leadIds.map((id) => new mongoose.Types.ObjectId(String(id)));
  const strIds = leadIds.map(String);
  const [staff, messages, states, consents, bookings] = await Promise.all([
    ActivityLog.find({ dealer_id: String(dealerId), $or: [{ customer_id: { $in: customerIds || [customerId] } }, { lead_id: { $in: ids } }] })
      .sort({ at: -1 }).limit(MAX).lean(),
    ids.length ? db.collection("emails").find({ lead_id: { $in: ids } })
      .project({ mail_content: 1, subject: 1, status: 1, communication_type: 1, ai_generated: 1, message_by: 1, department: 1,
        is_note: 1, timestamp: 1, date: 1, lead_id: 1, acted_by_name: 1 })
      .sort({ timestamp: -1, _id: -1 }).limit(MAX).toArray() : [],
    strIds.length ? db.collection("ai_lead_state").find({ lead_id: { $in: strIds } }).project({ lead_id: 1, stage_history: 1 }).toArray() : [],
    db.collection("ai_consent").find({ customer_id: { $in: (customerIds || [customerId]).map(String) }, consent_type: "opt_out" }).sort({ recorded_at: -1 }).limit(50).toArray(),
    strIds.length ? db.collection("bookings").find({ lead_id: { $in: strIds } })
      .project({ lead_id: 1, history: 1, createdAt: 1, created_by: 1, bookingTime: 1, appointment_type: 1 }).limit(MAX).toArray() : [],
  ]);
  const actedIds = [...new Set(messages.filter((m) => m.acted_by_name && m.message_by).map((m) => String(m.message_by)))];
  const names = new Map(actedIds.length ? (await db.collection("users").find({ _id: { $in: actedIds.map((x) => new mongoose.Types.ObjectId(x)) } })
    .project({ name: 1 }).toArray()).map((u) => [String(u._id), u.name]) : []);
  const tag = (m) => (m.acted_by_name ? { who: `${m.acted_by_name} (as ${names.get(String(m.message_by)) || "staff"})` } : {});
  const entries = [
    ...staff.filter((a) => !(a.actor_type === "ai" && a.action === "status_changed")).map(staffEntry),
    ...messages.filter((m) => !isRawLeadFile(m.mail_content)).map((m) => ({ ...messageEntry(m), ...tag(m) })),
    ...states.flatMap(stageEntries),
    ...consents.map(consentEntry),
    ...bookings.flatMap(bookingEntries),
  ].filter((e) => e.at);
  return entries.map((e) => ({ ...e, at: new Date(e.at) })).sort((a, b) => b.at - a.at).slice(0, MAX);
}
