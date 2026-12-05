import mongoose from "mongoose";
import { joinName, splitFullName } from "../lib/personName.js";

const customerEmailSchema = new mongoose.Schema(
  {
    value: { type: String, required: true, trim: true, lowercase: true },
    is_primary: { type: Boolean, default: false },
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

    migration_batch: { type: String, default: null },

    merged_into: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
    },
    merge_history: { type: [mergeHistorySchema], default: [] },

    ssn_enc: { type: String, select: false, default: undefined },
    ssn_last4: { type: String, default: undefined },
    co_buyer_ssn_enc: { type: String, select: false, default: undefined },
    co_buyer_ssn_last4: { type: String, default: undefined },
    addresses: {
      type: [new mongoose.Schema({
        label: { type: String, enum: ["home", "work", "billing", "other"], default: "home" },
        line1: { type: String, trim: true }, line2: { type: String, trim: true }, city: { type: String, trim: true },
        state: { type: String, trim: true }, zip: { type: String, trim: true },
        county: { type: String, trim: true },
        is_primary: { type: Boolean, default: false }, added_at: { type: Date, default: Date.now },
        is_deleted: { type: Boolean, default: undefined }, deleted_at: { type: Date, default: undefined },
        deleted_by: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: undefined },
      })],
      default: undefined,
    },
    removed_contacts: {
      type: [new mongoose.Schema({ kind: { type: String, enum: ["email", "phone"] }, value: { type: String },
        at: { type: Date }, by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        entry: { type: mongoose.Schema.Types.Mixed, default: undefined } }, { _id: false })],
      default: undefined,
    },
    contact_history: {
      type: [new mongoose.Schema({ at: { type: Date }, by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        by_name: { type: String }, field: { type: String }, action: { type: String },
        from: { type: mongoose.Schema.Types.Mixed }, to: { type: mongoose.Schema.Types.Mixed } }, { _id: false })],
      default: undefined,
    },

    extra: { type: mongoose.Schema.Types.Mixed, default: {} },
    ownership_overrides: {
      type: [{ vin: String, owns: Boolean, at: Date, by: String, by_name: String, note: String, _id: false }],
      default: undefined,
    },
    tier: { type: String, enum: ["platinum", "gold", "silver", "bronze"], default: undefined },
    details: {
      title: { type: String, default: undefined }, nickname: { type: String, default: undefined },
      gender: { type: String, default: undefined }, marital_status: { type: String, default: undefined },
      birthday: { type: String, default: undefined }, anniversary: { type: String, default: undefined },
      spouse_name: { type: String, default: undefined }, note: { type: String, default: undefined },
      co_buyer_name: { type: String, default: undefined }, co_buyer_phone: { type: String, default: undefined },
      co_buyer_email: { type: String, default: undefined }, co_buyer_address: { type: String, default: undefined },
      co_buyer_city: { type: String, default: undefined }, co_buyer_state: { type: String, default: undefined },
      co_buyer_zip: { type: String, default: undefined }, co_buyer_other_phone: { type: String, default: undefined },
      co_buyer_county: { type: String, default: undefined }, co_buyer_birthday: { type: String, default: undefined },
      dl_number: { type: String, default: undefined }, dl_state: { type: String, default: undefined },
      co_buyer_dl_number: { type: String, default: undefined }, co_buyer_dl_state: { type: String, default: undefined },
    },
  },
  { timestamps: true }
);

customerSchema.index({ dealer_id: 1, "emails.value": 1 });
customerSchema.index({ dealer_id: 1, "phones.value": 1 });
customerSchema.index({ dealer_id: 1, last_name: 1, first_name: 1 });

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
customerSchema.index(CUSTOMER_MAPPING_INDEX.key, {
  ...CUSTOMER_MAPPING_INDEX.options,
  _autoIndex: false,
});

const Customer =
  mongoose.models.Customer || mongoose.model("Customer", customerSchema);

export default Customer;
