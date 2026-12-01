const path = require('path');
const fs = require('fs');

// Load environment variables
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const express = require('express');
const cors = require('cors');
const { initializeDatabase, ensureDatabaseConnection } = require('./config/database');

const app = express();

// ---------------------
// Middleware
// ---------------------

// CORS configuration
const allowedOrigins = [
  'http://localhost:4200',
  'http://127.0.0.1:4200',
  'https://calori-tracker-sigma.vercel.app',
];
// Allow Render or Vercel deployment URL if set
if (process.env.RENDER_EXTERNAL_URL) {
  allowedOrigins.push(process.env.RENDER_EXTERNAL_URL);
}
if (process.env.VERCEL_URL) {
  allowedOrigins.push(`https://${process.env.VERCEL_URL}`);
}

app.use((req, res, next) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  next();
});

app.use(cors({
  origin: allowedOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

// Body parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve uploaded images as static files
// In Vercel, the filesystem is read-only except for /tmp
const uploadDir = process.env.VERCEL ? '/tmp/uploads' : (process.env.UPLOAD_DIR || './uploads');
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (err) {
  console.warn('Could not create upload directory. This is expected in some serverless environments:', err.message);
}
app.use('/uploads', express.static(path.resolve(uploadDir)));

// ---------------------
// Routes
// ---------------------

const authRoutes = require('./routes/auth.routes');
const dashboardRoutes = require('./routes/dashboard.routes');
const mealsRoutes = require('./routes/meals.routes');
const activityRoutes = require('./routes/activity.routes');
const insightRoutes = require('./routes/insight.routes');
const weightRoutes = require('./routes/weight.routes');
const waterRoutes = require('./routes/water.routes');
const advisorRoutes = require('./routes/advisor.routes');
const appleHealthRoutes = require('./routes/apple-health.routes');
const adminRoutes = require('./routes/admin.routes');
const notificationsRoutes = require('./routes/notifications.routes');

app.use('/api/auth', ensureDatabaseConnection, authRoutes);
app.use('/api/dashboard', ensureDatabaseConnection, dashboardRoutes);
app.use('/api/meals', ensureDatabaseConnection, mealsRoutes);
app.use('/api/activities', ensureDatabaseConnection, activityRoutes);
app.use('/api/insights', ensureDatabaseConnection, insightRoutes);
app.use('/api/weight', ensureDatabaseConnection, weightRoutes);
app.use('/api/water', ensureDatabaseConnection, waterRoutes);
app.use('/api/advisor', ensureDatabaseConnection, advisorRoutes);
app.use('/api/apple-health', ensureDatabaseConnection, appleHealthRoutes);
app.use('/api/admin', ensureDatabaseConnection, adminRoutes);
app.use('/api/notifications', ensureDatabaseConnection, notificationsRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'CaloriTrack API is running',
    timestamp: new Date().toISOString()
  });
});

// ---------------------
// Error Handling
// ---------------------

// Handle multer errors
app.use((err, req, res, next) => {
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({
      success: false,
      message: 'הקובץ גדול מדי. הגודל המקסימלי הוא 10MB.'
    });
  }

  if (err.message && err.message.includes('סוג קובץ לא נתמך')) {
    return res.status(400).json({
      success: false,
      message: err.message
    });
  }

  next(err);
});

// Global error handler
app.use((err, req, res, _next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    message: 'שגיאת שרת פנימית. אנא נסה שוב מאוחר יותר.'
  });
});

// Serve Angular frontend in production
const clientDistPath = path.join(__dirname, '..', '..', 'client', 'dist', 'client', 'browser');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  // SPA fallback - serve index.html for non-API routes
  app.get('*', (req, res) => {
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
} else {
  // Handle 404 (dev mode – no built frontend)
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      message: 'הנתיב המבוקש לא נמצא.'
    });
  });
}

// ---------------------
// Start Server
// ---------------------

const PORT = process.env.PORT || 3000;

// Initialize database then start listening
try {
  initializeDatabase();
  
  // Only listen to a port if NOT running in Vercel's serverless environment
  if (!process.env.VERCEL) {
    app.listen(PORT, () => {
      console.log(`CaloriTrack server running on port ${PORT}`);
      console.log(`API available at http://localhost:${PORT}/api`);
    });
  }
} catch (error) {
  console.error('Failed to start server:', error);
  if (!process.env.VERCEL) {
    process.exit(1);
  }
}

module.exports = app;
