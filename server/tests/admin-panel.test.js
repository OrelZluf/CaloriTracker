const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const jwt = require('jsonwebtoken');

const User = require('../src/models/User');
const Meal = require('../src/models/Meal');
const Activity = require('../src/models/Activity');
const DailyInsight = require('../src/models/DailyInsight');
const AiRequestLog = require('../src/models/AiRequestLog');
const adminRoutes = require('../src/routes/admin.routes');
const advisorRoutes = require('../src/routes/advisor.routes');
const { calculateUserStreaks } = require('../src/services/admin.service');
const { findOrCreateUser } = require('../src/services/auth.service');

const SECRET = process.env.JWT_SECRET || 'caloritrack-default-jwt-secret-change-in-production';

const ADMIN_ID = '65f000000000000000000010';
const REGULAR_ID = '65f000000000000000000011';
const TARGET_USER_ID = '65f000000000000000000012';

const adminDoc = {
  _id: ADMIN_ID,
  id: ADMIN_ID,
  name: 'Orel Zluf',
  email: 'orelz16@gmail.com',
  daily_calorie_goal: 2100
};

const regularDoc = {
  _id: REGULAR_ID,
  id: REGULAR_ID,
  name: 'Regular User',
  email: 'regular@example.com',
  daily_calorie_goal: 2000
};

const adminToken = jwt.sign({ id: ADMIN_ID, email: adminDoc.email }, SECRET);
const regularToken = jwt.sign({ id: REGULAR_ID, email: regularDoc.email }, SECRET);

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', adminRoutes);
  app.use('/api/advisor', advisorRoutes);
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

test('calculateUserStreaks computes current and longest streaks accurately', () => {
  assert.deepEqual(calculateUserStreaks([], '2026-06-15'), {
    current_streak: 0,
    longest_streak: 0
  });

  // Active streak including today with duplicate dates
  assert.deepEqual(
    calculateUserStreaks(
      ['2026-06-15', '2026-06-15', '2026-06-14', '2026-06-13', '2026-06-10'],
      '2026-06-15'
    ),
    { current_streak: 3, longest_streak: 3 }
  );

  // Active streak continuing from yesterday (today not logged yet)
  assert.deepEqual(
    calculateUserStreaks(
      ['2026-06-14', '2026-06-13', '2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04'],
      '2026-06-15'
    ),
    { current_streak: 2, longest_streak: 4 }
  );

  // Broken streak (last meal 3 days ago)
  assert.deepEqual(
    calculateUserStreaks(['2026-06-12', '2026-06-11'], '2026-06-15'),
    { current_streak: 0, longest_streak: 2 }
  );
});

test('Admin routes strictly block unauthenticated (401) and non-admin (403) users', async () => {
  const origFindById = User.findById;
  User.findById = async (id) => (id === ADMIN_ID ? adminDoc : id === REGULAR_ID ? regularDoc : null);

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const noAuth = await requestJson(server, 'GET', '/api/admin/users');
    assert.equal(noAuth.status, 401);

    const nonAdminList = await requestJson(server, 'GET', '/api/admin/users', regularToken);
    assert.equal(nonAdminList.status, 403);
    assert.equal(nonAdminList.json.success, false);

    const nonAdminDetail = await requestJson(
      server,
      'GET',
      `/api/admin/users/${TARGET_USER_ID}`,
      regularToken
    );
    assert.equal(nonAdminDetail.status, 403);

    const nonAdminMeals = await requestJson(
      server,
      'GET',
      `/api/admin/users/${TARGET_USER_ID}/meals`,
      regularToken
    );
    assert.equal(nonAdminMeals.status, 403);
  } finally {
    User.findById = origFindById;
    await new Promise(resolve => server.close(resolve));
  }
});

test('Admin GET /api/admin/users returns overview, users, streaks, last login, and AI counts', async () => {
  const orig = {
    userFindById: User.findById,
    userFind: User.find,
    userCount: User.countDocuments,
    userDistinct: User.distinct,
    mealCount: Meal.countDocuments,
    mealDistinct: Meal.distinct,
    mealAgg: Meal.aggregate,
    actAgg: Activity.aggregate,
    insightAgg: DailyInsight.aggregate,
    aiCount: AiRequestLog.countDocuments,
    aiAgg: AiRequestLog.aggregate
  };

  const todayStr = new Date().toISOString().split('T')[0];
  const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];

  const usersList = [
    {
      _id: ADMIN_ID,
      name: 'Orel Zluf',
      email: 'orelz16@gmail.com',
      daily_calorie_goal: 2100,
      created_at: new Date('2026-01-01T10:00:00Z'),
      last_login_at: new Date('2026-06-15T09:00:00Z'),
      last_active_at: new Date('2026-06-15T09:30:00Z')
    },
    {
      _id: TARGET_USER_ID,
      name: 'Dana Cohen',
      email: 'dana@example.com',
      daily_calorie_goal: 1800,
      weight_kg: 62,
      height_cm: 168,
      created_at: new Date('2026-05-01T10:00:00Z'),
      last_login_at: new Date('2026-06-14T18:00:00Z'),
      last_active_at: new Date('2026-06-14T18:15:00Z')
    }
  ];

  User.findById = async (id) => (id === ADMIN_ID ? adminDoc : null);
  User.find = (filter) => ({
    lean: async () => {
      if (filter && filter.$or) {
        const regex = filter.$or[0].name;
        return usersList.filter(u => regex.test(u.name) || regex.test(u.email));
      }
      return usersList;
    }
  });
  User.countDocuments = async () => usersList.length;
  User.distinct = async () => [ADMIN_ID, TARGET_USER_ID];
  Meal.countDocuments = async () => 15;
  Meal.distinct = async () => [TARGET_USER_ID];
  AiRequestLog.countDocuments = async () => 9;

  Meal.aggregate = async () => [
    {
      _id: TARGET_USER_ID,
      meals_count: 10,
      last_meal_at: new Date(),
      meal_dates: [todayStr, yesterday],
      ai_meal_methods_count: 8
    }
  ];
  Activity.aggregate = async () => [
    {
      _id: TARGET_USER_ID,
      activities_count: 3,
      last_activity_at: new Date(),
      ai_activity_methods_count: 2
    }
  ];
  DailyInsight.aggregate = async () => [{ _id: TARGET_USER_ID, insights_count: 2 }];
  AiRequestLog.aggregate = async () => [
    { _id: { user_id: TARGET_USER_ID, request_type: 'meal_image' }, count: 4, last_at: new Date() },
    { _id: { user_id: TARGET_USER_ID, request_type: 'nutrition_advisor' }, count: 3, last_at: new Date() },
    { _id: { user_id: TARGET_USER_ID, request_type: 'meal_text' }, count: 2, last_at: new Date() }
  ];

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const res = await requestJson(server, 'GET', '/api/admin/users?search=dana&sort=ai_requests', adminToken);
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.overview.total_users, 2);
    assert.equal(res.json.data.overview.total_ai_requests, 9);
    assert.equal(res.json.data.users.length, 1);

    const dana = res.json.data.users[0];
    assert.equal(dana.email, 'dana@example.com');
    assert.equal(dana.meals_count, 10);
    assert.equal(dana.current_streak, 2);
    assert.equal(dana.ai_requests_total, 9);
    assert.equal(dana.ai_requests_by_type.meal_image, 4);
    assert.equal(dana.ai_requests_by_type.nutrition_advisor, 3);
    assert.equal(dana.ai_requests_by_type.meal_text, 2);
    assert.ok(dana.last_login_at);
  } finally {
    User.findById = orig.userFindById;
    User.find = orig.userFind;
    User.countDocuments = orig.userCount;
    User.distinct = orig.userDistinct;
    Meal.countDocuments = orig.mealCount;
    Meal.distinct = orig.mealDistinct;
    Meal.aggregate = orig.mealAgg;
    Activity.aggregate = orig.actAgg;
    DailyInsight.aggregate = orig.insightAgg;
    AiRequestLog.countDocuments = orig.aiCount;
    AiRequestLog.aggregate = orig.aiAgg;
    await new Promise(resolve => server.close(resolve));
  }
});

test('Admin GET /api/admin/users/:id returns detailed profile, meals, streak, and AI breakdown', async () => {
  const orig = {
    userFindById: User.findById,
    mealFind: Meal.find,
    mealCount: Meal.countDocuments,
    actAgg: Activity.aggregate,
    insightCount: DailyInsight.countDocuments,
    aiAgg: AiRequestLog.aggregate,
    aiCount: AiRequestLog.countDocuments,
    aiFind: AiRequestLog.find
  };

  const todayDate = new Date();
  const targetDoc = {
    _id: TARGET_USER_ID,
    name: 'Dana Cohen',
    email: 'dana@example.com',
    daily_calorie_goal: 1800,
    weight_kg: 62,
    height_cm: 168,
    age: 29,
    gender: 'female',
    created_at: new Date('2026-05-01T10:00:00Z'),
    updated_at: todayDate,
    last_login_at: todayDate,
    last_active_at: todayDate
  };

  // requireAuth calls User.findById(ADMIN_ID) without .lean(), admin.service calls User.findById(TARGET_USER_ID).lean()
  User.findById = (id) => {
    if (String(id) === ADMIN_ID) {
      return Promise.resolve(adminDoc);
    }
    return {
      lean: async () => (String(id) === TARGET_USER_ID ? targetDoc : null)
    };
  };

  let mealFindCalls = 0;
  Meal.find = () => {
    mealFindCalls++;
    if (mealFindCalls === 1) {
      return {
        select: () => ({
          lean: async () => [
            { created_at: todayDate, total_calories: 450, input_method: 'image' },
            { created_at: todayDate, total_calories: 550, input_method: 'text' }
          ]
        })
      };
    }
    return {
      sort: () => ({
        skip: () => ({
          limit: async () => [
            {
              id: 'm1',
              title: 'סלט עוף',
              meal_type: 'lunch',
              total_calories: 450,
              total_protein: 38,
              total_carbs: 20,
              total_fat: 18,
              input_method: 'image',
              created_at: todayDate.toISOString(),
              ingredients: [{ name: 'חזה עוף', estimated_grams: 150, calories: 250, protein_grams: 35, carbs_grams: 0, fat_grams: 5 }]
            }
          ]
        })
      })
    };
  };
  Meal.countDocuments = async () => 2;
  Activity.aggregate = async () => [{ total_activities: 1, total_calories_burned: 220, last_activity_at: todayDate, ai_activity_text_count: 1 }];
  DailyInsight.countDocuments = async () => 1;
  AiRequestLog.aggregate = async () => [
    { _id: { request_type: 'meal_image', status: 'success' }, count: 2, last_at: todayDate },
    { _id: { request_type: 'nutrition_advisor', status: 'success' }, count: 5, last_at: todayDate }
  ];
  AiRequestLog.countDocuments = async () => 7;
  AiRequestLog.find = () => ({
    sort: () => ({
      limit: async () => [
        { id: 'log1', user_id: TARGET_USER_ID, request_type: 'nutrition_advisor', model: 'gemini-2.5-flash', status: 'success', created_at: todayDate.toISOString() }
      ]
    })
  });

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const res = await requestJson(server, 'GET', `/api/admin/users/${TARGET_USER_ID}`, adminToken);
    assert.equal(res.status, 200);
    assert.equal(res.json.success, true);
    assert.equal(res.json.data.user.email, 'dana@example.com');
    assert.equal(res.json.data.stats.current_streak, 1);
    assert.equal(res.json.data.stats.total_meals, 2);
    assert.equal(res.json.data.ai_usage.total_requests, 7);
    assert.equal(res.json.data.ai_usage.by_type.meal_image, 2);
    assert.equal(res.json.data.ai_usage.by_type.nutrition_advisor, 5);
    assert.equal(res.json.data.ai_usage.recent_requests.length, 1);
    assert.equal(res.json.data.meals.length, 1);
    assert.equal(res.json.data.meals[0].title, 'סלט עוף');
  } finally {
    User.findById = orig.userFindById;
    Meal.find = orig.mealFind;
    Meal.countDocuments = orig.mealCount;
    Activity.aggregate = orig.actAgg;
    DailyInsight.countDocuments = orig.insightCount;
    AiRequestLog.aggregate = orig.aiAgg;
    AiRequestLog.countDocuments = orig.aiCount;
    AiRequestLog.find = orig.aiFind;
    await new Promise(resolve => server.close(resolve));
  }
});

test('AI requests from POST /api/advisor/chat are recorded in AiRequestLog', async () => {
  const origFindById = User.findById;
  const origMealFind = Meal.find;
  const origActFind = Activity.find;
  const origAiCreate = AiRequestLog.create;

  const loggedRequests = [];
  User.findById = async () => regularDoc;
  Meal.find = async () => [];
  Activity.find = async () => [];
  AiRequestLog.create = async (payload) => {
    loggedRequests.push(payload);
    return payload;
  };

  const server = createTestServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  try {
    const res = await requestJson(server, 'POST', '/api/advisor/chat', regularToken, {
      message: 'מה כדאי לי לאכול עכשיו?'
    });
    assert.equal(res.status, 200);
    assert.equal(loggedRequests.length, 1);
    assert.equal(loggedRequests[0].user_id, REGULAR_ID);
    assert.equal(loggedRequests[0].request_type, 'nutrition_advisor');
    assert.ok(['success', 'fallback'].includes(loggedRequests[0].status));
  } finally {
    User.findById = origFindById;
    Meal.find = origMealFind;
    Activity.find = origActFind;
    AiRequestLog.create = origAiCreate;
    await new Promise(resolve => server.close(resolve));
  }
});

test('findOrCreateUser records last_login_at and last_active_at on login', async () => {
  const origFindOne = User.findOne;
  let saved = false;
  const existingUser = {
    google_id: 'g-123',
    email: 'dana@example.com',
    name: 'Old Name',
    avatar_url: null,
    last_login_at: null,
    last_active_at: null,
    async save() {
      saved = true;
      return this;
    }
  };
  User.findOne = async () => existingUser;

  try {
    const user = await findOrCreateUser({
      googleId: 'g-123',
      email: 'dana@example.com',
      name: 'Dana New',
      avatarUrl: 'https://example.com/a.jpg'
    });
    assert.equal(saved, true);
    assert.equal(user.name, 'Dana New');
    assert.ok(user.last_login_at instanceof Date);
    assert.ok(user.last_active_at instanceof Date);
  } finally {
    User.findOne = origFindOne;
  }
});
