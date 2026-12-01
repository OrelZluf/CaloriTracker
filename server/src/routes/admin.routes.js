const express = require('express');
const router = express.Router();
const { requireAuth, requireAdmin } = require('../middleware/auth.middleware');
const {
  listUsersWithStats,
  getUserDetail,
  getUserMeals
} = require('../services/admin.service');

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

module.exports = router;
