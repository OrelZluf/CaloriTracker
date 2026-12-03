const express = require('express');
const router = express.Router();
const { requireAuth, isAdminEmail } = require('../middleware/auth.middleware');
const User = require('../models/User');
const Notification = require('../models/Notification');
const PushSubscription = require('../models/PushSubscription');
const {
  TIME_RE,
  getVapidConfig,
  savePushSubscription,
  removePushSubscription,
  deliverNotificationToUsers,
  runDailyMealReminders
} = require('../services/notification.service');

/**
 * GET /api/notifications/vapid-public-key
 * Return the VAPID public key so the browser can register a Web Push subscription.
 */
router.get('/vapid-public-key', requireAuth, (req, res) => {
  const cfg = getVapidConfig();
  res.json({
    success: true,
    data: {
      configured: cfg.configured,
      public_key: cfg.configured ? cfg.publicKey : null
    }
  });
});

/**
 * GET /api/notifications
 * Fetch current user's recent in-app notifications, unread count, and reminder settings.
 */
router.get('/', requireAuth, async (req, res) => {
  try {
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 25));

    const [notifications, unreadCount, pushCount] = await Promise.all([
      Notification.find({ user_id: req.user._id })
        .sort({ created_at: -1 })
        .limit(limit),
      Notification.countDocuments({ user_id: req.user._id, is_read: false }),
      PushSubscription.countDocuments({ user_id: req.user._id })
    ]);

    const cfg = getVapidConfig();

    res.json({
      success: true,
      data: {
        notifications: notifications.map(n => (typeof n.toJSON === 'function' ? n.toJSON() : n)),
        unread_count: unreadCount,
        settings: {
          reminder_enabled: req.user.reminder_enabled !== false,
          reminder_time: req.user.reminder_time || '20:00',
          reminder_timezone_offset: req.user.reminder_timezone_offset ?? -120,
          push_subscribed_count: pushCount,
          vapid_configured: cfg.configured,
          vapid_public_key: cfg.configured ? cfg.publicKey : null
        }
      }
    });
  } catch (error) {
    console.error('Get notifications error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת ההתראות.'
    });
  }
});

/**
 * PUT /api/notifications/settings
 * Update current user's daily meal reminder preferences.
 */
router.put('/settings', requireAuth, async (req, res) => {
  try {
    const { reminder_enabled, reminder_time, reminder_timezone_offset } = req.body || {};
    const updates = {};

    if (typeof reminder_enabled === 'boolean') {
      updates.reminder_enabled = reminder_enabled;
    }

    if (reminder_time !== undefined) {
      const cleanTime = String(reminder_time).trim();
      if (!TIME_RE.test(cleanTime)) {
        return res.status(400).json({
          success: false,
          message: 'פורמט שעה לא תקין (נדרש HH:MM, למשל 20:00).'
        });
      }
      updates.reminder_time = cleanTime;
    }

    if (reminder_timezone_offset !== undefined) {
      const offset = parseInt(reminder_timezone_offset, 10);
      if (Number.isNaN(offset) || offset < -840 || offset > 840) {
        return res.status(400).json({
          success: false,
          message: 'היסט אזור זמן לא תקין.'
        });
      }
      updates.reminder_timezone_offset = offset;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message: 'לא נשלחו הגדרות לעדכון.'
      });
    }

    const updated = await User.findByIdAndUpdate(req.user._id, updates, { new: true });

    res.json({
      success: true,
      message: 'הגדרות התזכורות עודכנו בהצלחה!',
      data: {
        reminder_enabled: updated.reminder_enabled !== false,
        reminder_time: updated.reminder_time || '20:00',
        reminder_timezone_offset: updated.reminder_timezone_offset ?? -120
      }
    });
  } catch (error) {
    console.error('Update reminder settings error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בעדכון הגדרות התזכורות.'
    });
  }
});

/**
 * POST /api/notifications/subscribe
 * Register a browser/PWA Web Push subscription for the current user.
 */
router.post('/subscribe', requireAuth, async (req, res) => {
  try {
    const subscription = req.body?.subscription || req.body;
    const saved = await savePushSubscription(
      req.user._id,
      subscription,
      req.headers['user-agent'] || null
    );

    res.status(201).json({
      success: true,
      message: 'התראות Push הופעלו בהצלחה!',
      data: {
        id: saved._id || saved.id,
        endpoint: saved.endpoint
      }
    });
  } catch (error) {
    if (error.message === 'INVALID_SUBSCRIPTION') {
      return res.status(400).json({
        success: false,
        message: 'נתוני ההרשמה להתראות Push אינם תקינים.'
      });
    }
    console.error('Subscribe push error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בהפעלת התראות Push.'
    });
  }
});

/**
 * DELETE /api/notifications/subscribe
 * Unregister a browser/PWA Web Push subscription for the current user.
 */
router.delete('/subscribe', requireAuth, async (req, res) => {
  try {
    const endpoint = req.body?.endpoint || req.query?.endpoint || null;
    await removePushSubscription(req.user._id, endpoint);

    res.json({
      success: true,
      message: 'התראות Push הוסרו בהצלחה.'
    });
  } catch (error) {
    console.error('Unsubscribe push error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בהסרת התראות Push.'
    });
  }
});

/**
 * PATCH /api/notifications/:id/read
 * Mark a single notification as read.
 */
router.patch('/:id/read', requireAuth, async (req, res) => {
  try {
    const updated = await Notification.findOneAndUpdate(
      { _id: req.params.id, user_id: req.user._id },
      { $set: { is_read: true, read_at: new Date() } },
      { new: true }
    );

    if (!updated) {
      return res.status(404).json({
        success: false,
        message: 'ההתראה לא נמצאה.'
      });
    }

    res.json({
      success: true,
      data: typeof updated.toJSON === 'function' ? updated.toJSON() : updated
    });
  } catch (error) {
    console.error('Mark notification read error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בעדכון ההתראה.'
    });
  }
});

/**
 * POST /api/notifications/read-all
 * Mark all unread notifications for the current user as read.
 */
router.post('/read-all', requireAuth, async (req, res) => {
  try {
    await Notification.updateMany(
      { user_id: req.user._id, is_read: false },
      { $set: { is_read: true, read_at: new Date() } }
    );

    res.json({
      success: true,
      message: 'כל ההתראות סומנו כנקראו.'
    });
  } catch (error) {
    console.error('Mark all notifications read error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בעדכון ההתראות.'
    });
  }
});

/**
 * POST /api/notifications/test-push
 * Send a test meal reminder notification (in-app + Web Push) to the authenticated user's own devices.
 */
router.post('/test-push', requireAuth, async (req, res) => {
  try {
    const result = await deliverNotificationToUsers({
      userIds: [req.user._id],
      type: 'meal_reminder',
      title: '🔔 בדיקת התראת CaloriTrack',
      body: 'מעולה! התראות ה-Push פעילות במכשיר זה. תקבל תזכורות לתיעוד ארוחות גם כשהאפליקציה סגורה!',
      actionUrl: '/add-meal'
    });

    res.json({
      success: true,
      message: result.push_sent > 0
        ? `נשלחה התראת בדיקה ל-${result.push_sent} מכשירים!`
        : 'נשמרה התראה באפליקציה, אך לא נמצא מכשיר Push פעיל עבורך.',
      data: result
    });
  } catch (error) {
    console.error('Test push error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בשליחת התראת הבדיקה.'
    });
  }
});

/**
 * GET / POST /api/notifications/cron/daily-reminders
 * Scheduled endpoint invoked by Vercel Cron (or external cron).
 * Protected by Authorization: Bearer <CRON_SECRET> (or ?secret=<CRON_SECRET>).
 */
async function handleDailyRemindersCron(req, res) {
  try {
    const cronSecret = (process.env.CRON_SECRET || '').trim();
    const authHeader = req.headers.authorization || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const querySecret = String(req.query.secret || '').trim();

    if (!cronSecret) {
      return res.status(503).json({
        success: false,
        message: 'CRON_SECRET אינו מוגדר בשרת.'
      });
    }

    if (bearerToken !== cronSecret && querySecret !== cronSecret) {
      return res.status(401).json({
        success: false,
        message: 'אין הרשאה להפעלת משימת התזכורות.'
      });
    }

    const force = req.query.force === 'true' || req.body?.force === true;
    const summary = await runDailyMealReminders({ force });

    res.json({
      success: true,
      data: summary
    });
  } catch (error) {
    console.error('Daily reminders cron error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בהרצת תזכורות הארוחות היומיות.'
    });
  }
}

router.get('/cron/daily-reminders', handleDailyRemindersCron);
router.post('/cron/daily-reminders', handleDailyRemindersCron);

module.exports = router;
