const mongoose = require('mongoose');

/**
 * Site-wide hourly roll-up of EnergyReading (all devices summed per hour).
 * Campus totals, trends, billing and hourly profiles read this small collection
 * instead of scanning every device row. Kept in sync by the seeder and the live recorder.
 */
const siteHourlySchema = new mongoose.Schema({
    ts: { type: Date, required: true, unique: true },
    kwh: { type: Number, default: 0 },
    cost: { type: Number, default: 0 },
    peakKwh: { type: Number, default: 0 },
    normalKwh: { type: Number, default: 0 },
    offPeakKwh: { type: Number, default: 0 },
    peakCost: { type: Number, default: 0 },
    normalCost: { type: Number, default: 0 },
    offPeakCost: { type: Number, default: 0 },
}, { versionKey: false });

const bandField = { PEAK: 'peak', NORMAL: 'normal', OFF_PEAK: 'offPeak' };

/** Rebuild the roll-up from EnergyReading for ts >= from (default: everything). */
siteHourlySchema.statics.rebuild = async function (from = new Date(0)) {
    const EnergyReading = require('./EnergyReading');
    await this.deleteMany({ ts: { $gte: from } });
    const sumBand = (band, f) => ({ $sum: { $cond: [{ $eq: ['$band', band] }, `$${f}`, 0] } });
    await EnergyReading.aggregate([
        { $match: { ts: { $gte: from } } },
        {
            $group: {
                _id: '$ts', kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' },
                peakKwh: sumBand('PEAK', 'kwh'), normalKwh: sumBand('NORMAL', 'kwh'), offPeakKwh: sumBand('OFF_PEAK', 'kwh'),
                peakCost: sumBand('PEAK', 'cost'), normalCost: sumBand('NORMAL', 'cost'), offPeakCost: sumBand('OFF_PEAK', 'cost'),
            },
        },
        { $project: { _id: 0, ts: '$_id', kwh: 1, cost: 1, peakKwh: 1, normalKwh: 1, offPeakKwh: 1, peakCost: 1, normalCost: 1, offPeakCost: 1 } },
        { $merge: { into: this.collection.name, on: 'ts', whenMatched: 'replace', whenNotMatched: 'insert' } },
    ]).allowDiskUse(true);
};

siteHourlySchema.statics.bandField = bandField;

module.exports = mongoose.model('SiteHourly', siteHourlySchema);
