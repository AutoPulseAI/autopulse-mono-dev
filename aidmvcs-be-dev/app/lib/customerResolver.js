import Customer from "../models/Customer.js";
import { survivorOf } from "./customerFamily.js";
import { cleanPart, joinName } from "./personName.js";

const EMAIL_SENTINEL_VALUES = new Set([
  "na",
  "n/a",
  "null",
  "undefined",
  "none",
  "unknown",
]);

export function normalizeEmail(value) {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!normalized || EMAIL_SENTINEL_VALUES.has(normalized)) return null;
  return normalized;
}

export function isEmailSentinel(value) {
  if (typeof value !== "string") return false;
  return EMAIL_SENTINEL_VALUES.has(value.trim().toLowerCase());
}

export function normalizePhone(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;

  const input = String(value).trim();
  if (!input) return null;

  let digits = input.replace(/\D/g, "");
  if (!digits) return null;

  if (digits.length === 11 && digits.startsWith("1")) {
    digits = digits.slice(1);
  }

  return digits;
}

function hasValue(value) {
  return value !== null && value !== undefined && value !== "";
}

function hasDealerVaultOrigin(customer) {
  const customerNumbers = customer?.extra?.dealervault?.customer_numbers;
  return customer?.dealervault_upload === true
    || (Array.isArray(customerNumbers) ? customerNumbers.length > 0 : typeof customerNumbers === "string");
}

export function identityConfirmed(customer) {
  return (customer?.merge_history || []).some((h) => h && !h.reversed_at);
}

export function autoLinkAllowed(customer) {
  return !hasDealerVaultOrigin(customer) || identityConfirmed(customer);
}

function sameCustomer(first, second) {
  return first && second && String(first._id) === String(second._id);
}

async function keptCustomer(customer, dealerId) {
  if (!customer?.merged_into) return customer;
  return Customer.findOne({ _id: await survivorOf(customer._id, dealerId), dealer_id: String(dealerId) });
}

async function contactCandidates(dealerId, field, value) {
  if (!value) return { usable: null, heldBack: [] };
  const found = await Customer.find({ dealer_id: String(dealerId), [field]: value }).sort({ createdAt: 1 }).limit(20);
  const seen = new Set();
  const kept = [];
  for (const c of found || []) {
    const k = await keptCustomer(c, dealerId);
    if (k && !seen.has(String(k._id))) { seen.add(String(k._id)); kept.push(k); }
  }
  return { usable: kept.find(autoLinkAllowed) || null, heldBack: kept.filter((c) => !autoLinkAllowed(c)) };
}

export async function findContactMatches(dealerId, email, phone) {
  const [byEmail, byPhone] = await Promise.all([
    contactCandidates(dealerId, "emails.value", email),
    contactCandidates(dealerId, "phones.value", phone),
  ]);
  return { emailCustomer: byEmail.usable, phoneCustomer: byPhone.usable,
    heldBack: [...byEmail.heldBack, ...byPhone.heldBack] };
}

function selectInboundCustomer(emailCustomer, phoneCustomer) {
  if (emailCustomer && phoneCustomer && !sameCustomer(emailCustomer, phoneCustomer)) {
    return { customer: null, conflict: true };
  }
  return { customer: emailCustomer || phoneCustomer || null, conflict: false };
}

async function pushIfMissing(customerId, arrayField, matchValue, entry) {
  const result = await Customer.updateOne(
    {
      _id: customerId,
      [`${arrayField}.value`]: { $ne: matchValue },
      removed_contacts: { $not: { $elemMatch: { kind: arrayField === "emails" ? "email" : "phone", value: matchValue } } },
    },
    { $push: { [arrayField]: entry } }
  );

  return result.matchedCount === 1 && result.modifiedCount === 1;
}

async function appendEmailIfMissing(customerId, normalizedEmail, source) {
  if (!normalizedEmail) return false;

  return pushIfMissing(customerId, "emails", normalizedEmail, {
    value: normalizedEmail,
    is_primary: false,
    source,
    added_at: new Date(),
  });
}

async function appendPhoneIfMissing(customerId, normalizedPhone, source, smsOptIn) {
  if (!normalizedPhone) return false;

  const phone = {
    value: normalizedPhone,
    is_primary: false,
    source,
    added_at: new Date(),
  };
  if (smsOptIn !== undefined && smsOptIn !== null) {
    phone.sms_opt_in = smsOptIn;
  }

  const introduced = await pushIfMissing(customerId, "phones", normalizedPhone, phone);

  if (!introduced && smsOptIn === true) {
    await Customer.updateOne(
      {
        _id: customerId,
        phones: { $elemMatch: { value: normalizedPhone, sms_opt_in: { $ne: true } } },
      },
      { $set: { "phones.$.sms_opt_in": true } }
    );
  }

  return introduced;
}

async function enrichCustomer(customer, { email, phone, source, smsOptIn }) {
  const introducedEmails = [];
  const introducedPhones = [];

  await Customer.updateOne(
    { _id: customer._id },
    { $set: { inbound_lead: true } }
  );

  if (await appendEmailIfMissing(customer._id, email, source)) {
    introducedEmails.push(email);
  }
  if (await appendPhoneIfMissing(customer._id, phone, source, smsOptIn)) {
    introducedPhones.push(phone);
  }

  return {
    customerId: customer._id,
    assignedTo: customer.assigned_to || null,
    introducedEmails,
    introducedPhones,
    resolutionSucceeded: true,
    created: false,
  };
}

function adfParts(nameParts) {
  if (!nameParts) return null;
  const parts = { first_name: cleanPart(nameParts.first), middle_name: cleanPart(nameParts.middle),
    last_name: cleanPart(nameParts.last) };
  return parts.first_name || parts.last_name ? parts : null;
}

async function fillAdfParts(customerId, name, nameParts) {
  const parts = adfParts(nameParts);
  if (!parts || !customerId) return;
  const full = joinName(parts) || cleanPart(name);
  const exact = new RegExp(`^\\s*${full.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  try {
    await Customer.updateOne({ _id: customerId, name: exact, name_parts_from: { $in: [null, "guess"] } },
      { $set: { ...parts, name_parts_from: "adf" } });
  } catch {  }
}

async function createCustomer({ dealerId, name, nameParts, normalizedEmail, normalizedPhone, source, smsOptIn }) {
  const customer = new Customer({
    dealer_id: String(dealerId),
    name,
    ...(adfParts(nameParts) ? { ...adfParts(nameParts), name_parts_from: "adf" } : {}),
    dealervault_upload: false,
    inbound_lead: true,
    emails: normalizedEmail
      ? [{
          value: normalizedEmail,
          is_primary: true,
          source,
          added_at: new Date(),
        }]
      : [],
    phones: normalizedPhone
      ? [{
          value: normalizedPhone,
          is_primary: !normalizedEmail,
          ...(smsOptIn !== undefined && smsOptIn !== null ? { sms_opt_in: smsOptIn } : {}),
          source,
          added_at: new Date(),
        }]
      : [],
  });

  return customer.save();
}

export async function resolveCustomerForLead({
  dealerId,
  name,
  nameParts,
  email,
  phone,
  source,
  leadId,
  smsOptIn,
}) {
  if (!hasValue(dealerId)) {
    throw new Error("dealerId is required for customer resolution");
  }
  if (!leadId) {
    throw new Error("leadId is required for customer resolution");
  }

  const normalizedEmail = normalizeEmail(email);
  const normalizedPhone = normalizePhone(phone);
  if (!normalizedEmail && !normalizedPhone) {
    const saved = await createCustomer({ dealerId, name, nameParts, normalizedEmail: null, normalizedPhone: null, source, smsOptIn });
    return { customerId: saved._id, assignedTo: null, introducedEmails: [], introducedPhones: [], resolutionSucceeded: true, created: true };
  }

  const { emailCustomer, phoneCustomer, heldBack } = await findContactMatches(
    dealerId,
    normalizedEmail,
    normalizedPhone
  );
  const initialMatch = selectInboundCustomer(emailCustomer, phoneCustomer);

  if (initialMatch.conflict) {
    console.warn("Customer identity conflict; lead linked to the phone's customer", {
      dealer_id: String(dealerId),
      lead_id: String(leadId),
      email_customer_id: String(emailCustomer._id),
      phone_customer_id: String(phoneCustomer._id),
    });
    await fillAdfParts(phoneCustomer._id, name, nameParts);
    return enrichCustomer(phoneCustomer, { email: normalizedEmail, phone: normalizedPhone, source, smsOptIn });
  }

  const existingCustomer = initialMatch.customer;
  if (existingCustomer) {
    await fillAdfParts(existingCustomer._id, name, nameParts);
    return enrichCustomer(existingCustomer, {
      email: normalizedEmail,
      phone: normalizedPhone,
      source,
      smsOptIn,
    });
  }

  const recheckedMatches = await findContactMatches(dealerId, normalizedEmail, normalizedPhone);
  const rechecked = selectInboundCustomer(recheckedMatches.emailCustomer, recheckedMatches.phoneCustomer);
  const recheckedCustomer = rechecked.conflict ? recheckedMatches.phoneCustomer : rechecked.customer;
  if (recheckedCustomer) {
    await fillAdfParts(recheckedCustomer._id, name, nameParts);
    return enrichCustomer(recheckedCustomer, {
      email: normalizedEmail,
      phone: normalizedPhone,
      source,
      smsOptIn,
    });
  }

  const savedCustomer = await createCustomer({ dealerId, name, nameParts, normalizedEmail, normalizedPhone, source, smsOptIn });
  if (heldBack.length) {
    console.info("Lead not joined to a DealerVault customer until a manager confirms the match", {
      dealer_id: String(dealerId), lead_id: String(leadId), new_customer_id: String(savedCustomer._id),
      possible_match_ids: [...new Set(heldBack.map((c) => String(c._id)))],
    });
  }
  return {
    ...(heldBack.length ? { possibleMatchIds: [...new Set(heldBack.map((c) => String(c._id)))] } : {}),
    customerId: savedCustomer._id,
    assignedTo: null,
    introducedEmails: normalizedEmail ? [normalizedEmail] : [],
    introducedPhones: normalizedPhone ? [normalizedPhone] : [],
    resolutionSucceeded: true,
    created: true,
  };
}

async function chosenCustomer(lead, choice, { source, smsOptIn }) {
  const fields = { email: normalizeEmail(lead.email), phone: normalizePhone(lead.phone), source: source || lead.source, smsOptIn };
  if (choice !== "new" && /^[a-f0-9]{24}$/i.test(String(choice))) {
    const found = await Customer.findOne({ _id: String(choice), dealer_id: String(lead.dealer_id) });
    const kept = found ? await keptCustomer(found, lead.dealer_id) : null;
    if (kept) return enrichCustomer(kept, fields);
  }
  const nameParts = lead.first_name || lead.last_name ? { first: lead.first_name, middle: lead.middle_name, last: lead.last_name } : null;
  const saved = await createCustomer({ dealerId: lead.dealer_id, name: lead.name, nameParts, normalizedEmail: fields.email,
    normalizedPhone: fields.phone, source: fields.source, smsOptIn });
  return { customerId: saved._id, assignedTo: null, introducedEmails: fields.email ? [fields.email] : [],
    introducedPhones: fields.phone ? [fields.phone] : [], resolutionSucceeded: true, created: true };
}

export async function linkCustomerToLead(savedLead, { source, smsOptIn, choice, quiet } = {}) {
  let customerResolution;
  try {
    customerResolution = choice ? await chosenCustomer(savedLead, choice, { source, smsOptIn }) : await resolveCustomerForLead({
      dealerId: savedLead.dealer_id,
      name: savedLead.name,
      nameParts: savedLead.first_name || savedLead.last_name
        ? { first: savedLead.first_name, middle: savedLead.middle_name, last: savedLead.last_name } : null,
      email: savedLead.email,
      phone: savedLead.phone,
      source: source || savedLead.source,
      leadId: savedLead._id,
      smsOptIn,
    });
  } catch (customerError) {
    console.error(`Customer resolution failed for lead ${savedLead._id}:`, customerError);
    return;
  }

  if (!customerResolution.customerId) return customerResolution;

  try {
    savedLead.customer_id = customerResolution.customerId;
    savedLead.assigned_to = customerResolution.assignedTo || savedLead.assigned_to || null;
    await savedLead.save();
  } catch (linkError) {
    console.error(`Failed to set customer_id on lead ${savedLead._id}:`, linkError);
  }

  if (customerResolution.resolutionSucceeded) {
    try {
      await finalizeCustomerIdentity({
        ...customerResolution,
        leadId: savedLead._id,
      });
    } catch (finalizationError) {
      console.error(`Customer identity finalization failed for lead ${savedLead._id}:`, finalizationError);
    }
  }

  if (!quiet) await import('./leadDuplicates.js').then((m) => m.noteNewDuplicate(savedLead)).catch(() => null);
  return customerResolution;
}

export async function finalizeCustomerIdentity({
  customerId,
  introducedEmails = [],
  introducedPhones = [],
  leadId,
}) {
  if (!customerId || !leadId) return;

  await Promise.all([
    ...introducedEmails.map((normalizedEmail) =>
      Customer.updateOne(
        {
          _id: customerId,
          emails: {
            $elemMatch: {
              value: normalizedEmail,
              first_seen_lead_id: { $exists: false },
            },
          },
        },
        { $set: { "emails.$.first_seen_lead_id": leadId } }
      )
    ),
    ...introducedPhones.map((normalizedPhone) =>
      Customer.updateOne(
        {
          _id: customerId,
          phones: {
            $elemMatch: {
              value: normalizedPhone,
              first_seen_lead_id: { $exists: false },
            },
          },
        },
        { $set: { "phones.$.first_seen_lead_id": leadId } }
      )
    ),
  ]);
}
