const mongoose = require('mongoose');

/** Singleton settings document (key: 'global'). */
const appSettingsSchema = new mongoose.Schema({
    key: { type: String, default: 'global', unique: true },
    autoOptimize: { type: Boolean, default: false },
    comfortMinAcTemp: { type: Number, default: 24 },
    maxLoadKw: { type: Number, default: 6 },           // autopilot sheds load above this total draw   // optimiser raises AC setpoint to this in peak
    monthlyBudget: { type: Number, default: null },    // ₹; null = last full month's bill
    carbonTargetKg: { type: Number, default: null }    // kg/month; null = 10% below 6-month average
}, { timestamps: true, versionKey: false });

appSettingsSchema.statics.get = async function () {
    return this.findOneAndUpdate({ key: 'global' }, { $setOnInsert: { key: 'global' } }, { upsert: true, returnDocument: 'after' });
};

module.exports = mongoose.model('AppSettings', appSettingsSchema);
