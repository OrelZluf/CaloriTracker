const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const Meal = require('../models/Meal');
const Notification = require('../models/Notification');
const PushSubscription = require('../models/PushSubscription');
const { calculateUserStreaks } = require('./admin.service');

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

let webpushClient = null;
let vapidConfiguredForKeys = null;

function getWebPush() {
  if (!webpushClient) {
    try {
      webpushClient = require('web-push');
    } catch (err) {
      console.warn('web-push could not be loaded; falling back to in-app notifications only:', err.message);
      return null;
    }
  }
  return webpushClient;
}

function getVapidConfig() {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:orelz16@gmail.com').trim();
  return {
    publicKey,
    privateKey,
    subject,
    configured: Boolean(publicKey && privateKey)
  };
}

function ensureWebPushConfigured() {
  const cfg = getVapidConfig();
  if (!cfg.configured) return null;

  const wp = getWebPush();
  if (!wp) return null;

  const keySig = `${cfg.publicKey}:${cfg.privateKey}:${cfg.subject}`;
  if (vapidConfiguredForKeys !== keySig) {
    wp.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
    vapidConfiguredForKeys = keySig;
  }
  return wp;
}

function sanitizeActionUrl(rawUrl, fallback = '/add-meal') {
  const val = String(rawUrl || '').trim();
  if (!val) return fallback;
  if (val.startsWith('/') && !val.startsWith('//')) {
    return val.slice(0, 120);
  }
  return fallback;
}

/**
 * Compute user's local date (YYYY-MM-DD) and minutes since midnight using JS getTimezoneOffset()
 * (e.g. Israel UTC+2 => offset -120, UTC+3 => offset -180).
 */
function getUserLocalDateTime(nowDate, timezoneOffsetMinutes = -120) {
  const offset = Number.isFinite(Number(timezoneOffsetMinutes))
    ? Number(timezoneOffsetMinutes)
    : -120;
  const localMs = nowDate.getTime() - offset * 60 * 1000;
  const local = new Date(localMs);
  const year = local.getUTCFullYear();
  const month = String(local.getUTCMonth() + 1).padStart(2, '0');
  const day = String(local.getUTCDate()).padStart(2, '0');
  const minutesOfDay = local.getUTCHours() * 60 + local.getUTCMinutes();
  return {
    localDateStr: `${year}-${month}-${day}`,
    minutesOfDay
  };
}

/**
 * Pure helper: determine whether a user should receive a daily meal reminder now.
 */
function shouldSendDailyReminderForUser(user, nowDate = new Date(), hasMealsToday = false, force = false) {
  if (!user) return { shouldSend: false, reason: 'missing_user' };
  if (user.reminder_enabled === false) return { shouldSend: false, reason: 'disabled' };
  if (hasMealsToday) return { shouldSend: false, reason: 'already_logged_meal' };

  const { localDateStr, minutesOfDay } = getUserLocalDateTime(nowDate, user.reminder_timezone_offset);

  if (!force && user.last_reminder_sent_date === localDateStr) {
    return { shouldSend: false, reason: 'already_reminded_today', localDateStr };
  }

  if (force) {
    return { shouldSend: true, reason: 'forced', localDateStr };
  }

  const reminderTime = TIME_RE.test(String(user.reminder_time || '')) ? user.reminder_time : '20:00';
  const [hh, mm] = reminderTime.split(':').map(Number);
  const targetMinutes = hh * 60 + mm;

  if (minutesOfDay >= targetMinutes) {
    return { shouldSend: true, reason: 'time_reached', localDateStr };
  }

  return { shouldSend: false, reason: 'before_reminder_time', localDateStr };
}

/**
 * Save or update a user's Web Push subscription.
 */
async function savePushSubscription(userId, subscription, userAgent = null) {
  if (!subscription || !subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
    throw new Error('INVALID_SUBSCRIPTION');
  }

  return PushSubscription.findOneAndUpdate(
    { endpoint: subscription.endpoint },
    {
      user_id: userId,
      endpoint: subscription.endpoint,
      keys: {
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth
      },
      user_agent: userAgent ? String(userAgent).slice(0, 250) : null
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
}

/**
 * Remove a user's Web Push subscription by endpoint (or all if endpoint omitted).
 */
async function removePushSubscription(userId, endpoint = null) {
  const query = { user_id: userId };
  if (endpoint) query.endpoint = endpoint;
  return PushSubscription.deleteMany(query);
}

/**
 * Deliver in-app notifications AND (when VAPID is configured) Web Push notifications
 * to a list of users. Expired push subscriptions (404/410) are pruned automatically.
 */
async function deliverNotificationToUsers({
  userIds,
  type,
  title,
  body,
  actionUrl = '/add-meal',
  sentBy = null,
  batchId = null
}) {
  const uniqueIds = Array.from(new Set((userIds || []).map(id => String(id)))).filter(Boolean);
  if (uniqueIds.length === 0) {
    return {
      recipients_count: 0,
      in_app_created: 0,
      push_attempted: 0,
      push_sent: 0,
      push_failed: 0,
      push_configured: getVapidConfig().configured
    };
  }

  const safeActionUrl = sanitizeActionUrl(actionUrl);
  const finalBatchId = batchId || `batch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  const docsToInsert = uniqueIds.map(uid => ({
    user_id: uid,
    type,
    title: String(title).trim().slice(0, 140),
    body: String(body).trim().slice(0, 600),
    action_url: safeActionUrl,
    is_read: false,
    sent_by: sentBy || null,
    batch_id: finalBatchId
  }));

  await Notification.insertMany(docsToInsert);

  const webpush = ensureWebPushConfigured();
  const pushConfigured = Boolean(webpush);
  let pushAttempted = 0;
  let pushSent = 0;
  let pushFailed = 0;

  if (webpush) {
    const subscriptions = await PushSubscription.find({ user_id: { $in: uniqueIds } }).lean();
    pushAttempted = subscriptions.length;

    const payload = JSON.stringify({
      title: String(title).trim().slice(0, 140),
      body: String(body).trim().slice(0, 600),
      url: safeActionUrl,
      type,
      tag: finalBatchId
    });

    const staleEndpoints = [];

    await Promise.all(
      subscriptions.map(async sub => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.keys.p256dh,
                auth: sub.keys.auth
              }
            },
            payload
          );
          pushSent++;
        } catch (err) {
          pushFailed++;
          if (err && (err.statusCode === 404 || err.statusCode === 410)) {
            staleEndpoints.push(sub.endpoint);
          }
        }
      })
    );

    if (staleEndpoints.length > 0) {
      await PushSubscription.deleteMany({ endpoint: { $in: staleEndpoints } }).catch(() => {});
    }
  }

  return {
    batch_id: finalBatchId,
    recipients_count: uniqueIds.length,
    in_app_created: docsToInsert.length,
    push_attempted: pushAttempted,
    push_sent: pushSent,
    push_failed: pushFailed,
    push_configured: pushConfigured
  };
}

/**
 * Run automated smart daily meal reminders.
 * Skips users who disabled reminders, already logged a meal today, or were already reminded today.
 */
async function runDailyMealReminders({ force = false, now = new Date() } = {}) {
  const todayUtcStr = now.toISOString().split('T')[0];
  const startOfUtcDay = new Date(`${todayUtcStr}T00:00:00.000Z`);
  const endOfUtcDay = new Date(`${todayUtcStr}T23:59:59.999Z`);

  const [users, userIdsWithMealsToday] = await Promise.all([
    User.find({ reminder_enabled: { $ne: false } }).lean(),
    Meal.distinct('user_id', {
      created_at: { $gte: startOfUtcDay, $lte: endOfUtcDay }
    })
  ]);

  const loggedTodaySet = new Set(userIdsWithMealsToday.map(id => String(id)));

  const eligible = [];
  for (const user of users) {
    const uid = String(user._id);
    const check = shouldSendDailyReminderForUser(user, now, loggedTodaySet.has(uid), force);
    if (check.shouldSend) {
      eligible.push({ user, localDateStr: check.localDateStr });
    }
  }

  if (eligible.length === 0) {
    return {
      evaluated_users: users.length,
      reminded_users: 0,
      skipped_already_logged: loggedTodaySet.size,
      push_sent: 0,
      push_failed: 0,
      push_configured: getVapidConfig().configured
    };
  }

  // Fetch recent meal dates for eligible users so streak-aware copy can be shown
  const eligibleIds = eligible.map(e => e.user._id);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const mealDatesAgg = await Meal.aggregate([
    { $match: { user_id: { $in: eligibleIds }, created_at: { $gte: thirtyDaysAgo } } },
    {
      $group: {
        _id: '$user_id',
        meal_dates: {
          $addToSet: { $dateToString: { format: '%Y-%m-%d', date: '$created_at' } }
        }
      }
    }
  ]);
  const datesMap = new Map(mealDatesAgg.map(r => [String(r._id), r.meal_dates || []]));

  const batchId = `reminder_${todayUtcStr}_${crypto.randomBytes(3).toString('hex')}`;
  let totalPushSent = 0;
  let totalPushFailed = 0;

  for (const { user, localDateStr } of eligible) {
    const uid = String(user._id);
    const streaks = calculateUserStreaks(datesMap.get(uid) || [], todayUtcStr);
    const title = streaks.current_streak > 0
      ? `🔥 אל תשכח לשמור על הרצף (${streaks.current_streak} ימים)!`
      : '🍽️ תזכורת לתעד את הארוחות של היום';
    const body = streaks.current_streak > 0
      ? `היי ${user.name || ''}, עדיין לא תיעדת ארוחה היום. הוסף ארוחה עכשיו כדי לשמור על רצף של ${streaks.current_streak} ימים!`
      : `היי ${user.name || ''}, עדיין לא תיעדת ארוחות היום ב-CaloriTrack. קח רגע לעדכן את היומן שלך!`;

    const delivery = await deliverNotificationToUsers({
      userIds: [uid],
      type: 'meal_reminder',
      title,
      body,
      actionUrl: '/add-meal',
      batchId
    });

    totalPushSent += delivery.push_sent;
    totalPushFailed += delivery.push_failed;

    await User.updateOne(
      { _id: user._id },
      { $set: { last_reminder_sent_date: localDateStr } }
    ).catch(() => {});
  }

  return {
    batch_id: batchId,
    evaluated_users: users.length,
    reminded_users: eligible.length,
    skipped_already_logged: loggedTodaySet.size,
    push_sent: totalPushSent,
    push_failed: totalPushFailed,
    push_configured: getVapidConfig().configured
  };
}

/**
 * Send an admin notification to all users, users with no meals today, or a single user.
 */
async function sendAdminNotification({
  adminUserId,
  audience = 'all',
  targetUserId = null,
  title,
  body,
  actionUrl = '/dashboard'
}) {
  const cleanTitle = String(title || '').trim();
  const cleanBody = String(body || '').trim();
  if (!cleanTitle || !cleanBody) {
    throw new Error('MISSING_CONTENT');
  }

  let targetIds = [];
  let type = 'admin_broadcast';

  if (audience === 'single') {
    if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) {
      throw new Error('INVALID_TARGET_USER');
    }
    const exists = await User.exists({ _id: targetUserId });
    if (!exists) throw new Error('TARGET_USER_NOT_FOUND');
    targetIds = [String(targetUserId)];
    type = 'admin_direct';
  } else if (audience === 'no_meals_today') {
    const todayStr = new Date().toISOString().split('T')[0];
    const startOfDay = new Date(`${todayStr}T00:00:00.000Z`);
    const endOfDay = new Date(`${todayStr}T23:59:59.999Z`);
    const [allUsers, loggedTodayIds] = await Promise.all([
      User.find({}).select('_id').lean(),
      Meal.distinct('user_id', { created_at: { $gte: startOfDay, $lte: endOfDay } })
    ]);
    const loggedSet = new Set(loggedTodayIds.map(id => String(id)));
    targetIds = allUsers
      .map(u => String(u._id))
      .filter(uid => !loggedSet.has(uid));
  } else {
    const allUsers = await User.find({}).select('_id').lean();
    targetIds = allUsers.map(u => String(u._id));
  }

  return deliverNotificationToUsers({
    userIds: targetIds,
    type,
    title: cleanTitle,
    body: cleanBody,
    actionUrl: sanitizeActionUrl(actionUrl, '/dashboard'),
    sentBy: adminUserId
  });
}

/**
 * Aggregate recent admin-sent notification batches with delivery and read counts.
 */
async function getRecentAdminBroadcasts(limit = 15) {
  const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 15));
  return Notification.aggregate([
    { $match: { type: { $in: ['admin_broadcast', 'admin_direct', 'meal_reminder'] } } },
    { $sort: { created_at: -1 } },
    {
      $group: {
        _id: { $ifNull: ['$batch_id', '$_id'] },
        type: { $first: '$type' },
        title: { $first: '$title' },
        body: { $first: '$body' },
        action_url: { $first: '$action_url' },
        created_at: { $max: '$created_at' },
        recipients_count: { $sum: 1 },
        read_count: { $sum: { $cond: ['$is_read', 1, 0] } }
      }
    },
    { $sort: { created_at: -1 } },
    { $limit: safeLimit },
    {
      $project: {
        _id: 0,
        batch_id: '$_id',
        type: 1,
        title: 1,
        body: 1,
        action_url: 1,
        created_at: 1,
        recipients_count: 1,
        read_count: 1
      }
    }
  ]);
}

module.exports = {
  TIME_RE,
  getVapidConfig,
  getUserLocalDateTime,
  shouldSendDailyReminderForUser,
  savePushSubscription,
  removePushSubscription,
  deliverNotificationToUsers,
  runDailyMealReminders,
  sendAdminNotification,
  getRecentAdminBroadcasts
};
