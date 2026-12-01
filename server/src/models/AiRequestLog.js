const mongoose = require('mongoose');

const AI_REQUEST_TYPES = [
  'meal_image',
  'meal_text',
  'nutrition_label',
  'nutrition_advisor',
  'activity_text',
  'daily_insight'
];

const aiRequestLogSchema = new mongoose.Schema({
  user_id: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  request_type: {
    type: String,
    enum: AI_REQUEST_TYPES,
    required: true
  },
  model: {
    type: String,
    default: 'gemini-2.5-flash'
  },
  status: {
    type: String,
    enum: ['success', 'fallback', 'error'],
    default: 'success'
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: null
  }
}, {
  timestamps: { createdAt: 'created_at', updatedAt: false }
});

aiRequestLogSchema.index({ user_id: 1, created_at: -1 });
aiRequestLogSchema.index({ user_id: 1, request_type: 1 });
aiRequestLogSchema.index({ created_at: -1 });

aiRequestLogSchema.set('toJSON', {
  transform: (doc, ret) => {
    ret.id = ret._id;
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

const AiRequestLog = mongoose.model('AiRequestLog', aiRequestLogSchema);
AiRequestLog.AI_REQUEST_TYPES = AI_REQUEST_TYPES;

module.exports = AiRequestLog;
