import mongoose from 'mongoose';

// Who did what, for admin actions (bans, verification, hiding reviews).
const AuditLogSchema = new mongoose.Schema(
  {
    actor_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    action: { type: String, required: true, maxlength: 80 },
    target_type: { type: String, required: true, maxlength: 40 },
    target_id: { type: mongoose.Schema.Types.ObjectId },
    details: { type: mongoose.Schema.Types.Mixed },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ target_id: 1, createdAt: -1 });

export default mongoose.model('AuditLog', AuditLogSchema);
