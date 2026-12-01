const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../middleware/auth.middleware');
const {
  listUsersWithStats,
  getUserDetail,
  getUserMeals
} = require('../services/admin.service');
const {
  sendAdminNotification,
  runDailyMealReminders,
  getRecentAdminBroadcasts,
  getVapidConfig
} = require('../services/notification.service');

// Strictly restrict every route in this router to the admin user
router.use(requireAuth, requireAdmin);

/**
 * GET /api/admin/users
 * List all registered users with search, sort, pagination, streak, meals count,
 * last login / active timestamps, and AI model request statistics.
 */
router.get('/users', async (req, res) => {
  try {
    const { search, sort, page, limit } = req.query;
    const data = await listUsersWithStats({ search, sort, page, limit });

    res.json({
      success: true,
      data
    });
  } catch (error) {
    console.error('Admin list users error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת רשימת המשתמשים.'
    });
  }
});

/**
 * GET /api/admin/users/:id
 * Get complete details for a single user: profile, streaks, login info,
 * AI model usage breakdown + recent AI logs, and paginated meals.
 */
router.get('/users/:id', async (req, res) => {
  try {
    const { mealsPage, mealsLimit, date } = req.query;
    const data = await getUserDetail(req.params.id, { mealsPage, mealsLimit, date });

    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'המשתמש לא נמצא.'
      });
    }

    res.json({
      success: true,
      data
    });
  } catch (error) {
    console.error('Admin get user detail error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת פרטי המשתמש.'
    });
  }
});

/**
 * GET /api/admin/users/:id/meals
 * Paginated meals list for a specific user, with optional date filter (YYYY-MM-DD).
 */
router.get('/users/:id/meals', async (req, res) => {
  try {
    const { page, limit, date } = req.query;
    const data = await getUserMeals(req.params.id, { page, limit, date });

    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'המשתמש לא נמצא.'
      });
    }

    res.json({
      success: true,
      data
    });
  } catch (error) {
    console.error('Admin get user meals error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת ארוחות המשתמש.'
    });
  }
});

/**
 * POST /api/admin/notifications/send
 * Send a custom in-app + Web Push notification to all users, users with no meals today, or a single user.
 */
router.post('/notifications/send', async (req, res) => {
  try {
    const { audience = 'all', target_user_id, title, body, action_url } = req.body || {};
    const validAudiences = ['all', 'no_meals_today', 'single'];
    if (!validAudiences.includes(audience)) {
      return res.status(400).json({
        success: false,
        message: 'קהל יעד לא תקין. הערכים המותרים: all, no_meals_today, single.'
      });
    }

    const result = await sendAdminNotification({
      adminUserId: req.user._id,
      audience,
      targetUserId: target_user_id || null,
      title,
      body,
      actionUrl: action_url || '/dashboard'
    });

    res.status(201).json({
      success: true,
      message: `ההתראה נשלחה ל-${result.recipients_count} משתמשים!`,
      data: result
    });
  } catch (error) {
    if (error.message === 'MISSING_CONTENT') {
      return res.status(400).json({
        success: false,
        message: 'נדרשת כותרת ותוכן להתראה.'
      });
    }
    if (error.message === 'INVALID_TARGET_USER' || error.message === 'TARGET_USER_NOT_FOUND') {
      return res.status(404).json({
        success: false,
        message: 'משתמש היעד לא נמצא.'
      });
    }
    console.error('Admin send notification error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בשליחת ההתראה.'
    });
  }
});

/**
 * POST /api/admin/notifications/trigger-reminders
 * Manually trigger the smart daily meal reminder batch (skips users who already logged a meal today).
 */
router.post('/notifications/trigger-reminders', async (req, res) => {
  try {
    const force = req.body?.force !== false;
    const summary = await runDailyMealReminders({ force });

    res.json({
      success: true,
      message: `נשלחו ${summary.reminded_users} תזכורות ארוחה חכמות!`,
      data: summary
    });
  } catch (error) {
    console.error('Admin trigger reminders error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בהפעלת תזכורות הארוחות.'
    });
  }
});

/**
 * GET /api/admin/notifications/history
 * List recent admin broadcasts and reminder batches with recipient and read counts.
 */
router.get('/notifications/history', async (req, res) => {
  try {
    const history = await getRecentAdminBroadcasts(req.query.limit);
    res.json({
      success: true,
      data: {
        history,
        push_configured: getVapidConfig().configured
      }
    });
  } catch (error) {
    console.error('Admin notification history error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת היסטוריית ההתראות.'
    });
  }
});

module.exports = router;
