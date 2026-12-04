import mongoose from 'mongoose';

const formDetailsSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true },
  customer_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true },
  lead_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
  values: { type: Object, default: {} },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  by_name: { type: String, default: null },
}, { timestamps: true, minimize: false });
formDetailsSchema.index({ dealer_id: 1, customer_id: 1, lead_id: 1 }, { unique: true });

export default mongoose.models.FormDetails || mongoose.model('FormDetails', formDetailsSchema);
