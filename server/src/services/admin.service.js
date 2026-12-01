const mongoose = require('mongoose');
const User = require('../models/User');
const Meal = require('../models/Meal');
const Activity = require('../models/Activity');
const DailyInsight = require('../models/DailyInsight');
const AiRequestLog = require('../models/AiRequestLog');

const AI_REQUEST_TYPES = AiRequestLog.AI_REQUEST_TYPES;

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toUtcDateStr(date) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toISOString().split('T')[0];
}

function shiftUtcDateStr(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().split('T')[0];
}

function createEmptyAiBreakdown() {
  return AI_REQUEST_TYPES.reduce((acc, type) => {
    acc[type] = 0;
    return acc;
  }, {});
}

/**
 * Calculate current active streak and all-time longest streak from YYYY-MM-DD meal date strings.
 * A streak remains active if the user logged today OR yesterday.
 */
function calculateUserStreaks(dateStrings = [], referenceDateStr = toUtcDateStr(new Date())) {
  const validUnique = Array.from(
    new Set(
      (dateStrings || []).filter(d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    )
  ).sort();

  if (validUnique.length === 0) {
    return { current_streak: 0, longest_streak: 0 };
  }

  const dateSet = new Set(validUnique);

  // Longest streak
  let longest = 1;
  let run = 1;
  for (let i = 1; i < validUnique.length; i++) {
    const prevExpected = shiftUtcDateStr(validUnique[i], -1);
    if (validUnique[i - 1] === prevExpected) {
      run++;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  // Current streak (starting today, or yesterday if today has no meal yet)
  let current = 0;
  let cursor = null;
  if (dateSet.has(referenceDateStr)) {
    cursor = referenceDateStr;
  } else {
    const yesterdayStr = shiftUtcDateStr(referenceDateStr, -1);
    if (dateSet.has(yesterdayStr)) {
      cursor = yesterdayStr;
    }
  }

  while (cursor && dateSet.has(cursor)) {
    current++;
    cursor = shiftUtcDateStr(cursor, -1);
  }

  return {
    current_streak: current,
    longest_streak: longest
  };
}

function getEffectiveLastSeen(userObj, lastMealAt, lastActivityAt) {
  const timestamps = [
    userObj.last_login_at,
    userObj.last_active_at,
    lastMealAt,
    lastActivityAt
  ]
    .filter(Boolean)
    .map(d => new Date(d).getTime())
    .filter(ms => !Number.isNaN(ms));

  if (timestamps.length === 0) return null;
  return new Date(Math.max(...timestamps)).toISOString();
}

/**
 * Fetch registered users with search, sorting, pagination, streak, meal counts,
 * login/activity timestamps, and AI model request counts.
 */
async function listUsersWithStats({
  search = '',
  sort = 'last_login',
  page = 1,
  limit = 50
} = {}) {
  const trimmedSearch = String(search || '').trim();
  const filter = {};

  if (trimmedSearch) {
    const regex = new RegExp(escapeRegex(trimmedSearch), 'i');
    filter.$or = [{ name: regex }, { email: regex }];
  }

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const todayStr = toUtcDateStr(now);

  const [
    users,
    totalUsersAll,
    totalMealsAll,
    totalAiAll,
    totalAi30d,
    activeRecentUserIdsFromUsers,
    activeRecentUserIdsFromMeals
  ] = await Promise.all([
    User.find(filter).lean(),
    User.countDocuments({}),
    Meal.countDocuments({}),
    AiRequestLog.countDocuments({}),
    AiRequestLog.countDocuments({ created_at: { $gte: thirtyDaysAgo } }),
    User.distinct('_id', {
      $or: [
        { last_login_at: { $gte: sevenDaysAgo } },
        { last_active_at: { $gte: sevenDaysAgo } }
      ]
    }),
    Meal.distinct('user_id', { created_at: { $gte: sevenDaysAgo } })
  ]);

  const activeSet = new Set([
    ...activeRecentUserIdsFromUsers.map(id => String(id)),
    ...activeRecentUserIdsFromMeals.map(id => String(id))
  ]);

  const userIds = users.map(u => u._id);

  const [mealAgg, activityAgg, insightAgg, aiAgg] = userIds.length > 0
    ? await Promise.all([
        Meal.aggregate([
          { $match: { user_id: { $in: userIds } } },
          {
            $group: {
              _id: '$user_id',
              meals_count: { $sum: 1 },
              last_meal_at: { $max: '$created_at' },
              meal_dates: {
                $addToSet: {
                  $dateToString: { format: '%Y-%m-%d', date: '$created_at' }
                }
              },
              ai_meal_methods_count: {
                $sum: {
                  $cond: [{ $in: ['$input_method', ['image', 'text', 'label']] }, 1, 0]
                }
              }
            }
          }
        ]),
        Activity.aggregate([
          { $match: { user_id: { $in: userIds } } },
          {
            $group: {
              _id: '$user_id',
              activities_count: { $sum: 1 },
              last_activity_at: { $max: '$created_at' },
              ai_activity_methods_count: {
                $sum: {
                  $cond: [{ $eq: ['$input_method', 'text'] }, 1, 0]
                }
              }
            }
          }
        ]),
        DailyInsight.aggregate([
          { $match: { user_id: { $in: userIds } } },
          {
            $group: {
              _id: '$user_id',
              insights_count: { $sum: 1 }
            }
          }
        ]),
        AiRequestLog.aggregate([
          { $match: { user_id: { $in: userIds } } },
          {
            $group: {
              _id: { user_id: '$user_id', request_type: '$request_type' },
              count: { $sum: 1 },
              last_at: { $max: '$created_at' }
            }
          }
        ])
      ])
    : [[], [], [], []];

  const mealMap = new Map(mealAgg.map(r => [String(r._id), r]));
  const activityMap = new Map(activityAgg.map(r => [String(r._id), r]));
  const insightMap = new Map(insightAgg.map(r => [String(r._id), r.insights_count || 0]));

  const aiMap = new Map();
  for (const row of aiAgg) {
    const uid = String(row._id.user_id);
    if (!aiMap.has(uid)) {
      aiMap.set(uid, {
        total: 0,
        by_type: createEmptyAiBreakdown(),
        last_request_at: null
      });
    }
    const entry = aiMap.get(uid);
    const type = row._id.request_type;
    entry.total += row.count;
    if (Object.prototype.hasOwnProperty.call(entry.by_type, type)) {
      entry.by_type[type] += row.count;
    }
    if (row.last_at && (!entry.last_request_at || row.last_at > entry.last_request_at)) {
      entry.last_request_at = row.last_at;
    }
  }

  const enrichedUsers = users.map(u => {
    const uid = String(u._id);
    const mealStats = mealMap.get(uid);
    const actStats = activityMap.get(uid);
    const insightsCount = insightMap.get(uid) || 0;
    const aiStats = aiMap.get(uid) || {
      total: 0,
      by_type: createEmptyAiBreakdown(),
      last_request_at: null
    };

    const streaks = calculateUserStreaks(mealStats?.meal_dates || [], todayStr);
    const lastSeenAt = getEffectiveLastSeen(u, mealStats?.last_meal_at, actStats?.last_activity_at);

    const estimatedHistoricalAiCalls =
      (mealStats?.ai_meal_methods_count || 0) +
      (actStats?.ai_activity_methods_count || 0) +
      insightsCount;

    return {
      id: uid,
      name: u.name,
      email: u.email,
      avatar_url: u.avatar_url || null,
      daily_calorie_goal: u.daily_calorie_goal || 2000,
      height_cm: u.height_cm ?? null,
      weight_kg: u.weight_kg ?? null,
      age: u.age ?? null,
      gender: u.gender ?? null,
      created_at: u.created_at,
      last_login_at: u.last_login_at || null,
      last_active_at: u.last_active_at || null,
      last_seen_at: lastSeenAt,
      last_meal_at: mealStats?.last_meal_at || null,
      meals_count: mealStats?.meals_count || 0,
      activities_count: actStats?.activities_count || 0,
      insights_count: insightsCount,
      current_streak: streaks.current_streak,
      longest_streak: streaks.longest_streak,
      ai_requests_total: aiStats.total,
      ai_requests_by_type: aiStats.by_type,
      last_ai_request_at: aiStats.last_request_at,
      estimated_historical_ai_calls: estimatedHistoricalAiCalls
    };
  });

  // Sort results
  const dateMs = val => (val ? new Date(val).getTime() : 0);
  enrichedUsers.sort((a, b) => {
    switch (sort) {
      case 'created_at':
        return dateMs(b.created_at) - dateMs(a.created_at);
      case 'meals_count':
        return b.meals_count - a.meals_count || dateMs(b.last_seen_at) - dateMs(a.last_seen_at);
      case 'ai_requests':
        return b.ai_requests_total - a.ai_requests_total || b.estimated_historical_ai_calls - a.estimated_historical_ai_calls;
      case 'streak':
        return b.current_streak - a.current_streak || b.longest_streak - a.longest_streak;
      case 'name':
        return String(a.name || '').localeCompare(String(b.name || ''), 'he');
      case 'last_login':
      default:
        return (
          dateMs(b.last_login_at || b.last_active_at || b.last_seen_at || b.created_at) -
          dateMs(a.last_login_at || a.last_active_at || a.last_seen_at || a.created_at)
        );
    }
  });

  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
  const total = enrichedUsers.length;
  const start = (safePage - 1) * safeLimit;
  const paginatedUsers = enrichedUsers.slice(start, start + safeLimit);

  return {
    overview: {
      total_users: totalUsersAll,
      active_last_7_days: activeSet.size,
      total_meals: totalMealsAll,
      total_ai_requests: totalAiAll,
      ai_requests_last_30_days: totalAi30d
    },
    users: paginatedUsers,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      total_pages: Math.max(1, Math.ceil(total / safeLimit))
    }
  };
}

/**
 * Fetch detailed analytics, meals, streak, login history, and AI usage breakdown for a single user.
 */
async function getUserDetail(userId, { mealsPage = 1, mealsLimit = 20, date = null } = {}) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return null;
  }

  const user = await User.findById(userId).lean();
  if (!user) return null;

  const objectId = user._id;
  const now = new Date();
  const todayStr = toUtcDateStr(now);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const mealFilter = { user_id: objectId };
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const startOfDay = new Date(`${date}T00:00:00.000Z`);
    const endOfDay = new Date(`${date}T23:59:59.999Z`);
    mealFilter.created_at = { $gte: startOfDay, $lte: endOfDay };
  }

  const safePage = Math.max(1, parseInt(mealsPage, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, parseInt(mealsLimit, 10) || 20));
  const skip = (safePage - 1) * safeLimit;

  const [
    allUserMealsMeta,
    filteredMealsTotal,
    recentMealsDocs,
    activitiesStats,
    insightsCount,
    aiByTypeStatus,
    aiLast7dCount,
    aiLast30dCount,
    recentAiDocs
  ] = await Promise.all([
    Meal.find({ user_id: objectId })
      .select('created_at total_calories input_method')
      .lean(),
    Meal.countDocuments(mealFilter),
    Meal.find(mealFilter)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(safeLimit),
    Activity.aggregate([
      { $match: { user_id: objectId } },
      {
        $group: {
          _id: null,
          total_activities: { $sum: 1 },
          total_calories_burned: { $sum: '$calories_burned' },
          last_activity_at: { $max: '$created_at' },
          ai_activity_text_count: {
            $sum: { $cond: [{ $eq: ['$input_method', 'text'] }, 1, 0] }
          }
        }
      }
    ]),
    DailyInsight.countDocuments({ user_id: objectId }),
    AiRequestLog.aggregate([
      { $match: { user_id: objectId } },
      {
        $group: {
          _id: { request_type: '$request_type', status: '$status' },
          count: { $sum: 1 },
          last_at: { $max: '$created_at' }
        }
      }
    ]),
    AiRequestLog.countDocuments({ user_id: objectId, created_at: { $gte: sevenDaysAgo } }),
    AiRequestLog.countDocuments({ user_id: objectId, created_at: { $gte: thirtyDaysAgo } }),
    AiRequestLog.find({ user_id: objectId })
      .sort({ created_at: -1 })
      .limit(25)
  ]);

  // Compute meal stats & streaks
  const mealDates = [];
  const mealsByInputMethod = {
    image: 0,
    text: 0,
    label: 0,
    barcode: 0,
    manual: 0,
    other: 0
  };
  let mealsLast7Days = 0;
  let mealsLast30Days = 0;
  let lastMealAt = null;
  const caloriesByDay7d = new Map();

  for (const m of allUserMealsMeta) {
    if (m.created_at) {
      const created = new Date(m.created_at);
      const dateStr = toUtcDateStr(created);
      mealDates.push(dateStr);

      if (!lastMealAt || created > lastMealAt) {
        lastMealAt = created;
      }
      if (created >= sevenDaysAgo) {
        mealsLast7Days++;
        caloriesByDay7d.set(dateStr, (caloriesByDay7d.get(dateStr) || 0) + (m.total_calories || 0));
      }
      if (created >= thirtyDaysAgo) {
        mealsLast30Days++;
      }
    }

    const method = m.input_method || 'other';
    if (Object.prototype.hasOwnProperty.call(mealsByInputMethod, method)) {
      mealsByInputMethod[method]++;
    } else {
      mealsByInputMethod.other++;
    }
  }

  const streaks = calculateUserStreaks(mealDates, todayStr);
  const daysWithCalories7d = caloriesByDay7d.size;
  const totalCalories7d = Array.from(caloriesByDay7d.values()).reduce((sum, c) => sum + c, 0);
  const avgDailyCalories7d = daysWithCalories7d > 0 ? Math.round(totalCalories7d / daysWithCalories7d) : 0;

  // Build AI usage breakdown
  const byType = createEmptyAiBreakdown();
  const byStatus = { success: 0, fallback: 0, error: 0 };
  let totalAiRequests = 0;
  let lastAiRequestAt = null;

  for (const row of aiByTypeStatus) {
    const { request_type, status } = row._id;
    totalAiRequests += row.count;
    if (Object.prototype.hasOwnProperty.call(byType, request_type)) {
      byType[request_type] += row.count;
    }
    if (Object.prototype.hasOwnProperty.call(byStatus, status)) {
      byStatus[status] += row.count;
    }
    if (row.last_at && (!lastAiRequestAt || row.last_at > lastAiRequestAt)) {
      lastAiRequestAt = row.last_at;
    }
  }

  const actRow = activitiesStats[0] || {
    total_activities: 0,
    total_calories_burned: 0,
    last_activity_at: null,
    ai_activity_text_count: 0
  };

  const estimatedHistoricalAiCalls =
    mealsByInputMethod.image +
    mealsByInputMethod.text +
    mealsByInputMethod.label +
    (actRow.ai_activity_text_count || 0) +
    insightsCount;

  const lastSeenAt = getEffectiveLastSeen(user, lastMealAt, actRow.last_activity_at);

  return {
    user: {
      id: String(user._id),
      name: user.name,
      email: user.email,
      avatar_url: user.avatar_url || null,
      daily_calorie_goal: user.daily_calorie_goal || 2000,
      height_cm: user.height_cm ?? null,
      weight_kg: user.weight_kg ?? null,
      age: user.age ?? null,
      gender: user.gender ?? null,
      macro_protein_g: user.macro_protein_g ?? null,
      macro_carbs_g: user.macro_carbs_g ?? null,
      macro_fat_g: user.macro_fat_g ?? null,
      water_glass_ml: user.water_glass_ml ?? 250,
      water_bottle_ml: user.water_bottle_ml ?? 500,
      apple_watch_connected: Boolean(user.apple_watch_token),
      created_at: user.created_at,
      updated_at: user.updated_at,
      last_login_at: user.last_login_at || null,
      last_active_at: user.last_active_at || null,
      last_seen_at: lastSeenAt
    },
    stats: {
      current_streak: streaks.current_streak,
      longest_streak: streaks.longest_streak,
      total_meals: allUserMealsMeta.length,
      meals_last_7_days: mealsLast7Days,
      meals_last_30_days: mealsLast30Days,
      avg_daily_calories_7d: avgDailyCalories7d,
      meals_by_input_method: mealsByInputMethod,
      total_activities: actRow.total_activities || 0,
      total_calories_burned: Math.round(actRow.total_calories_burned || 0),
      total_insights: insightsCount,
      last_meal_at: lastMealAt
    },
    ai_usage: {
      total_requests: totalAiRequests,
      last_7_days: aiLast7dCount,
      last_30_days: aiLast30dCount,
      by_type: byType,
      by_status: byStatus,
      last_request_at: lastAiRequestAt,
      estimated_historical_ai_calls: estimatedHistoricalAiCalls,
      recent_requests: recentAiDocs.map(doc => (typeof doc.toJSON === 'function' ? doc.toJSON() : doc))
    },
    meals: recentMealsDocs.map(m => (typeof m.toJSON === 'function' ? m.toJSON() : m)),
    meals_pagination: {
      page: safePage,
      limit: safeLimit,
      total: filteredMealsTotal,
      total_pages: Math.max(1, Math.ceil(filteredMealsTotal / safeLimit))
    }
  };
}

/**
 * Fetch paginated meals for a specific user (admin view).
 */
async function getUserMeals(userId, { page = 1, limit = 20, date = null } = {}) {
  if (!mongoose.Types.ObjectId.isValid(userId)) {
    return null;
  }

  const userExists = await User.exists({ _id: userId });
  if (!userExists) return null;

  const safePage = Math.max(1, parseInt(page, 10) || 1);
  const safeLimit = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
  const skip = (safePage - 1) * safeLimit;

  const query = { user_id: userId };
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
    const startOfDay = new Date(`${date}T00:00:00.000Z`);
    const endOfDay = new Date(`${date}T23:59:59.999Z`);
    query.created_at = { $gte: startOfDay, $lte: endOfDay };
  }

  const [total, meals] = await Promise.all([
    Meal.countDocuments(query),
    Meal.find(query)
      .sort({ created_at: -1 })
      .skip(skip)
      .limit(safeLimit)
  ]);

  return {
    meals: meals.map(m => (typeof m.toJSON === 'function' ? m.toJSON() : m)),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      total_pages: Math.max(1, Math.ceil(total / safeLimit))
    }
  };
}

module.exports = {
  calculateUserStreaks,
  listUsersWithStats,
  getUserDetail,
  getUserMeals
};
