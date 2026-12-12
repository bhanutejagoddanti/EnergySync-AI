/**
 * Creates the university campus inventory (Block → Floor → Room → Devices)
 * and tags the existing house devices as "Staff Quarters".
 *
 *   npm run seed:campus      # then: npm run seed   (6 months of usage history)
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const Equipment = require('../models/Equipment');
const Zone = require('../models/Zone');
const AppSettings = require('../models/AppSettings');
const { buildCampusDevices } = require('../config/campus');

(async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/energisync');
        const devices = buildCampusDevices();
        const ops = devices.map((d) => ({
            updateOne: {
                filter: { id: d.id },
                // keep live state (status/value/schedule) if the device already exists
                update: { $set: (({ status, value, ...rest }) => rest)(d), $setOnInsert: { status: d.status, value: d.value } },
                upsert: true,
            },
        }));
        await Equipment.bulkWrite(ops);

        // Existing house devices become the Staff Quarters block
        const house = await Equipment.updateMany(
            { id: { $lt: 1000 }, $or: [{ block: null }, { block: { $exists: false } }] },
            [{ $set: { block: 'SQ', blockName: 'Staff Quarters', floor: 0, room: { $concat: ['SQ ', '$zone'] }, roomType: 'residence' } }],
            { updatePipeline: true },
        );

        const zones = [...new Set(devices.map((d) => d.zone))];
        await Zone.bulkWrite(zones.map((name) => ({ updateOne: { filter: { name }, update: { $setOnInsert: { name } }, upsert: true } })));

        // A campus needs a campus-sized load limit (house default was 6 kW)
        const s = await AppSettings.get();
        if (!s.maxLoadKw || s.maxLoadKw < 20) await AppSettings.updateOne({ key: 'global' }, { $set: { maxLoadKw: 120 } });

        console.log(`✅ Campus: ${devices.length} devices in ${zones.length} rooms/areas (blocks A, B, C); ${house.modifiedCount} house devices tagged Staff Quarters`);
        process.exit(0);
    } catch (err) {
        console.error('Campus seeding failed:', err);
        process.exit(1);
    }
})();
