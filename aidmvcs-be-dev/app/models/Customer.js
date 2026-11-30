import mongoose from "mongoose";
import { joinName, splitFullName } from "../lib/personName.js";

const customerEmailSchema = new mongoose.Schema(
  {
    value: { type: String, required: true, trim: true, lowercase: true },
    is_primary: { type: Boolean, default: false },
    // SOW H (G-061): mobile / home / work / other, set by staff.
    label: { type: String, enum: ["mobile", "home", "work", "other"], default: undefined },
    source: { type: String },
    first_seen_lead_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lead",
    },
    added_at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const customerPhoneSchema = new mongoose.Schema(
  {
    value: { type: String, required: true, trim: true },
    is_primary: { type: Boolean, default: false },
    // SOW H (G-061): mobile / home / work / other, set by staff.
    label: { type: String, enum: ["mobile", "home", "work", "other"], default: undefined },
    source: { type: String },
    sms_opt_in: { type: Boolean },
    first_seen_lead_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Lead",
    },
    added_at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const mergeHistorySchema = new mongoose.Schema(
  {
    merged_customer_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
    },
    replaced: { type: mongoose.Schema.Types.Mixed, default: undefined }, // merge review: what the picked fields replaced (Undo)
    merged_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
    merged_at: { type: Date, default: Date.now },
    reason: { type: String },
    reversed_at: { type: Date },
    reversed_by: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },
  },
  { _id: false }
);

const assignmentHistorySchema = new mongoose.Schema(
  {
    assigned_to: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Denormalized name snapshots so the Recent Activity feed can render
    // "Assigned to X by Y" without re-populating/re-resolving Users that may
    // since have been renamed or removed.
    assigned_to_name: { type: String, default: null },
    assigned_by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    assigned_by_name: { type: String, default: null },
    assigned_at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const customerSchema = new mongoose.Schema(
  {
    dealer_id: { type: String, required: true },
    name: { type: String },
    // The name in parts (19 Nov 2026), as the DMS, ADF leads and dealership forms keep it; `name` stays the full name.
    // name_parts_from: guess | adf | dms | staff - a weaker source never overwrites a stronger one (app/lib/personName.js).
    first_name: { type: String, trim: true, default: undefined },
    middle_name: { type: String, trim: true, default: undefined },
    last_name: { type: String, trim: true, default: undefined },
    suffix: { type: String, trim: true, default: undefined },
    name_parts_from: { type: String, enum: ["guess", "adf", "dms", "staff"], default: undefined },
    emails: { type: [customerEmailSchema], default: [] },
    phones: { type: [customerPhoneSchema], default: [] },
    followup_preference: { type: String },
    preferred_communication_mode: { type: String },
    preferred_communication_mode_selected: { type: Boolean, default: false },
    user_language: { type: String },
    dealervault_upload: { type: Boolean, default: false },
    inbound_lead: { type: Boolean, default: false },
    manual_entry: { type: Boolean, default: false },
    assigned_to: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    assignment_history: { type: [assignmentHistorySchema], default: [] },

    // Set by scripts/backfill-customers-for-orphaned-leads.js only when this
    // Customer was newly created (not matched to an existing one) by that
    // run, so it can be traced back to the run that created it (e.g.
    // `migration_20260829_213045`).
    migration_batch: { type: String, default: null },

    merged_into: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
    },
    merge_history: { type: [mergeHistorySchema], default: [] },

    // SOW Deliverable H (G-061): contact details staff edit. Postal addresses; contacts staff removed (a later lead
    // or import never adds them back - "a stale import cannot undo a confirmed correction"); and the history of every
    // contact change (who, when, what). See app/api/customers/[id]/contacts.
    addresses: {
      type: [new mongoose.Schema({
        label: { type: String, enum: ["home", "work", "billing", "other"], default: "home" },
        line1: { type: String, trim: true }, line2: { type: String, trim: true }, city: { type: String, trim: true },
        state: { type: String, trim: true }, zip: { type: String, trim: true },
        // PulseLoop360 profile (Betsy's mock-up, 29 Nov 2026) shows the county beside the address.
        county: { type: String, trim: true },
        is_primary: { type: Boolean, default: false }, added_at: { type: Date, default: Date.now },
        // Soft delete (the user, 29 Nov 2026: "Always soft delete"): a removed address is kept, flagged, and can be
        // put back. Readers use liveAddresses() (app/lib/customerAddresses.js).
        is_deleted: { type: Boolean, default: undefined }, deleted_at: { type: Date, default: undefined },
        deleted_by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: undefined },
      })],
      default: undefined,
    },
    removed_contacts: {
      type: [new mongoose.Schema({ kind: { type: String, enum: ["email", "phone"] }, value: { type: String },
        at: { type: Date }, by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        // Soft delete (29 Nov 2026): the removed phone / email as it was (label, main, SMS opt-in), so it can be put back.
        entry: { type: mongoose.Schema.Types.Mixed, default: undefined } }, { _id: false })],
      default: undefined,
    },
    contact_history: {
      type: [new mongoose.Schema({ at: { type: Date }, by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        by_name: { type: String }, field: { type: String }, action: { type: String },
        from: { type: mongoose.Schema.Types.Mixed }, to: { type: mongoose.Schema.Types.Mixed } }, { _id: false })],
      default: undefined,
    },

    // Catch-all for fields from external sources (e.g. DealerTrack DMS
    // imports) that aren't modeled here yet, so unmapped data is preserved
    // instead of silently dropped by strict-mode schema validation.
    extra: { type: mongoose.Schema.Types.Mixed, default: {} },
    // Details staff type in on the profile (13 Nov 2026 meeting 10.14, BB's VinSolutions "Edit customer"): title,
    // nickname, gender, married, birthday, anniversary, spouse, a customer note. The DMS's own values are shown
    // beside them (app/lib/dmsProfile.js); nothing here is filled into forms automatically.
    // Ownership confirmed by the customer (the AI's ownership check) or marked by staff; the DMS feed can't undo it
    // with an older record (SOW G-085, app/lib/ownership.js).
    ownership_overrides: {
      type: [{ vin: String, owns: Boolean, at: Date, by: String, by_name: String, note: String, _id: false }],
      default: undefined,
    },
    // Customer tier badge on the PulseLoop360 profile (Betsy's mock-up, 29 Nov 2026: "PLATINUM"). Set by staff; no
    // automatic rule yet. Empty = no badge.
    tier: { type: String, enum: ["platinum", "gold", "silver", "bronze"], default: undefined },
    details: {
      title: { type: String, default: undefined }, nickname: { type: String, default: undefined },
      gender: { type: String, default: undefined }, marital_status: { type: String, default: undefined },
      birthday: { type: String, default: undefined }, anniversary: { type: String, default: undefined },
      spouse_name: { type: String, default: undefined }, note: { type: String, default: undefined },
    },
  },
  { timestamps: true }
);

customerSchema.index({ dealer_id: 1, "emails.value": 1 });
customerSchema.index({ dealer_id: 1, "phones.value": 1 });
// Looking a customer up by last name (customer list "Last name" search).
customerSchema.index({ dealer_id: 1, last_name: 1, first_name: 1 });

// Every saved customer has its name in parts: given parts make the full name when it has none; a full name with no
// parts (or only guessed ones) is split. Paths that use updateOne set the parts themselves.
customerSchema.pre("save", function nameParts() {
  const hasParts = Boolean(this.first_name || this.last_name);
  if (hasParts && !this.name) this.name = joinName(this);
  if (!this.name) return;
  if (!hasParts || (this.isModified("name") && !this.isModified("last_name") && !this.isModified("first_name")
    && (this.name_parts_from || "guess") === "guess")) {
    const p = splitFullName(this.name);
    for (const f of ["first_name", "middle_name", "last_name", "suffix"]) this.set(f, p[f] || undefined);
    this.name_parts_from = "guess";
  }
});

export const CUSTOMER_MAPPING_INDEX = {
  key: { dealer_id: 1, "extra.dealervault.customer_numbers": 1 },
  options: {
    name: "dealervault_customer_number_unique",
    unique: true,
    partialFilterExpression: { "extra.dealervault.customer_numbers": { $type: "string" } },
  },
};
// Deploy this new unique index explicitly after checking existing data. The
// existing Customer indexes retain normal application auto-index behavior.
customerSchema.index(CUSTOMER_MAPPING_INDEX.key, {
  ...CUSTOMER_MAPPING_INDEX.options,
  _autoIndex: false,
});

const Customer =
  mongoose.models.Customer || mongoose.model("Customer", customerSchema);

export default Customer;
