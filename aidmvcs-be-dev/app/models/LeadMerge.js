import mongoose from 'mongoose';

const leadMergeSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true },
  keep_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
  drop_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', required: true },
  keep_name: { type: String, default: null },
  drop_name: { type: String, default: null },
  customer_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  department: { type: String, default: null },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  by_name: { type: String, default: null },
  at: { type: Date, default: Date.now },
  moved: { type: mongoose.Schema.Types.Mixed, default: {} },
  ai_before: { type: mongoose.Schema.Types.Mixed, default: {} },
  undone_at: { type: Date, default: null },
  undone_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  undone_by_name: { type: String, default: null },
}, { timestamps: false });

leadMergeSchema.index({ dealer_id: 1, at: -1 });
leadMergeSchema.index({ drop_id: 1, undone_at: 1 });

export default mongoose.models.LeadMerge || mongoose.model('LeadMerge', leadMergeSchema);
