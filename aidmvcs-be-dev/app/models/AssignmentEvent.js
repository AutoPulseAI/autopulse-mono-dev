import mongoose from 'mongoose';

const assignmentEventSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true },
  lead_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
  lead_name: String,
  kind: { type: String, enum: ['auto', 'escalation', 'move', 'manual_queue', 'undo'] },
  from_id: { type: mongoose.Schema.Types.ObjectId, default: null },
  from_name: String,
  to_id: { type: mongoose.Schema.Types.ObjectId, default: null },
  to_name: String,
  rule_id: { type: mongoose.Schema.Types.ObjectId, default: null },
  rule_name: String,
  method: String,
  why: String,
  batch_id: { type: String, default: null },
  by_name: String,
  at: { type: Date, default: Date.now },
  undone_at: Date,
  undone_by_name: String,
}, { timestamps: false });

assignmentEventSchema.index({ dealer_id: 1, at: -1 });
assignmentEventSchema.index({ dealer_id: 1, batch_id: 1 });

export default mongoose.models.AssignmentEvent || mongoose.model('AssignmentEvent', assignmentEventSchema);
