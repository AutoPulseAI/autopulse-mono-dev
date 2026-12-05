import mongoose from 'mongoose';

const fieldSchema = new mongoose.Schema({
  id: String, kind: String, pdf_field: String, label: String, source: { type: String, default: null },
  page: Number, x: Number, y: Number, w: Number, h: Number, size: Number,
  field_type: { type: String, default: 'text' },
  context: { type: String, default: 'buyer' },
  fill_policy: { type: String, default: null },
  confidence: { type: Number, default: null },
  bbox: { type: [Number], default: undefined },
  corrected: { type: Boolean, default: false },
  rot: { type: Number, default: 0 },
  comb: { type: Number, default: undefined },
  found_by: { type: String, default: null },
  ai_source: { type: String, default: undefined },
  section: { type: String, default: undefined },
  option: { type: String, default: undefined },
  pdf_option: { type: String, default: undefined },
  group: { type: String, default: undefined },
  text: { type: String, default: undefined },
  bold: { type: Boolean, default: undefined },
  font_size: { type: Number, default: undefined },
  proof_fixed: { type: Boolean, default: undefined },
  proof_issue: { type: String, default: undefined },
  cells: { type: [[Number]], default: undefined },
  cleared_field: { type: String, default: undefined },
  multiline: { type: Boolean, default: undefined },
}, { _id: false });

const versionSchema = new mongoose.Schema({
  version: { type: Number, required: true },
  source_file_id: { type: mongoose.Schema.Types.ObjectId, default: null },
  source_filename: { type: String, default: null },
  fillable: { type: Boolean, default: false },
  pages: { type: Number, default: 0 },
  fields: { type: [fieldSchema], default: [] },
  fingerprint: { sha256: String, text_hash: String, page_sizes: String, field_names: String },
  reused_from: { template_id: mongoose.Schema.Types.ObjectId, version: Number, dealer_id: String },
  corrected_at: { type: Date, default: null },
  proof: { type: mongoose.Schema.Types.Mixed, default: undefined },
  created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  created_by_name: { type: String, default: null },
  created_at: { type: Date, default: Date.now },
}, { _id: false, strict: false });

const historySchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  by_name: { type: String, default: null },
  action: { type: String, required: true },
  detail: { type: String, default: null },
}, { _id: false });

const formTemplateSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true, index: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, default: 'Other' },
  active: { type: Boolean, default: true },
  current_version: { type: Number, default: 1 },
  versions: { type: [versionSchema], default: [] },
  history: { type: [historySchema], default: [] },
  standard_key: { type: String, default: null },
  deleted_at: { type: Date, default: null },
  ai_reread_at: { type: Date, default: null },
  ai_reread_error: { type: String, default: null },
  deleted_by_name: { type: String, default: null },
}, { timestamps: true, strict: false });
formTemplateSchema.index({ 'versions.fingerprint.sha256': 1 });
formTemplateSchema.index({ 'versions.fingerprint.text_hash': 1 });

export default mongoose.models.FormTemplate || mongoose.model('FormTemplate', formTemplateSchema);
