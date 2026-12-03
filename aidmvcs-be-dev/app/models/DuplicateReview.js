import mongoose from 'mongoose';

const duplicateReviewSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true },
  kind: { type: String, enum: ['customer', 'lead'], default: 'customer' },
  pair: { type: String, required: true },
  customer_ids: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  lead_ids: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  batch: { type: String, default: null },
  decision: { type: String, enum: ['not_duplicate'], required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  by_name: { type: String, default: null },
  at: { type: Date, default: Date.now },
  reversed_at: { type: Date, default: null },
  reversed_by_name: { type: String, default: null },
}, { timestamps: false });

duplicateReviewSchema.index({ dealer_id: 1, pair: 1 }, { unique: true });

export default mongoose.models.DuplicateReview || mongoose.model('DuplicateReview', duplicateReviewSchema);
