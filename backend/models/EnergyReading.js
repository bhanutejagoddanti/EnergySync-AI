const mongoose = require('mongoose');

/**
 * Hourly energy time-series. One document per device per hour.
 * Historical rows come from scripts/seedTimeseries.js, live rows are
 * accumulated every minute by services/telemetryRecorder.js.
 */
const energyReadingSchema = new mongoose.Schema({
    ts: { type: Date, required: true },              // start of the hour bucket
    equipmentId: { type: Number, required: true },
    zone: { type: String },
    kwh: { type: Number, default: 0 },
    cost: { type: Number, default: 0 },              // ₹ at the ToD rate of that hour
    rate: { type: Number, default: 0 },
    band: { type: String, enum: ['OFF_PEAK', 'NORMAL', 'PEAK'] },
    onMinutes: { type: Number, default: 0 },
    source: { type: String, enum: ['seed', 'live'], default: 'live' }
}, { versionKey: false });

energyReadingSchema.index({ equipmentId: 1, ts: 1 }, { unique: true });
energyReadingSchema.index({ ts: 1 });

module.exports = mongoose.model('EnergyReading', energyReadingSchema);
