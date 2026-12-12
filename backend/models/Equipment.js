const mongoose = require('mongoose');

const equipmentSchema = new mongoose.Schema({
    id: { type: Number, required: true, unique: true },
    name: { type: String, required: true, trim: true },
    zone: { type: String, required: true, trim: true }, // display label, e.g. "Block A · Floor 1 · A-101"
    // Campus hierarchy: Block → Floor → Room → Device
    block: { type: String, default: null, index: true },   // 'A' | 'B' | 'C' | 'Staff Quarters'
    blockName: { type: String, default: null },            // 'Academic Block'
    floor: { type: Number, default: null },                // 0 = Ground
    room: { type: String, default: null, index: true },    // 'A-101'
    roomType: { type: String, default: null },             // classroom | lab | office | library | ...
    category: { type: String, default: null },             // hvac | lighting | fans | it | av | kitchen | infra | lab
    status: { type: Boolean, default: false },
    power: { type: Number, required: true, min: 0 }, // Rated power in WATTS when ON
    type: { type: String, required: true },
    value: { type: Number, default: 0 }, // Setpoint / level (Temp, Speed, Intensity)
    minScale: { type: Number, default: null },
    maxScale: { type: Number, default: null },
    unit: { type: String, default: '' },
    // Optimisation hints
    shiftable: { type: Boolean, default: false },  // load can be moved to off-peak (EV, washer, geyser)
    essential: { type: Boolean, default: false },  // never auto-switched off (fridge, router, camera)
    lastChangedBy: { type: String, default: 'user' }, // user | ai | scheduler | optimizer | device
    schedule: {
        enabled: { type: Boolean, default: false },
        time: { type: String, default: null },        // HH:MM to switch ON
        offTime: { type: String, default: null },     // optional HH:MM to switch OFF
        repeat: { type: Boolean, default: false },    // daily repeat
        source: { type: String, default: 'user' }
    }
}, { timestamps: true });

module.exports = mongoose.model('Equipment', equipmentSchema);
