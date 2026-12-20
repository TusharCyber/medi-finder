const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const env = require('./config/env');
const { version: appVersion } = require('../package.json');
const { errorHandler, AppError } = require('./utils/errors');

const authRoutes = require('./routes/auth.routes');
const caregiverRoutes = require('./routes/caregiver.routes');
const pharmacyRoutes = require('./routes/pharmacy.routes');
const catalogueRoutes = require('./routes/catalogue.routes');
const inventoryRoutes = require('./routes/inventory.routes');
const searchRoutes = require('./routes/search.routes');
const reservationRoutes = require('./routes/reservation.routes');
const billingRoutes = require('./routes/billing.routes');
const { router: reminderRoutes } = require('./routes/reminder.routes');
const adminRoutes = require('./routes/admin.routes');
const ocrRoutes = require('./routes/ocr.routes');
const locationRoutes = require('./routes/location.routes');

const app = express();

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Enforce HTTPS redirect in production only (allow HTTP on localhost for dev/test)
if (env.nodeEnv === 'production') {
  app.use((req, res, next) => {
    if (req.path === '/api/health') return next();
    const proto = req.headers['x-forwarded-proto'];
    if (!req.secure && proto !== 'https') {
      return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }
    return next();
  });
}

app.use(
  helmet({
    hsts:
      env.nodeEnv === 'production'
        ? { maxAge: 31536000, includeSubDomains: true, preload: true }
        : false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          "'wasm-unsafe-eval'",
          'https://www.gstatic.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://tile.openstreetmap.org',
          'https://*.tile.openstreetmap.org',
          'https://*.basemaps.cartocdn.com',
        ],
        mediaSrc: ["'self'", 'blob:'],
        connectSrc: [
          "'self'",
          'https://www.gstatic.com',
          'https://tile.openstreetmap.org',
          'https://*.tile.openstreetmap.org',
          'https://*.basemaps.cartocdn.com',
        ],
        workerSrc: ["'self'", 'blob:'],
      },
    },
  })
);

app.use(
  cors({
    origin: env.corsOrigin === '*' ? true : env.corsOrigin.split(',').map((s) => s.trim()),
    credentials: true,
  })
);

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: false, limit: '15mb' }));

if (env.nodeEnv !== 'test') {
  app.use(morgan('dev'));
}

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many API requests. Please try again shortly.',
    },
  },
});

app.use('/api', apiLimiter);

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'medifind-remind-backend',
    version: appVersion,
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/caregivers', caregiverRoutes);
app.use('/api/pharmacies', pharmacyRoutes);
app.use('/api/medicines', catalogueRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/reservations', reservationRoutes);
app.use('/api/bills', billingRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/ocr', ocrRoutes);
app.use('/api/locations', locationRoutes);

// Serve Flutter Web release bundle when built
const webBuildDir = path.resolve(__dirname, '../../frontend/build/web');
if (fs.existsSync(webBuildDir)) {
  app.use(
    express.static(webBuildDir, {
      setHeaders(res, filePath) {
        if (['index.html', 'flutter_bootstrap.js', 'main.dart.js'].includes(path.basename(filePath))) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }
    res.setHeader('Cache-Control', 'no-cache');
    return res.sendFile(path.join(webBuildDir, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'medifind-remind-backend',
      version: appVersion,
      health: '/api/health',
    });
  });
}

app.use((_req, _res, next) => {
  next(new AppError(404, 'Route not found', 'NOT_FOUND'));
});

app.use(errorHandler);

module.exports = app;
