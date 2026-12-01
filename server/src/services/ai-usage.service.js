const mongoose = require('mongoose');
const AiRequestLog = require('../models/AiRequestLog');
const { MODEL_NAME } = require('../config/gemini');

const AI_REQUEST_TYPES = AiRequestLog.AI_REQUEST_TYPES;

/**
 * Record an AI model request for analytics & admin visibility.
 * Never throws so user-facing flows are never interrupted by logging issues.
 */
async function logAiRequest({
  userId,
  requestType,
  status = 'success',
  model = MODEL_NAME,
  metadata = null
}) {
  if (!userId || !requestType) return null;

  try {
    // Avoid Mongoose command buffering timeout during disconnected unit tests unless mocked
    const isMocked = AiRequestLog.create !== mongoose.Model.create;
    if (mongoose.connection.readyState !== 1 && !isMocked) {
      return null;
    }

    return await AiRequestLog.create({
      user_id: userId,
      request_type: requestType,
      model: model || MODEL_NAME,
      status,
      metadata
    });
  } catch (err) {
    console.warn('Could not log AI request:', err.message);
    return null;
  }
}

module.exports = {
  logAiRequest,
  AI_REQUEST_TYPES
};
