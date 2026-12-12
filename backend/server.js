require('dotenv').config({ quiet: true });
const path = require('path');
const fs = require('fs');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const { notFound, errorHandler } = require('./middleware/http');

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const isProd = process.env.NODE_ENV === 'production';

// ── Middleware ──────────────────────────────────────────────────────────────
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(compression());
const allowedOrigins = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : true }));
app.use(express.json({ limit: '100kb' }));
app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false }));
app.use('/api/ai', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many AI requests, slow down.' } }));

// Fail fast with 503 while the database is (re)connecting
app.use('/api', (req, res, next) => {
    if (req.path === '/health' || mongoose.connection.readyState === 1) return next();
    res.status(503).json({ message: 'Database not connected yet, retry shortly' });
});

// ── Routes ──────────────────────────────────────────────────────────────────
const mqttManager = require('./services/mqttManager');
app.get('/api/health', (req, res) => {
    res.json({
        status: 'active', message: 'EnergiSync Backend is running', uptime: Math.round(process.uptime()),
        database: ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState],
        mqtt: mqttManager.connected ? 'connected' : 'disconnected',
        ai: require('./services/aiService').loadApiKeys().length ? 'gemini' : 'rules-only',
    });
});
app.use('/api/equipment', require('./routes/equipment'));
app.use('/api/zones', require('./routes/zones'));
app.use('/api/ai', require('./routes/ai'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/optimizer', require('./routes/optimizer'));
app.use('/api/campus', require('./routes/campus'));
app.use('/api', notFound);

// Serve the built web app (MobileApp/dist) so one process can run everything in production
const webDist = path.resolve(__dirname, process.env.WEB_DIST || '../MobileApp/dist');
if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { maxAge: isProd ? '1h' : 0, index: false }));
    app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(webDist, 'index.html')));
    console.log(`🌐 Serving web app from ${webDist}`);
}
app.use(errorHandler);

// ── Background services ───────────────────────────────────────────────────
const { startScheduler, stopScheduler } = require('./scheduler');
const recorder = require('./services/telemetryRecorder');
const optimizer = require('./services/optimizer');
let jobsStarted = false;
const startJobs = () => {
    if (jobsStarted) return;
    jobsStarted = true;
    startScheduler();
    recorder.start();
    optimizer.startAutopilot();
};

const connectWithRetry = () => {
    mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/energisync', { serverSelectionTimeoutMS: 30000, socketTimeoutMS: 45000 })
        .then(() => { console.log('✅ Connected to MongoDB'); startJobs(); })
        .catch((err) => {
            console.error('❌ MongoDB connection error:', err.message, '— retrying in 5 s');
            setTimeout(connectWithRetry, 5000);
        });
};

const server = app.listen(PORT, (err) => {
    if (err) {
        // e.g. another EnergiSync instance already owns the port — don't start a second set of background jobs
        console.error(`❌ Cannot listen on port ${PORT}: ${err.code === 'EADDRINUSE' ? 'port already in use (is another backend running?)' : err.message}`);
        process.exit(1);
    }
    console.log(`🚀 EnergiSync API running on port ${PORT} (${isProd ? 'production' : 'development'})`);
    connectWithRetry();
    mqttManager.connect();
});

const shutdown = (signal) => {
    console.log(`\n${signal} received, shutting down...`);
    stopScheduler(); recorder.stop(); optimizer.stopAutopilot(); mqttManager.end();
    server.close(() => mongoose.connection.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = app;
