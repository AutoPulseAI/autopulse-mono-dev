import Customer from "../models/Customer.js";
import { syncLeadsFromCustomer } from './customerSync.js';
import { normalizePhone } from "./customerResolver.js";
import { liveAddresses, primaryAddress } from "./customerAddresses.js";
import { stateCode, zipOk } from "./usStates.js";

export const ADDRESS_FIELDS = Object.freeze(["street", "city", "state", "zip"]);
export const CONTACT_FIELDS = Object.freeze(["work_phone", ...ADDRESS_FIELDS]);
export const CONTACT_LABELS = Object.freeze({ work_phone: "work phone", street: "street", city: "city", state: "state", zip: "ZIP" });

const clean = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const removedPhones = (c) => new Set((c?.removed_contacts || []).filter((r) => r.kind === "phone").map((r) => r.value));

export function workPhone(customer) {
  const gone = removedPhones(customer);
  const work = (customer?.phones || []).filter((p) => p.label === "work" && !gone.has(p.value));
  return work.length ? work[work.length - 1].value : null;
}

export function contactFields(customer, leadPhone = null) {
  const a = primaryAddress(customer);
  const work = workPhone(customer);
  const gone = removedPhones(customer);
  const mobile = normalizePhone(String(leadPhone || ""));
  const other = (customer?.phones || []).filter((p) => !gone.has(p.value) && p.value !== work && p.value !== mobile
    && (p.label === "home" || p.label === "other")).map((p) => ({ value: p.value, label: p.label }));
  return { work_phone: work, street: a?.line1 || null, city: a?.city || null, state: a?.state || null, zip: a?.zip || null,
    other_phones: other };
}

export function parseContactField(field, raw) {
  const s = clean(raw, field === "street" ? 120 : 60);
  if (!s) return { value: null };
  if (field === "work_phone") {
    const d = normalizePhone(s);
    return d && d.length === 10 ? { value: d } : { error: "The work phone needs 10 digits" };
  }
  if (field === "state") return stateCode(s) ? { value: stateCode(s) } : { error: "Pick a US state" };
  if (field === "zip") return zipOk(s) ? { value: s } : { value: s, warning: "The ZIP looks wrong (5 digits or ZIP+4)" };
  return { value: s };
}

export function sameContact(field, a, b) {
  const norm = (v) => (v == null || v === "" ? "" : field === "work_phone" ? normalizePhone(String(v)) || "" : String(v).trim().toLowerCase());
  return norm(a) === norm(b);
}

export async function saveContactFields(customerId, values, { by = null, byName = null, source = "staff", onlyEmpty = false } = {}) {
  const customer = await Customer.findById(customerId).select("phones addresses removed_contacts").lean();
  if (!customer) return [];
  const now = new Date();
  const history = (entry) => ({ at: now, by, by_name: byName, ...entry });
  const current = contactFields(customer);
  const changed = [];

  if (values.work_phone !== undefined && !(onlyEmpty && current.work_phone)) {
    const to = values.work_phone;
    if (!sameContact("work_phone", current.work_phone, to)) {
      if (current.work_phone) {
        await Customer.updateOne({ _id: customerId, "phones.value": current.work_phone }, { $set: { "phones.$.label": "other" } });
      }
      if (to) {
        const has = (customer.phones || []).some((p) => p.value === to);
        if (has) await Customer.updateOne({ _id: customerId, "phones.value": to }, { $set: { "phones.$.label": "work" } });
        else await Customer.updateOne({ _id: customerId }, { $push: { phones: { value: to, label: "work", is_primary: !(customer.phones || []).length,
          source, added_at: now } }, $pull: { removed_contacts: { kind: "phone", value: to } } });
      }
      await Customer.updateOne({ _id: customerId }, { $push: { contact_history: history({ field: "work phone",
        action: to ? (current.work_phone ? "changed" : "added") : "removed", from: current.work_phone, to }) } });
      changed.push({ field: "work_phone", from: current.work_phone, to });
    }
  }

  const addr = {};
  for (const f of ADDRESS_FIELDS) {
    if (values[f] === undefined) continue;
    if (onlyEmpty && current[f]) continue;
    if (sameContact(f, current[f], values[f])) continue;
    addr[f] = values[f];
    changed.push({ field: f, from: current[f], to: values[f] });
  }
  if (Object.keys(addr).length) {
    const key = { street: "line1", city: "city", state: "state", zip: "zip" };
    const main = primaryAddress(customer);
    const next = { street: current.street, city: current.city, state: current.state, zip: current.zip, ...addr };
    const empty = ADDRESS_FIELDS.every((f) => !next[f]);
    const line = (v) => [v.street, v.city, v.state, v.zip].filter(Boolean).join(", ") || null;
    if (main && empty) {
      await Customer.updateOne({ _id: customerId, "addresses._id": main._id }, { $set: { "addresses.$.is_deleted": true,
        "addresses.$.deleted_at": now, "addresses.$.deleted_by": by, "addresses.$.is_primary": false } });
    } else if (main) {
      const $set = Object.fromEntries(Object.entries(addr).map(([f, v]) => [`addresses.$.${key[f]}`, v ?? ""]));
      await Customer.updateOne({ _id: customerId, "addresses._id": main._id }, { $set });
    } else if (!empty) {
      await Customer.updateOne({ _id: customerId }, { $push: { addresses: { label: "home", line1: next.street || "", city: next.city || "",
        state: next.state || "", zip: next.zip || "", is_primary: !liveAddresses(customer).length, added_at: now } } });
    }
    await Customer.updateOne({ _id: customerId }, { $push: { contact_history: history({ field: "address",
      action: empty ? "removed" : main ? "changed" : "added", from: line(current), to: empty ? null : line(next) }) } });
  }
  if (changed?.length) await syncLeadsFromCustomer(customerId);
  return changed;
}
