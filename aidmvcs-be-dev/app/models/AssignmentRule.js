import mongoose from 'mongoose';

const assignmentRuleSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true, index: true },
  name: { type: String, required: true },
  icon: { type: String, default: 'globe' },
  department: { type: String, enum: ['sales', 'service'], default: 'sales' },
  sources: { type: [String], default: ['any'] },
  method: { type: String, enum: ['round_robin', 'least_active', 'weighted', 'previous_owner', 'manual'], default: 'round_robin' },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  groups: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AssignmentGroup' }],
  weights: { type: Object, default: {} },
  given: { type: Object, default: {} },
  last_given: { type: Object, default: {} },
  rr_last: { type: mongoose.Schema.Types.ObjectId, default: null },
  skip_away: { type: Boolean, default: true },
  include_manager: { type: Boolean, default: false },
  reassign_on: { type: Boolean, default: true },
  reassign_days: { type: Number, default: 30, min: 1, max: 60 },
  notify: { type: Boolean, default: true },
  order: { type: Number, default: 0 },
  active: { type: Boolean, default: true },
  is_deleted: { type: Boolean, default: false },
  deleted_at: { type: Date, default: undefined },
  updated_by_name: { type: String, default: null },
}, { timestamps: true });

export default mongoose.models.AssignmentRule || mongoose.model('AssignmentRule', assignmentRuleSchema);
