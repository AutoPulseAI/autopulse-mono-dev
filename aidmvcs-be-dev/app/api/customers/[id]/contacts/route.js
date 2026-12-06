// POST /api/customers/[id]/contacts  edit a customer's phones, emails and postal addresses (SOW Deliverable H b?,
// gap G-061: "labeled phones, emails, postal addresses; format validation; prior values kept; a stale import cannot
// undo a confirmed correction").
//   body { dealer_id, kind: 'phone' | 'email' | 'address', action, ... , update_open_leads?: true }
//     add          { value, label? }  (address: { address: {label, line1, line2, city, state, zip, county} })
//     remove       { value }          (address: { address_id })  - removed phones / emails are remembered, so a later
//                                     lead or import never adds them back (lib/customerResolver.js)
//     set_primary  { value }          (address: { address_id })
//     restore      { value } (address: { address_id }) put back a removed phone / email / address (soft delete, 29 Nov 2026)
//     label        { value, label }
//     replace      { value, to }      (phone / email) correct a number or address in place: same label and main-ness,
//                                     the old one is remembered as removed, open leads on it get the new one
//   update_open_leads (default true, phone / email): the customer's open leads that use the old primary (or the
//   removed value) get the new primary - that is where texts and emails go. Sold / closed / opted-out leads are not
//   touched. Every change is in Customer.contact_history and on the timeline.
// Errors: 401 · 403 not this dealership · 400 bad request · 404 customer not found · 409 already on file / last one /
// changed meanwhile · 422 bad format.
import { syncLeadsFromCustomer } from "@lib/customerSync";
import mongoose from "mongoose";
import dbConnect from "@lib/mongodb";
import Customer from "@models/Customer";
import Lead from "@models/Lead";
import { requireDealerAccess } from "@lib/apiGuard";
import { normalizeEmail, normalizePhone } from "@lib/customerResolver";
import { customerFamily } from "@lib/customerFamily";
import { logActivity } from "@lib/activityLog";
import { liveAddresses } from "@lib/customerAddresses";

export const runtime = "nodejs";
const fail = (message, status) => Response.json({ message, error: message }, { status });
const LABELS = { phone: ["mobile", "home", "work", "other"], email: ["home", "work", "other"], address: ["home", "work", "billing", "other"] };
const CLOSED = /sold|closed|lost|opted out|dnd|duplicate/i;
const show = (kind, v) => (kind === "phone" && /^\d{10}$/.test(String(v)) ? `(${v.slice(0, 3)}) ${v.slice(3, 6)}-${v.slice(6)}` : v);
const leadValue = (kind, v) => (kind === "phone" ? `+1${v}` : v); // leads keep phones in E.164

function normalize(kind, raw) {
  if (kind === "email") {
    const v = normalizeEmail(String(raw || ""));
    return v && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
  }
  const v = normalizePhone(String(raw || ""));
  return v && v.length === 10 ? v : null;
}

export async function POST(req, { params }) {
  await dbConnect();
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return fail("Invalid customer id", 400);
  let body;
  try { body = await req.json(); } catch { return fail("The request body must be JSON", 400); }
  const dealerId = String(body?.dealer_id || "");
  const access = await requireDealerAccess(req, dealerId);
  if (access.response) return access.response;
  const user = access.user;
  const { kind, action } = body;
  if (!["phone", "email", "address"].includes(kind)) return fail("kind must be phone, email or address", 400);
  if (!["add", "remove", "set_primary", "label", "replace", "restore"].includes(action)) return fail("action must be add, remove, set_primary, label, replace or restore", 400);

  const customer = await Customer.findOne({ _id: id, dealer_id: dealerId }).lean();
  if (!customer) return fail("Customer not found", 404);
  const now = new Date();
  const history = (entry) => ({ at: now, by: user._id, by_name: user.name || null, ...entry });

  // ---- postal addresses ----
  if (kind === "address") {
    const list = liveAddresses(customer);
    if (action === "add" || action === "replace") {
      const a = body.address || {};
      const clean = Object.fromEntries(["line1", "line2", "city", "state", "zip", "county"].map((k) => [k, String(a[k] || "").trim()]));
      if (!clean.county) delete clean.county;
      if (!clean.line1 || !clean.city) return fail("An address needs at least a street and a city", 422);
      if (clean.zip && !/^\d{5}(-\d{4})?$/.test(clean.zip)) return fail("ZIP must be 5 digits (or 5+4)", 422);
      const old = action === "replace" ? list.find((x) => String(x._id) === String(body.address_id)) : null;
      if (action === "replace" && !old) return fail("Address not found", 404);
      const label = LABELS.address.includes(a.label) ? a.label : old?.label || "home";
      const entry = { ...clean, label, is_primary: old ? Boolean(old.is_primary) : !list.length, added_at: now };
      if (old) {
        const res = await Customer.updateOne({ _id: id, addresses: { $elemMatch: { _id: old._id, is_deleted: { $ne: true } } } }, {
          $set: { "addresses.$.is_deleted": true, "addresses.$.deleted_at": now, "addresses.$.deleted_by": user._id, "addresses.$.is_primary": false } });
        if (!res.modifiedCount) return fail("Changed by someone else meanwhile - reload and try again", 409);
      }
      await Customer.updateOne({ _id: id }, { $push: { addresses: entry,
        contact_history: history({ field: "address", action: old ? "replaced" : "added",
          ...(old ? { from: [old.line1, old.city].join(", ") } : {}), to: [clean.line1, clean.city].join(", ") }) } });
    } else {
      const pool = action === "restore" ? (customer.addresses || []).filter((a) => a.is_deleted) : list;
      const target = pool.find((a) => String(a._id) === String(body.address_id));
      if (!target) return fail("Address not found", 404);
      if (action === "remove") {
        // Soft delete: flagged and kept, never pulled out (the user, 29 Nov 2026). A removed main address hands "main"
        // to the next one still on file.
        const nextMain = target.is_primary ? list.find((a) => String(a._id) !== String(target._id)) : null;
        await Customer.updateOne({ _id: id, "addresses._id": target._id }, {
          $set: { "addresses.$.is_deleted": true, "addresses.$.deleted_at": now, "addresses.$.deleted_by": user._id, "addresses.$.is_primary": false },
          $push: { contact_history: history({ field: "address", action: "removed", from: [target.line1, target.city].join(", ") }) } });
        if (nextMain) await Customer.updateOne({ _id: id, "addresses._id": nextMain._id }, { $set: { "addresses.$.is_primary": true } });
      } else if (action === "restore") {
        await Customer.updateOne({ _id: id, "addresses._id": target._id }, {
          $set: { "addresses.$.is_deleted": false, "addresses.$.is_primary": !list.length },
          $unset: { "addresses.$.deleted_at": "", "addresses.$.deleted_by": "" },
          $push: { contact_history: history({ field: "address", action: "restored", to: [target.line1, target.city].join(", ") }) } });
      } else if (action === "set_primary") {
        await Customer.updateOne({ _id: id }, { $set: { "addresses.$[].is_primary": false } });
        await Customer.updateOne({ _id: id, "addresses._id": target._id }, { $set: { "addresses.$.is_primary": true },
          $push: { contact_history: history({ field: "address", action: "primary", to: [target.line1, target.city].join(", ") }) } });
      } else {
        const label = LABELS.address.includes(body.label) ? body.label : null;
        if (!label) return fail(`label must be one of ${LABELS.address.join(", ")}`, 400);
        await Customer.updateOne({ _id: id, "addresses._id": target._id }, { $set: { "addresses.$.label": label } });
      }
    }
    return Response.json({ ok: true, customer: await Customer.findById(id).lean() });
  }

  // ---- phones / emails ----
  const field = kind === "phone" ? "phones" : "emails";
  const list = customer[field] || [];
  const value = normalize(kind, body.value);
  if (!value) return fail(kind === "phone" ? "Enter a 10-digit US phone number" : "Enter a valid email address", 422);
  const current = list.find((e) => e.value === value);
  const oldPrimary = (list.find((e) => e.is_primary) || list[0])?.value || null;
  let newPrimary = oldPrimary;
  let replaced = [];

  if (action === "replace") {
    if (!current) return fail(`${show(kind, value)} is not on file`, 404);
    const to = normalize(kind, body.to);
    if (!to) return fail(kind === "phone" ? "Enter a 10-digit US phone number" : "Enter a valid email address", 422);
    if (to === value) return Response.json({ ok: true, customer });
    if (list.some((e) => e.value === to)) return fail(`${show(kind, to)} is already on file`, 409);
    await Customer.updateOne({ _id: id }, { $pull: { removed_contacts: { kind, value: to } } });
    const res = await Customer.updateOne({ _id: id, [`${field}.value`]: value }, {
      $set: { [`${field}.$.value`]: to, [`${field}.$.source`]: "staff" },
      $push: { removed_contacts: { kind, value, at: now, by: user._id },
        contact_history: history({ field: kind, action: "replaced", from: value, to }) } });
    if (!res.modifiedCount) return fail("Changed by someone else meanwhile - reload and try again", 409);
    newPrimary = to;
    replaced = [value];
  } else if (action === "add") {
    if (current) return fail(`${show(kind, value)} is already on file`, 409);
    const label = LABELS[kind].includes(body.label) ? body.label : undefined;
    const entry = { value, is_primary: !list.length || body.make_primary === true, source: "staff", added_at: now,
      ...(label ? { label } : {}) };
    if (entry.is_primary && list.length) await Customer.updateOne({ _id: id }, { $set: { [`${field}.$[].is_primary`]: false } });
    const res = await Customer.updateOne({ _id: id, [`${field}.value`]: { $ne: value } }, {
      $push: { [field]: entry, contact_history: history({ field: kind, action: "added", to: value }) },
      $pull: { removed_contacts: { kind, value } } });
    if (!res.modifiedCount) return fail("Changed by someone else meanwhile - reload and try again", 409);
    if (entry.is_primary) { newPrimary = value; if (oldPrimary) replaced = [oldPrimary]; }
  } else if (action === "restore") {
    if (current) return fail(`${show(kind, value)} is already on file`, 409);
    const removed = [...(customer.removed_contacts || [])].reverse().find((r) => r.kind === kind && r.value === value);
    if (!removed) return fail(`${show(kind, value)} was not removed`, 404);
    const entry = { ...(removed.entry || { value, source: "staff" }), value, is_primary: !list.length };
    const res = await Customer.updateOne({ _id: id, [`${field}.value`]: { $ne: value } }, {
      $push: { [field]: entry, contact_history: history({ field: kind, action: "restored", to: value }) },
      $pull: { removed_contacts: { kind, value } } });
    if (!res.modifiedCount) return fail("Changed by someone else meanwhile - reload and try again", 409);
    if (entry.is_primary) newPrimary = value;
  } else {
    if (!current) return fail(`${show(kind, value)} is not on file`, 404);
    if (action === "remove") {
      const rest = list.filter((e) => e.value !== value);
      const next = current.is_primary ? rest[0]?.value || null : oldPrimary;
      await Customer.updateOne({ _id: id }, {
        $pull: { [field]: { value } },
        // Soft delete: the whole entry is kept in removed_contacts and can be put back (restore).
        $push: { removed_contacts: { kind, value, at: now, by: user._id, entry: current },
          contact_history: history({ field: kind, action: "removed", from: value }) } });
      if (current.is_primary && next) {
        await Customer.updateOne({ _id: id, [`${field}.value`]: next }, { $set: { [`${field}.$.is_primary`]: true } });
      }
      newPrimary = next;
      replaced = [value];
    } else if (action === "set_primary") {
      if (current.is_primary) return Response.json({ ok: true, customer });
      await Customer.updateOne({ _id: id }, { $set: { [`${field}.$[].is_primary`]: false } });
      await Customer.updateOne({ _id: id, [`${field}.value`]: value }, { $set: { [`${field}.$.is_primary`]: true },
        $push: { contact_history: history({ field: kind, action: "primary", from: oldPrimary, to: value }) } });
      newPrimary = value;
      if (oldPrimary) replaced = [oldPrimary];
    } else {
      const label = LABELS[kind].includes(body.label) ? body.label : null;
      if (!label) return fail(`label must be one of ${LABELS[kind].join(", ")}`, 400);
      await Customer.updateOne({ _id: id, [`${field}.value`]: value }, { $set: { [`${field}.$.label`]: label },
        $push: { contact_history: history({ field: kind, action: "label", from: current.label || null, to: label }) } });
    }
  }

  // Where messages go: open leads on the old / removed value get the new primary.
  let leadsUpdated = 0;
  if (body.update_open_leads !== false && replaced.length && newPrimary && !replaced.includes(newPrimary)) {
    const leadField = kind === "phone" ? "phone" : "email";
    const family = await customerFamily(id, dealerId);
    const match = kind === "phone"
      ? { $or: replaced.map((v) => ({ phone: { $regex: `${v}$` } })) }
      : { $or: replaced.map((v) => ({ email: { $regex: `^\\s*${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, $options: "i" } })) };
    const leads = await Lead.find({ dealer_id: dealerId, customer_id: { $in: family }, ...match })
      .select("_id fe_lead_status customer_id " + leadField).lean();
    for (const lead of leads.filter((l) => !CLOSED.test(String(l.fe_lead_status || "")))) {
      const res = await Lead.updateOne({ _id: lead._id, [leadField]: lead[leadField] },
        { $set: { [leadField]: leadValue(kind, newPrimary), updatedAt: now } });
      if (!res.modifiedCount) continue;
      leadsUpdated += 1;
      await logActivity({ dealer_id: dealerId, lead_id: lead._id, customer_id: lead.customer_id || id, actor_type: "staff",
        actor_id: user._id, actor_name: user.name || null, action: "contact_corrected",
        from: lead[leadField], to: leadValue(kind, newPrimary), detail: kind });
    }
  }
  await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: "staff", actor_id: user._id,
    actor_name: user.name || null, action: `contact_${action}`, from: kind,
    to: action === "replace" ? `${show(kind, value)} → ${show(kind, normalize(kind, body.to))}` : show(kind, value) });
  await syncLeadsFromCustomer(id);
  return Response.json({ ok: true, leads_updated: leadsUpdated, customer: await Customer.findById(id).lean() });
}
