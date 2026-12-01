const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth.middleware');
const { upload, compressImage } = require('../middleware/upload.middleware');
const {
  analyzeMealImage,
  analyzeMealText,
  analyzeNutritionLabelImage,
  lookupBarcodeProduct
} = require('../services/ai.service');
const { logAiRequest } = require('../services/ai-usage.service');
const Meal = require('../models/Meal');

/**
 * GET /api/meals/barcode/:code
 * Lookup packaged food product by Israeli / international barcode (EAN-13 / EAN-8 / UPC).
 */
router.get('/barcode/:code', requireAuth, async (req, res) => {
  try {
    const code = String(req.params.code || '').trim();
    if (!/^\d{6,14}$/.test(code)) {
      return res.status(400).json({
        success: false,
        message: 'ברקוד לא תקין. יש להזין 6 עד 14 ספרות.'
      });
    }

    const analysis = await lookupBarcodeProduct(code);
    if (!analysis) {
      return res.status(404).json({
        success: false,
        message: 'המוצר לא נמצא במאגר הברקודים. מומלץ לצלם את טבלת הערכים התזונתיים שעל האריזה.'
      });
    }

    res.json({
      success: true,
      message: 'המוצר נמצא בהצלחה!',
      data: {
        analysis
      }
    });
  } catch (error) {
    console.error('Barcode lookup error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בחיפוש הברקוד.'
    });
  }
});

/**
 * POST /api/meals/analyze-label
 * Upload and analyze a nutrition facts label image with Gemini Vision.
 */
router.post('/analyze-label', requireAuth, upload.single('image'), compressImage, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'נדרשת תמונת תווית תזונתית לניתוח.'
      });
    }

    const analysis = await analyzeNutritionLabelImage(req.file.path);
    await logAiRequest({ userId: req.user._id, requestType: 'nutrition_label', status: 'success' });

    res.json({
      success: true,
      message: 'התווית התזונתית נותחה בהצלחה!',
      data: {
        analysis,
        image_path: req.file.filename
      }
    });
  } catch (error) {
    console.error('Analyze nutrition label error:', error);
    await logAiRequest({ userId: req.user._id, requestType: 'nutrition_label', status: 'error' });
    res.status(500).json({
      success: false,
      message: 'שגיאה בניתוח התווית התזונתית. אנא נסה שוב.'
    });
  }
});

/**
 * POST /api/meals/analyze-image
 * Upload and analyze a meal image with Gemini AI.
 */
router.post('/analyze-image', requireAuth, upload.single('image'), compressImage, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: 'נדרשת תמונה לניתוח.'
      });
    }

    const analysis = await analyzeMealImage(req.file.path);
    await logAiRequest({ userId: req.user._id, requestType: 'meal_image', status: 'success' });

    res.json({
      success: true,
      message: 'הארוחה נותחה בהצלחה!',
      data: {
        analysis,
        image_path: req.file.filename
      }
    });
  } catch (error) {
    console.error('Analyze image error:', error);
    await logAiRequest({ userId: req.user._id, requestType: 'meal_image', status: 'error' });
    res.status(500).json({
      success: false,
      message: 'שגיאה בניתוח התמונה. אנא נסה שוב.'
    });
  }
});

/**
 * POST /api/meals/analyze-text
 * Analyze a meal from text description with Gemini AI.
 */
router.post('/analyze-text', requireAuth, async (req, res) => {
  try {
    const { description } = req.body;

    if (!description || !description.trim()) {
      return res.status(400).json({
        success: false,
        message: 'נדרש תיאור הארוחה לניתוח.'
      });
    }

    const analysis = await analyzeMealText(description.trim());
    await logAiRequest({
      userId: req.user._id,
      requestType: 'meal_text',
      status: 'success',
      metadata: { text_length: description.trim().length }
    });

    res.json({
      success: true,
      message: 'הארוחה נותחה בהצלחה!',
      data: {
        analysis
      }
    });
  } catch (error) {
    console.error('Analyze text error:', error);
    await logAiRequest({ userId: req.user._id, requestType: 'meal_text', status: 'error' });
    res.status(500).json({
      success: false,
      message: 'שגיאה בניתוח תיאור הארוחה. אנא נסה שוב.'
    });
  }
});

/**
 * POST /api/meals
 * Save a meal with its ingredients to the database.
 */
router.post('/', requireAuth, async (req, res) => {
  try {
    const { title, meal_type, image_path, input_method, raw_input, ingredients, date, created_at, is_favorite } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({
        success: false,
        message: 'נדרש שם לארוחה.'
      });
    }

    if (!ingredients || !Array.isArray(ingredients) || ingredients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'נדרש לפחות מרכיב אחד לארוחה.'
      });
    }

    const validMealTypes = ['breakfast', 'lunch', 'dinner', 'snack', 'other'];
    if (meal_type && !validMealTypes.includes(meal_type)) {
      return res.status(400).json({
        success: false,
        message: 'סוג ארוחה לא תקין. הערכים המותרים: breakfast, lunch, dinner, snack, other.'
      });
    }

    // Optional custom date (YYYY-MM-DD or ISO string) — cannot be in the future
    let customCreatedAt = undefined;
    const rawDateInput = date || created_at;
    if (rawDateInput) {
      const todayStr = new Date().toISOString().split('T')[0];
      const targetDateStr = String(rawDateInput).split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)) {
        return res.status(400).json({
          success: false,
          message: 'פורמט תאריך לא תקין.'
        });
      }
      if (targetDateStr > todayStr) {
        return res.status(400).json({
          success: false,
          message: 'לא ניתן להוסיף ארוחה בתאריך עתידי.'
        });
      }
      if (targetDateStr !== todayStr) {
        customCreatedAt = new Date(`${targetDateStr}T12:00:00.000Z`);
      }
    }

    // Calculate totals from ingredients
    const totals = ingredients.reduce(
      (acc, ing) => {
        acc.calories += ing.calories || 0;
        acc.protein += ing.protein_grams || 0;
        acc.carbs += ing.carbs_grams || 0;
        acc.fat += ing.fat_grams || 0;
        return acc;
      },
      { calories: 0, protein: 0, carbs: 0, fat: 0 }
    );

    const mealPayload = {
      user_id: req.user._id,
      title: title.trim(),
      image_path: image_path || null,
      meal_type: meal_type || 'snack',
      total_calories: totals.calories,
      total_protein: totals.protein,
      total_carbs: totals.carbs,
      total_fat: totals.fat,
      input_method: input_method || 'text',
      raw_input: raw_input || null,
      is_favorite: Boolean(is_favorite),
      ingredients: ingredients.map(ing => ({
        name: ing.name,
        category: ing.category || 'other',
        estimated_grams: ing.estimated_grams || 0,
        calories: ing.calories || 0,
        protein_grams: ing.protein_grams || 0,
        carbs_grams: ing.carbs_grams || 0,
        fat_grams: ing.fat_grams || 0,
        fiber_grams: ing.fiber_grams || 0,
        sugar_grams: ing.sugar_grams || 0
      }))
    };

    if (customCreatedAt) {
      mealPayload.created_at = customCreatedAt;
    }

    const meal = await Meal.create(mealPayload);

    res.status(201).json({
      success: true,
      message: 'הארוחה נשמרה בהצלחה!',
      data: meal.toJSON()
    });
  } catch (error) {
    console.error('Save meal error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בשמירת הארוחה.'
    });
  }
});

/**
 * GET /api/meals
 * List meals with pagination and optional date or favorite filter.
 * Query params: page, limit, date (YYYY-MM-DD), favorite (true/false)
 */
router.get('/', requireAuth, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const offset = (page - 1) * limit;
    const { date, favorite } = req.query;

    const query = { user_id: req.user._id };

    if (favorite === 'true' || favorite === '1') {
      query.is_favorite = true;
    }

    if (date) {
      // Date filter for YYYY-MM-DD
      const startOfDay = new Date(date);
      startOfDay.setUTCHours(0, 0, 0, 0);
      
      const endOfDay = new Date(date);
      endOfDay.setUTCHours(23, 59, 59, 999);

      query.created_at = {
        $gte: startOfDay,
        $lte: endOfDay
      };
    }

    const [total, meals] = await Promise.all([
      Meal.countDocuments(query),
      Meal.find(query)
        .sort({ created_at: -1 })
        .skip(offset)
        .limit(limit)
    ]);

    res.json({
      success: true,
      data: {
        meals: meals.map(m => m.toJSON()),
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit)
        }
      }
    });
  } catch (error) {
    console.error('List meals error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת רשימת הארוחות.'
    });
  }
});

/**
 * PUT / PATCH /api/meals/:id/favorite
 * Toggle or set a meal's favorite status.
 */
async function handleToggleFavorite(req, res) {
  try {
    const meal = await Meal.findOne({ _id: req.params.id, user_id: req.user._id });
    if (!meal) {
      return res.status(404).json({
        success: false,
        message: 'הארוחה לא נמצאה.'
      });
    }

    if (typeof req.body?.is_favorite === 'boolean') {
      meal.is_favorite = req.body.is_favorite;
    } else {
      meal.is_favorite = !meal.is_favorite;
    }

    await meal.save();

    res.json({
      success: true,
      message: meal.is_favorite ? 'הארוחה נוספה למועדפים!' : 'הארוחה הוסרה מהמועדפים.',
      data: meal.toJSON()
    });
  } catch (error) {
    console.error('Toggle favorite meal error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בעדכון מועדפים.'
    });
  }
}

router.put('/:id/favorite', requireAuth, handleToggleFavorite);
router.patch('/:id/favorite', requireAuth, handleToggleFavorite);

/**
 * POST /api/meals/:id/clone
 * 1-Tap Re-log: Clone an existing meal with optional portion multiplier, meal_type, and date.
 */
router.post('/:id/clone', requireAuth, async (req, res) => {
  try {
    const sourceMeal = await Meal.findOne({ _id: req.params.id, user_id: req.user._id });
    if (!sourceMeal) {
      return res.status(404).json({
        success: false,
        message: 'הארוחה המקורית לא נמצאה.'
      });
    }

    const rawMultiplier = req.body?.multiplier !== undefined ? parseFloat(req.body.multiplier) : 1;
    if (isNaN(rawMultiplier) || rawMultiplier <= 0 || rawMultiplier > 10) {
      return res.status(400).json({
        success: false,
        message: 'מכפיל מנה חייב להיות מספר חיובי עד 10.'
      });
    }

    const validMealTypes = ['breakfast', 'lunch', 'dinner', 'snack', 'other'];
    const targetMealType = req.body?.meal_type || sourceMeal.meal_type || 'snack';
    if (!validMealTypes.includes(targetMealType)) {
      return res.status(400).json({
        success: false,
        message: 'סוג ארוחה לא תקין.'
      });
    }

    let customCreatedAt = undefined;
    const rawDateInput = req.body?.date || req.body?.created_at;
    if (rawDateInput) {
      const todayStr = new Date().toISOString().split('T')[0];
      const targetDateStr = String(rawDateInput).split('T')[0];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)) {
        return res.status(400).json({
          success: false,
          message: 'פורמט תאריך לא תקין.'
        });
      }
      if (targetDateStr > todayStr) {
        return res.status(400).json({
          success: false,
          message: 'לא ניתן להוסיף ארוחה בתאריך עתידי.'
        });
      }
      if (targetDateStr !== todayStr) {
        customCreatedAt = new Date(`${targetDateStr}T12:00:00.000Z`);
      }
    }

    const baseIngredients = sourceMeal.ingredients && sourceMeal.ingredients.length > 0
      ? sourceMeal.ingredients
      : [{
          name: sourceMeal.title,
          category: 'other',
          estimated_grams: 100,
          calories: sourceMeal.total_calories || 0,
          protein_grams: sourceMeal.total_protein || 0,
          carbs_grams: sourceMeal.total_carbs || 0,
          fat_grams: sourceMeal.total_fat || 0,
          fiber_grams: 0,
          sugar_grams: 0
        }];

    const scaledIngredients = baseIngredients.map(ing => ({
      name: ing.name,
      category: ing.category || 'other',
      estimated_grams: Math.round((ing.estimated_grams || 0) * rawMultiplier),
      calories: Math.round((ing.calories || 0) * rawMultiplier),
      protein_grams: Math.round((ing.protein_grams || 0) * rawMultiplier),
      carbs_grams: Math.round((ing.carbs_grams || 0) * rawMultiplier),
      fat_grams: Math.round((ing.fat_grams || 0) * rawMultiplier),
      fiber_grams: Math.round((ing.fiber_grams || 0) * rawMultiplier),
      sugar_grams: Math.round((ing.sugar_grams || 0) * rawMultiplier)
    }));

    const totals = scaledIngredients.reduce(
      (acc, ing) => {
        acc.calories += ing.calories;
        acc.protein += ing.protein_grams;
        acc.carbs += ing.carbs_grams;
        acc.fat += ing.fat_grams;
        return acc;
      },
      { calories: 0, protein: 0, carbs: 0, fat: 0 }
    );

    const clonedPayload = {
      user_id: req.user._id,
      title: sourceMeal.title,
      image_path: sourceMeal.image_path || null,
      meal_type: targetMealType,
      total_calories: totals.calories,
      total_protein: totals.protein,
      total_carbs: totals.carbs,
      total_fat: totals.fat,
      input_method: sourceMeal.input_method || 'text',
      raw_input: sourceMeal.raw_input || sourceMeal.title,
      // Re-logged copies are plain log entries; only the source stays in favorites
      is_favorite: false,
      ingredients: scaledIngredients
    };

    if (customCreatedAt) {
      clonedPayload.created_at = customCreatedAt;
    }

    const clonedMeal = await Meal.create(clonedPayload);

    res.status(201).json({
      success: true,
      message: 'הארוחה נוספה מחדש בהצלחה!',
      data: clonedMeal.toJSON()
    });
  } catch (error) {
    console.error('Clone meal error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בשכפול הארוחה.'
    });
  }
});

/**
 * GET /api/meals/:id
 * Get a single meal with its ingredients.
 */
router.get('/:id', requireAuth, async (req, res) => {
  try {
    const meal = await Meal.findOne({ _id: req.params.id, user_id: req.user._id });

    if (!meal) {
      return res.status(404).json({
        success: false,
        message: 'הארוחה לא נמצאה.'
      });
    }

    res.json({
      success: true,
      data: meal.toJSON()
    });
  } catch (error) {
    console.error('Get meal error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בטעינת פרטי הארוחה.'
    });
  }
});

/**
 * PUT /api/meals/:id
 * Update a meal's type and ingredients, recalculating totals.
 */
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const { title, meal_type, ingredients, is_favorite } = req.body;

    const meal = await Meal.findOne({ _id: req.params.id, user_id: req.user._id });
    if (!meal) {
      return res.status(404).json({
        success: false,
        message: 'הארוחה לא נמצאה.'
      });
    }

    if (title && typeof title === 'string' && title.trim()) {
      meal.title = title.trim();
    }

    if (typeof is_favorite === 'boolean') {
      meal.is_favorite = is_favorite;
    }

    if (meal_type) {
      const validMealTypes = ['breakfast', 'lunch', 'dinner', 'snack', 'other'];
      if (!validMealTypes.includes(meal_type)) {
        return res.status(400).json({
          success: false,
          message: 'סוג ארוחה לא תקין.'
        });
      }
      meal.meal_type = meal_type;
    }

    if (ingredients && Array.isArray(ingredients)) {
      // Calculate totals from ingredients
      const totals = ingredients.reduce(
        (acc, ing) => {
          acc.calories += ing.calories || 0;
          acc.protein += ing.protein_grams || 0;
          acc.carbs += ing.carbs_grams || 0;
          acc.fat += ing.fat_grams || 0;
          return acc;
        },
        { calories: 0, protein: 0, carbs: 0, fat: 0 }
      );

      meal.total_calories = totals.calories;
      meal.total_protein = totals.protein;
      meal.total_carbs = totals.carbs;
      meal.total_fat = totals.fat;

      meal.ingredients = ingredients.map(ing => ({
        name: ing.name,
        category: ing.category || 'other',
        estimated_grams: ing.estimated_grams || 0,
        calories: ing.calories || 0,
        protein_grams: ing.protein_grams || 0,
        carbs_grams: ing.carbs_grams || 0,
        fat_grams: ing.fat_grams || 0,
        fiber_grams: ing.fiber_grams || 0,
        sugar_grams: ing.sugar_grams || 0
      }));
    }

    await meal.save();

    res.json({
      success: true,
      message: 'הארוחה עודכנה בהצלחה!',
      data: meal.toJSON()
    });
  } catch (error) {
    console.error('Update meal error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה בעדכון הארוחה.'
    });
  }
});

/**
 * DELETE /api/meals/:id
 * Delete a meal.
 */
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const result = await Meal.findOneAndDelete({ _id: req.params.id, user_id: req.user._id });

    if (!result) {
      return res.status(404).json({
        success: false,
        message: 'הארוחה לא נמצאה.'
      });
    }

    res.json({
      success: true,
      message: 'הארוחה נמחקה בהצלחה!'
    });
  } catch (error) {
    console.error('Delete meal error:', error);
    res.status(500).json({
      success: false,
      message: 'שגיאה במחיקת הארוחה.'
    });
  }
});

module.exports = router;
