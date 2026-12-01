const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'orelz16@gmail.com').trim().toLowerCase();
const ACTIVE_THROTTLE_MS = 5 * 60 * 1000; // 5 minutes

function isAdminEmail(email) {
  return typeof email === 'string' && email.trim().toLowerCase() === ADMIN_EMAIL;
}

/**
 * JWT authentication middleware.
 * Extracts the Bearer token from the Authorization header,
 * verifies it, and attaches the user object to req.user.
 */
async function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'נדרשת הזדהות. אנא התחבר מחדש.'
      });
    }

    const token = authHeader.split(' ')[1];

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'טוקן לא תקין.'
      });
    }

    const secret = process.env.JWT_SECRET || 'caloritrack-default-jwt-secret-change-in-production';
    const decoded = jwt.verify(token, secret);

    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'המשתמש לא נמצא. אנא התחבר מחדש.'
      });
    }

    // Track last_active_at non-blockingly (throttled to every 5 minutes) when DB is connected
    if (mongoose.connection.readyState === 1 && user._id) {
      const now = Date.now();
      const lastActiveMs = user.last_active_at ? new Date(user.last_active_at).getTime() : 0;
      if (!lastActiveMs || now - lastActiveMs > ACTIVE_THROTTLE_MS) {
        const nowDate = new Date(now);
        user.last_active_at = nowDate;
        User.updateOne({ _id: user._id }, { $set: { last_active_at: nowDate } }).catch(() => {});
      }
    }

    req.user = user;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'פג תוקף ההזדהות. אנא התחבר מחדש.'
      });
    }

    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({
        success: false,
        message: 'טוקן לא תקין.'
      });
    }

    if (error.name === 'CastError') {
      return res.status(401).json({
        success: false,
        message: 'הזדהות ישנה. אנא התחבר מחדש.'
      });
    }

    console.error('Auth middleware error:', error);
    return res.status(500).json({
      success: false,
      message: 'שגיאת שרת פנימית.'
    });
  }
}

/**
 * Admin authorization middleware.
 * Must be used after requireAuth. Restricts access strictly to ADMIN_EMAIL.
 */
function requireAdmin(req, res, next) {
  if (!req.user || !isAdminEmail(req.user.email)) {
    return res.status(403).json({
      success: false,
      message: 'אין לך הרשאת מנהל לצפייה בנתונים אלו.'
    });
  }
  next();
}

module.exports = { requireAuth, requireAdmin, isAdminEmail, ADMIN_EMAIL };
