import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true },
  user_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, required: true },
  key: { type: String, default: null },
  whose: { type: String, default: null },
  lead_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
  name: { type: String, default: null },
  text: { type: String, default: null },
  by_name: { type: String, default: null },
  href: { type: String, default: null },
  count: { type: Number, default: undefined },
  at: { type: Date, default: Date.now },
  read_at: { type: Date, default: null },
  cleared_at: { type: Date, default: null },
}, { timestamps: false });

notificationSchema.index({ user_id: 1, cleared_at: 1, at: -1 });
notificationSchema.index({ dealer_id: 1, at: -1 });

export default mongoose.models.Notification || mongoose.model('Notification', notificationSchema);
