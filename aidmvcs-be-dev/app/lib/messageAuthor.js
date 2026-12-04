
const idOf = (v) => String((v && typeof v === "object" ? v._id : v) || "");

export function messageAuthor(email, lead, botName) {
  const ai = botName || "AI";
  if (["incoming", "received"].includes(email?.status)) {
    return { kind: "customer", label: `Customer: ${lead?.name || lead?.email || lead?.phone || "Unknown"}` };
  }
  if (email?.ai_generated) return { kind: "ai", label: `Sent by AI (${ai})` };
  const by = email?.message_by;
  const own = by && typeof by === "object" ? by.name : null;
  const name = email?.acted_by_name ? `${email.acted_by_name} (as ${own || "staff"})` : own;
  if (idOf(by) && idOf(by) === idOf(lead?.dealer_id)) {
    return { kind: "staff", label: `Sent by staff (dealer account${name ? `: ${name}` : ""})` };
  }
  if (email?.is_blast) return { kind: "staff", label: `Blast sent by staff${name ? `: ${name}` : ""}` };
  if (name) return { kind: "staff", label: `Sent by staff: ${name}` };
  if (idOf(by)) return { kind: "staff", label: "Sent by staff" };
  return { kind: "system", label: "Dealership reminder" };
}

export function noteAuthor(email, isAi) {
  if (email?.ai_generated || isAi) return "Note by the AI";
  const own = email?.message_by && typeof email.message_by === "object" ? email.message_by.name : null;
  const name = email?.acted_by_name ? `${email.acted_by_name} (as ${own || email?.sender || "staff"})` : own;
  return `Note by staff${name || email?.sender && email.sender !== "Staff" ? `: ${name || email.sender}` : ""}`;
}

export const AUTHOR_BADGE = { customer: "bg-success", ai: "bg-primary", staff: "bg-warning text-dark", system: "bg-secondary" };

const STATUS_NOTE = /^(?:Status changed from|Set to .+ by |Appointment moved by )/;
const STAFF_BOOKED = /^Status changed from .+ to Appointment (?:Set|Booked) by (.+?)\s*$/;
const APPOINTMENT_TEXT = /we are all set to meet|confirming our meeting|looking forward to meeting with you/i;
const LINK_WINDOW_MS = 6 * 3600e3;

export function isStatusNote(email) {
  return Boolean((email?.is_note || email?.status === "note") && STATUS_NOTE.test(String(email?.mail_content || "").trim()));
}

export function statusNoteParts(text) {
  const t = String(text || "").trim();
  let m = /^Status changed from (.+?) to (.+?) by (.+?)(?:\s*\((.+)\))?\s*$/.exec(t);
  if (m) return { from: m[1], to: m[2], by: m[3], why: m[4] || null };
  m = /^Set to (.+?) by (the AI|.+?)(?::\s*(.+))?$/.exec(t);
  if (m) return { from: null, to: m[1], by: m[2] === "the AI" ? "AI" : m[2], why: m[3] || null };
  m = /^Appointment moved by (.+?)(?::\s*|\s+-\s+|\s+)(.*)$/.exec(t);
  if (m) return { from: null, to: "Appointment moved", by: m[1], why: m[2] || null };
  return null;
}

export function staffBookedTexts(emails) {
  const out = {};
  let last = null;
  const sorted = [...(emails || [])].sort((a, b) => new Date(a.timestamp || a.date) - new Date(b.timestamp || b.date));
  for (const e of sorted) {
    const at = new Date(e.timestamp || e.date).getTime();
    const m = (e.is_note || e.status === "note") && String(e.mail_content || "").trim().match(STAFF_BOOKED);
    if (m) { last = { name: m[1], at }; continue; }
    if (last && e.ai_generated && !e.is_note && at - last.at <= LINK_WINDOW_MS && APPOINTMENT_TEXT.test(String(e.mail_content || ""))) {
      out[String(e._id)] = last.name;
    }
  }
  return out;
}

const FAILED = new Set(["failed", "undelivered", "bounced", "error", "rejected"]);
const SENDING = new Set(["queued", "pending", "accepted", "sending", "scheduled"]);
export function messageStatusLabel(email) {
  const status = String(email?.status || "").toLowerCase();
  if (["received", "incoming"].includes(status)) return "Received";
  if (email?.email_event === "complaint") return "Marked as spam";
  if (status === "bounced" || email?.email_event === "bounced") return "Bounced";
  if (FAILED.has(status) || FAILED.has(String(email?.ai_delivery_status || "").toLowerCase())) return "Failed";
  if (SENDING.has(status)) return "Sending";
  if (email?.clicked_at) return "Clicked";
  if (email?.opened_at) return "Opened";
  return "Delivered";
}
