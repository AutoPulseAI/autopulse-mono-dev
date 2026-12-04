import mongoose from 'mongoose';

const assignmentGroupSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true, index: true },
  name: { type: String, required: true },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  is_deleted: { type: Boolean, default: false },
  deleted_at: { type: Date, default: undefined },
}, { timestamps: true });

export default mongoose.models.AssignmentGroup || mongoose.model('AssignmentGroup', assignmentGroupSchema);
