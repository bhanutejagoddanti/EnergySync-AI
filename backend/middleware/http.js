/** Wrap async route handlers so rejections reach the error middleware. */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

const notFound = (req, res) => res.status(404).json({ message: `Route ${req.method} ${req.originalUrl} not found` });

// eslint-disable-next-line no-unused-vars
const errorHandler = (err, req, res, next) => {
    const status = err.status || (err.name === 'ValidationError' || err.name === 'CastError' ? 400 : 500);
    if (status >= 500) console.error(`❌ ${req.method} ${req.originalUrl}:`, err);
    res.status(status).json({ message: status >= 500 && process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message });
};

const RANGES = ['today', '24h', '48h', '7d', '14d', '30d', '90d', '180d', 'mtd'];
const pickRange = (value, fallback = '30d') => (RANGES.includes(value) ? value : fallback);

module.exports = { ah, HttpError, notFound, errorHandler, pickRange };
