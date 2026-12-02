import mongoose from "mongoose";

const RoleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    entity: {
      type: String,
      enum: ["admin", "dealer", "vendor"],
      required: true,
    },
    permissions: [{ type: mongoose.Schema.Types.ObjectId, ref: "Permission" }],
    entity_id: { type: mongoose.Schema.Types.ObjectId, ref: "User"},
    job_role: { type: String, default: undefined },
    department: { type: String, enum: ["sales", "service", "parts", null], default: undefined },
    level: { type: String, enum: ["gm", "manager", "bdc", "staff", "service_only", null], default: undefined },
    lead_scope: { type: String, enum: ["own", "department", "all", "none", null], default: undefined },
    personal_for: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: undefined },
    base_role: { type: mongoose.Schema.Types.ObjectId, ref: "Role", default: undefined },
    added: [{ type: mongoose.Schema.Types.ObjectId, ref: "Permission" }],
    removed: [{ type: mongoose.Schema.Types.ObjectId, ref: "Permission" }],
    custom: { type: Boolean, default: undefined },
    defaults_applied: { type: [String], default: undefined },
    merged_into: { type: mongoose.Schema.Types.ObjectId, ref: "Role", default: undefined },
    is_deleted: { type: Boolean, default: false },
    deleted_at: { type: Date, default: undefined },
  },
  { timestamps: true }
);

RoleSchema.index({ name: 1, entity: 1, entity_id: 1 }, { unique: true });

export default mongoose.models.Role || mongoose.model("Role", RoleSchema);