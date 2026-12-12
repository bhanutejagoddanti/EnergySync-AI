const mongoose = require('mongoose');

/** Audit trail of every automated or AI-driven device action. */
const automationLogSchema = new mongoose.Schema({
    source: { type: String, enum: ['ai', 'optimizer', 'scheduler', 'user', 'device'], required: true },
    action: { type: String, required: true },     // ON | OFF | SET | SCHEDULE | INFO
    equipmentId: { type: Number },
    equipmentName: { type: String },
    detail: { type: String },
    estimatedSavings: { type: Number, default: 0 }, // ₹ estimated by the optimiser
    kwhSaved: { type: Number, default: 0 }
}, { timestamps: true, versionKey: false });

automationLogSchema.index({ createdAt: -1 });

module.exports = mongoose.model('AutomationLog', automationLogSchema);
