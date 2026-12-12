require('dotenv').config();
const mongoose = require('mongoose');
const Equipment = require('../models/Equipment');

// The 10 devices simulated by the Node-RED "EnergySync Comprehensive House" flow.
// Names match the MQTT telemetry (topic slug or payload.device) so the backend can sync state.
const seedData = [
    { id: 101, name: 'Living Room AC',      zone: 'Living Room', power: 800,  type: 'Cooling',     status: false, value: 22, minScale: 16, maxScale: 30,  unit: '°C' },
    { id: 102, name: 'Kitchen Fridge',      zone: 'Kitchen',     power: 300,  type: 'Cooling',     status: true,  value: 4,  minScale: 1,  maxScale: 10,  unit: '°C' },
    { id: 103, name: 'Living Room Speaker', zone: 'Living Room', power: 800,  type: 'Appliance',   status: false, value: 0,  minScale: 0,  maxScale: 100, unit: '%' },
    { id: 104, name: 'Bedroom Lights',      zone: 'Bedroom',     power: 50,   type: 'Lighting',    status: false, value: 0,  minScale: 0,  maxScale: 100, unit: '%' },
    { id: 105, name: 'Living Room TV',      zone: 'Living Room', power: 180,  type: 'Appliance',   status: false, value: 0,  minScale: 0,  maxScale: 100, unit: '%' },
    { id: 106, name: 'Utility Fan',         zone: 'Utility Room', power: 70,  type: 'Ventilation', status: false, value: 3,  minScale: 1,  maxScale: 5,   unit: 'Level' },
    { id: 107, name: 'WiFi Router',         zone: 'Hallway',     power: 12,   type: 'Compute',     status: false, value: 0,  minScale: null, maxScale: null, unit: '' },
    { id: 108, name: 'Elevator',            zone: 'Shaft',       power: 1200, type: 'Appliance',   status: false, value: 0,  minScale: null, maxScale: null, unit: '' },
    { id: 109, name: 'Security Camera',     zone: 'Entrance',    power: 10,   type: 'Appliance',   status: false, value: 0,  minScale: null, maxScale: null, unit: '' },
    { id: 110, name: 'Garage EV Charger',   zone: 'Garage',      power: 7200, type: 'Appliance',   status: false, value: 0,  minScale: null, maxScale: null, unit: '' },
];

const seed = async () => {
    try {
        const mongoUri = process.env.MONGO_URI || 'mongodb://localhost:27017/energisync';
        await mongoose.connect(mongoUri);
        console.log('Connected to MongoDB for seeding...');

        for (const item of seedData) {
            await Equipment.findOneAndUpdate(
                { name: item.name },
                { $set: item },
                { upsert: true }
            );
            console.log(`Seeded: ${item.name}`);
        }

        console.log('House equipment seeding completed successfully!');
        process.exit(0);
    } catch (err) {
        console.error('Seeding failed:', err);
        process.exit(1);
    }
};

seed();
