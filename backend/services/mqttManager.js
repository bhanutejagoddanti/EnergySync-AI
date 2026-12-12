const mqtt = require('mqtt');
const Equipment = require('../models/Equipment');
const { normalize } = require('./deviceService');

/**
 * Bridges the backend and IoT devices (or the Node-RED simulators):
 *  - subscribes to  energysync/appliances/{device}  telemetry and syncs state into MongoDB
 *  - publishes      energysync/control/{device}     commands when state changes server-side
 */
// A device reply that arrives within this window after EnergiSync itself changed the device
// is a late echo of an older command (e.g. "ON ✓" arriving after autopilot already switched
// it OFF again) and must not overwrite the newer state.
const ECHO_GUARD_MS = 8000;
const isStaleEcho = (eq, status, data) => {
    if (eq.status === status) return false;
    if (data && data.ack) return true; // acks only confirm our own commands — never revert with one
    const recent = eq.lastChangedBy && eq.lastChangedBy !== 'device' && eq.updatedAt && Date.now() - new Date(eq.updatedAt).getTime() < ECHO_GUARD_MS;
    return Boolean(recent);
};

class MQTTManager {
    constructor() {
        this.brokerUrl = process.env.MQTT_BROKER || 'mqtt://broker.hivemq.com';
        this.client = null;
        this.lastSeen = {}; // deviceName -> { status, value } to avoid redundant DB writes
    }

    connect() {
        if (process.env.MQTT_ENABLED === 'false') {
            console.log('📡 MQTT disabled (MQTT_ENABLED=false)');
            return;
        }
        this.client = mqtt.connect(this.brokerUrl, { reconnectPeriod: 5000, connectTimeout: 10000 });

        this.client.on('connect', () => {
            console.log(`📡 Connected to MQTT Broker: ${this.brokerUrl}`);
            this.client.subscribe(['energysync/appliances/#', 'energysync/campus/telemetry/+'], (err) => {
                if (!err) console.log('✅ Subscribed to energysync/appliances/# and energysync/campus/telemetry/+');
            });
        });
        this.client.on('error', (err) => {
            const detail = err.message || err.code || (err.errors || []).map((e) => `${e.code} ${e.address}`).join(', ') || String(err);
            console.error('❌ MQTT error:', detail);
        });

        this.client.on('message', async (topic, message) => {
            try {
                const payload = JSON.parse(message.toString());
                if (topic.startsWith('energysync/campus/telemetry/')) {
                    await this.handleCampusMessage(Number(topic.split('/')[3]), payload); // energysync/campus/telemetry/{id}
                    return;
                }
                const deviceName = topic.split('/')[2]; // energysync/appliances/{deviceName}
                if (deviceName) await this.handleDeviceMessage(deviceName, payload);
            } catch (error) {
                console.error('❌ MQTT Message Error:', error.message);
            }
        });
    }

    get connected() { return Boolean(this.client && this.client.connected); }

    /** Publish a control command so simulators / real devices follow server-side state. */
    publishControl(equipment, command) {
        if (!this.connected) return;
        if (equipment.id >= 1000) {
            // Campus devices: addressed by id (energysync/campus/control/{id})
            this.client.publish(`energysync/campus/control/${equipment.id}`, JSON.stringify({
                id: equipment.id, command, status: equipment.status ? 'ON' : 'OFF', value: equipment.value, timestamp: new Date().toISOString(),
            }));
            return;
        }
        const slug = (equipment.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const topic = `energysync/control/${slug}`;
        const payload = JSON.stringify({
            command, // 'ON' | 'OFF' | 'SET'
            enabled: Boolean(equipment.status),
            value: equipment.value,
            timestamp: new Date().toISOString(),
        });
        this.client.publish(topic, payload);
        console.log(`🎮 Published control ${command} to ${topic}`);
    }

    async handleDeviceMessage(deviceName, data) {
        try {
            const status = String(data.status || data.state || '').toUpperCase() === 'ON';
            const value = typeof data.value === 'number' ? data.value : undefined;

            const previous = this.lastSeen[deviceName];
            if (previous && previous.status === status && previous.value === value) return;
            this.lastSeen[deviceName] = { status, value };

            // Match "Living Room AC" == living_room_ac == LivingRoomAC
            const equipmentList = await Equipment.find({});
            const match = equipmentList.find((eq) =>
                normalize(eq.name) === normalize(deviceName) || normalize(eq.name) === normalize(data.device));
            if (!match) return;
            if (match.status === status && (value === undefined || match.value === value)) return;
            if (isStaleEcho(match, status, data)) return;

            const { setDeviceState } = require('./deviceService');
            const changes = { status };
            if (value !== undefined) changes.value = value;
            await setDeviceState(match, changes, { source: 'device', publish: false });
            console.log(`🔄 Synced ${deviceName} -> ${match.name}: ${status ? 'ON' : 'OFF'}`);
        } catch (error) {
            console.error(`❌ MQTT Handler Error for ${deviceName}:`, error.message);
        }
    }

    /** Campus telemetry: { id, status: 'ON'|'OFF', value?, power? } */
    async handleCampusMessage(id, data) {
        try {
            if (!Number.isFinite(id)) return;
            const status = String(data.status || data.state || '').toUpperCase() === 'ON';
            const value = typeof data.value === 'number' ? data.value : undefined;
            const key = `campus:${id}`;
            const previous = this.lastSeen[key];
            if (previous && previous.status === status && previous.value === value) return;
            this.lastSeen[key] = { status, value };
            const eq = await Equipment.findOne({ id });
            if (!eq || (eq.status === status && (value === undefined || eq.value === value))) return;
            if (isStaleEcho(eq, status, data)) { this.lastSeen[key] = { status: eq.status, value: eq.value }; return; }
            const { setDeviceState } = require('./deviceService');
            await setDeviceState(eq, { status, ...(value !== undefined ? { value } : {}) }, { source: 'device', publish: false });
        } catch (error) {
            console.error(`❌ Campus telemetry error for ${id}:`, error.message);
        }
    }

    end() { if (this.client) this.client.end(true); }
}

module.exports = new MQTTManager();
