/**
 * Converts a device's rated power + current setpoint into its actual draw.
 * Shared by the live recorder, the seeder, the optimiser and the API so every
 * number in the app is computed the same way.
 */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

const loadFactor = (eq) => {
    const value = Number(eq.value);
    const type = (eq.type || '').toLowerCase();
    const unit = eq.unit || '';

    if (type === 'cooling' && unit === '°C' && eq.maxScale && eq.maxScale > 15) {
        // Each 1°C above 20°C saves ~6% of compressor energy
        return clamp(1 - (value - 20) * 0.06, 0.45, 1.25);
    }
    if (unit === '%' && Number.isFinite(value) && value > 0) {
        return clamp(value / 100, 0.1, 1);
    }
    if (unit === 'Level' && Number.isFinite(value) && eq.maxScale) {
        return clamp(value / eq.maxScale, 0.2, 1);
    }
    return 1;
};

/** Current draw in watts (0 when OFF). */
const currentWatts = (eq) => (eq.status ? Math.round((eq.power || 0) * loadFactor(eq)) : 0);

module.exports = { loadFactor, currentWatts, clamp };
