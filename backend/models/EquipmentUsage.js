const mongoose = require('mongoose');

const equipmentUsageSchema = new mongoose.Schema({
    equipmentId: {
        type: Number,
        required: true,
        ref: 'Equipment' // Keeping number ref to match the Equipment custom id logic
    },
    startTime: {
        type: Date,
        required: true,
        default: Date.now
    },
    endTime: {
        type: Date,
        default: null
    },
    durationHours: {
        type: Number,
        default: 0
    },
    energyConsumed: {
        type: Number,
        default: 0 // In kWh
    },
    cost: {
        type: Number,
        default: 0 // In currency
    },
    source: {
        type: String,
        enum: ['live', 'seed'],
        default: 'live'
    }
}, { timestamps: true });

equipmentUsageSchema.index({ equipmentId: 1, startTime: 1 });
equipmentUsageSchema.index({ startTime: 1 });
// fast lookup of a device's open (running) session
equipmentUsageSchema.index({ equipmentId: 1, endTime: 1 }, { partialFilterExpression: { endTime: null } });

module.exports = mongoose.model('EquipmentUsage', equipmentUsageSchema);
