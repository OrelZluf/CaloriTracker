const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const User = require('../src/models/User');
const Meal = require('../src/models/Meal');
const Notification = require('../src/models/Notification');
const PushSubscription = require('../src/models/PushSubscription');
const notificationsRoutes = require('../src/routes/notifications.routes');
const adminRoutes = require('../src/routes/admin.routes');
const { shouldSendDailyReminderForUser } = require('../src/services/notification.service');

const SECRET = process.env.JWT_SECRET || 'caloritrack-default-jwt-secret-change-in-production';

const ADMIN_ID = '65f000000000000000000020';
const USER_A_ID = '65f000000000000000000021';
const USER_B_ID = '65f000000000000000000022';

const adminDoc = {
  _id: ADMIN_ID,
  id: ADMIN_ID,
  name: 'Orel Zluf',
  email: 'orelz16@gmail.com',
  reminder_enabled: true,
  reminder_time: '20:00',
  reminder_timezone_offset: -120
};

const userADoc = {
  _id: USER_A_ID,
  id: USER_A_ID,
  name: 'User A',
  email: 'usera@example.com',
  reminder_enabled: true,
  reminder_time: '20:00',
  reminder_timezone_offset: -120
};

const adminToken = jwt.sign({ id: ADMIN_ID, email: adminDoc.email }, SECRET);
const userAToken = jwt.sign({ id: USER_A_ID, email: userADoc.email }, SECRET);

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/notifications', notificationsRoutes);
  app.use('/api/admin', adminRoutes);
  return http.createServer(app);
}

async function requestJson(server, method, urlPath, token = null, body = null) {
  const address = server.address();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`http://127.0.0.1:${address.port}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const json = await res.json();
  return { status: res.status, json };
}

test('shouldSendDailyReminderForUser evaluates reminder rules accurately', () => {
  // 18:30 UTC == 20:30 Israel (offset -120)
  const eveningUtc = new Date('2026-06-15T18:30:00.000Z');
  // 16:00 UTC == 18:00 Israel (offset -120)
  const afternoonUtc = new Date('2026-06-15T16:00:00.000Z');

  // Disabled user
  assert.equal(
    shouldSendDailyReminderForUser(
      { reminder_enabled: false, reminder_time: '20:00', reminder_timezone_offset: -120 },
      eveningUtc,
      false
    ).shouldSend,
    false
  );

  // Already logged a meal today
  assert.equal(
    shouldSendDailyReminderForUser(
      { reminder_enabled: true, reminder_time: '20:00', reminder_timezone_offset: -120 },
      eveningUtc,
      true
    ).shouldSend,
    false
  );

  // Before reminder time (18:00 < 20:00)
  assert.equal(
    shouldSendDailyReminderForUser(
      { reminder_enabled: true, reminder_time: '20:00', reminder_timezone_offset: -120 },
      afternoonUtc,
      false
    ).shouldSend,
    false
  );

  // Time reached (20:30 >= 20:00) and no meals logged
  const ok = shouldSendDailyReminderForUser(
    { reminder_enabled: true, reminder_time: '20:00', reminder_timezone_offset: -120 },
    eveningUtc,
    false
  );
  assert.equal(ok.shouldSend, true);
  assert.equal(ok.localDateStr, '2026-06-15');

  // Already reminded today
  assert.equal(
    shouldSendDailyReminderForUser(
      {
        reminder_enabled: true,
        reminder_time: '20:00',
        reminder_timezone_offset: -120,
        last_reminder_sent_date: '2026-06-15'
      },
      eveningUtc,
      false
    ).shouldSend,
    false
  );
});

test('User notification inbox, reminder settings, push subscribe & mark read work end-to-end', async () => {
  const orig = {
    userFindById: User.findById,
    userUpdate: User.findByIdAndUpdate,
    notifFind: Notification.find,
    notifCount: Notification.countDocuments,
    notifFindOneAndUpdate: Notification.findOneAndUpdate,
    notifUpdateMany: Notification.updateMany,
    pushCount: PushSubscription.countDocuments,
    pushUpsert: PushSubscription.findOneAndUpdate
  };

  let currentUser = { ...userADoc };
  const sampleNotif = {
    _id: '65f000000000000000000099',
    id: '65f000000000000000000099',
    user_id: USER_A_ID,
    type: 'meal_reminder',
    title: '🍽️ תזכורת לתעד ארוחה',
    body: 'עדיין לא תיעדת ארוחות היום!',
    action_url: '/add-meal',
    is_read: false,
    created_at: new Date().toISOString(),
    toJSON() {
      return { ...this };
    }
  };

  User.findById = async (id) => (id === USER_A_ID ? currentUser : null);
  User.findByIdAndUpdate = async (_id, updates) => {
    currentUser = { ...currentUser, ...updates };
    return currentUser;
  };
  Notification.find = () => ({
    sort: () => ({
      limit: async () => [sampleNotif]
    })
  });
  Notification.countDocuments = async () => (sampleNotif.is_read ? 0 : 1);
  Notification.findOneAndUpdate = async () => {
    sampleNotif.is_read = true;
    return sampleNotif;
  };
  Notification.updateMany = async () => {
    sampleNotif.is_read = true;
    return { modifiedCount: 1 };
  };
  PushSubscription.countDocuments = async () => 1;
  PushSubscription.findOneAndUpdate = async (_q, doc) => ({ _id: 'sub1', ...doc });

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const listRes = await requestJson(server, 'GET', '/api/notifications', userAToken);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.data.unread_count, 1);
    assert.equal(listRes.json.data.notifications.length, 1);
    assert.equal(listRes.json.data.settings.reminder_time, '20:00');

    const settingsRes = await requestJson(server, 'PUT', '/api/notifications/settings', userAToken, {
      reminder_enabled: true,
      reminder_time: '19:30',
      reminder_timezone_offset: -180
    });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.json.data.reminder_time, '19:30');

    const badTimeRes = await requestJson(server, 'PUT', '/api/notifications/settings', userAToken, {
      reminder_time: '25:99'
    });
    assert.equal(badTimeRes.status, 400);

    const subRes = await requestJson(server, 'POST', '/api/notifications/subscribe', userAToken, {
      subscription: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/test-123',
        keys: { p256dh: 'p256dh-key', auth: 'auth-key' }
      }
    });
    assert.equal(subRes.status, 201);

    const readRes = await requestJson(
      server,
      'PATCH',
      `/api/notifications/${sampleNotif.id}/read`,
      userAToken
    );
    assert.equal(readRes.status, 200);
    assert.equal(readRes.json.data.is_read, true);
  } finally {
    User.findById = orig.userFindById;
    User.findByIdAndUpdate = orig.userUpdate;
    Notification.find = orig.notifFind;
    Notification.countDocuments = orig.notifCount;
    Notification.findOneAndUpdate = orig.notifFindOneAndUpdate;
    Notification.updateMany = orig.notifUpdateMany;
    PushSubscription.countDocuments = orig.pushCount;
    PushSubscription.findOneAndUpdate = orig.pushUpsert;
    await new Promise(resolve => server.close(resolve));
  }
});

test('Admin can send broadcast & no_meals_today notifications while non-admins receive 403', async () => {
  const orig = {
    userFindById: User.findById,
    userFind: User.find,
    mealDistinct: Meal.distinct,
    notifInsertMany: Notification.insertMany,
    notifAggregate: Notification.aggregate,
    pushFind: PushSubscription.find
  };

  let insertedDocs = [];
  User.findById = async (id) => (id === ADMIN_ID ? adminDoc : id === USER_A_ID ? userADoc : null);
  User.find = () => ({
    select: () => ({
      lean: async () => [{ _id: ADMIN_ID }, { _id: USER_A_ID }, { _id: USER_B_ID }]
    })
  });
  Meal.distinct = async () => [USER_A_ID]; // User A already logged today
  Notification.insertMany = async (docs) => {
    insertedDocs = docs;
    return docs;
  };
  Notification.aggregate = async () => [
    {
      batch_id: 'b1',
      type: 'admin_broadcast',
      title: 'הודעה',
      body: 'שלום לכולם',
      action_url: '/dashboard',
      created_at: new Date().toISOString(),
      recipients_count: 3,
      read_count: 1
    }
  ];
  PushSubscription.find = () => ({ lean: async () => [] });

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    // Non-admin blocked
    const forbidden = await requestJson(server, 'POST', '/api/admin/notifications/send', userAToken, {
      audience: 'all',
      title: 'Test',
      body: 'Blocked'
    });
    assert.equal(forbidden.status, 403);

    // Admin sends to all users
    const allRes = await requestJson(server, 'POST', '/api/admin/notifications/send', adminToken, {
      audience: 'all',
      title: 'עדכון חשוב',
      body: 'שבוע טוב לכולם!',
      action_url: '/dashboard'
    });
    assert.equal(allRes.status, 201);
    assert.equal(allRes.json.data.recipients_count, 3);
    assert.equal(insertedDocs.length, 3);

    // Admin sends only to users who haven't logged today (should skip USER_A_ID)
    const noMealsRes = await requestJson(server, 'POST', '/api/admin/notifications/send', adminToken, {
      audience: 'no_meals_today',
      title: 'תזכורת ארוחה',
      body: 'אל תשכחו למלא ארוחות היום!',
      action_url: '/add-meal'
    });
    assert.equal(noMealsRes.status, 201);
    assert.equal(noMealsRes.json.data.recipients_count, 2);
    assert.equal(insertedDocs.some(d => d.user_id === USER_A_ID), false);

    // Admin notification history
    const histRes = await requestJson(server, 'GET', '/api/admin/notifications/history', adminToken);
    assert.equal(histRes.status, 200);
    assert.equal(histRes.json.data.history.length, 1);
  } finally {
    User.findById = orig.userFindById;
    User.find = orig.userFind;
    Meal.distinct = orig.mealDistinct;
    Notification.insertMany = orig.notifInsertMany;
    Notification.aggregate = orig.notifAggregate;
    PushSubscription.find = orig.pushFind;
    await new Promise(resolve => server.close(resolve));
  }
});

test('Daily reminder cron endpoint enforces CRON_SECRET authorization', async () => {
  const prevSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'super-secret-cron-token';

  const origUserFind = User.find;
  const origMealDistinct = Meal.distinct;
  User.find = () => ({ lean: async () => [] });
  Meal.distinct = async () => [];

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const unauthorized = await requestJson(server, 'GET', '/api/notifications/cron/daily-reminders');
    assert.equal(unauthorized.status, 401);

    const authorized = await requestJson(
      server,
      'GET',
      '/api/notifications/cron/daily-reminders',
      'super-secret-cron-token'
    );
    assert.equal(authorized.status, 200);
    assert.equal(authorized.json.success, true);
    assert.equal(authorized.json.data.reminded_users, 0);
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
    User.find = origUserFind;
    Meal.distinct = origMealDistinct;
    await new Promise(resolve => server.close(resolve));
  }
});
