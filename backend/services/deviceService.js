const Equipment = require('../models/Equipment');
const EquipmentUsage = require('../models/EquipmentUsage');
const AutomationLog = require('../models/AutomationLog');
const { rateForDate } = require('../config/tariff');
const { loadFactor } = require('./powerModel');

// Lazy require to avoid a circular import (mqttManager -> deviceService)
const mqtt = () => require('./mqttManager');

const normalize = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Fuzzy-find a device by name ("ac", "living room ac", "ev charger" ...).
 * Returns the best match or null.
 */
const findDeviceByName = async (name) => {
    const list = await Equipment.find();
    const q = normalize(name);
    if (!q) return null;
    const exact = list.find((e) => normalize(e.name) === q);
    if (exact) return exact;
    const contains = list.filter((e) => normalize(e.name).includes(q) || q.includes(normalize(e.name)));
    if (contains.length) return contains.sort((a, b) => a.name.length - b.name.length)[0];
    // word overlap score
    const words = (name || '').toLowerCase().split(/\s+/).filter((w) => w.length > 1);
    let best = null; let bestScore = 0;
    for (const e of list) {
        const n = e.name.toLowerCase();
        const score = words.filter((w) => n.includes(w)).length;
        if (score > bestScore) { best = e; bestScore = score; }
    }
    return best;
};

/** Close an open usage session and compute its energy (kWh) and ToD cost. */
const closeSession = async (eq, now = new Date()) => {
    const session = await EquipmentUsage.findOne({ equipmentId: eq.id, endTime: null }).sort({ startTime: -1 });
    if (!session) return;
    const durationHours = Math.max(0, (now - session.startTime) / 3_600_000);
    const energyConsumed = durationHours * (eq.power * loadFactor(eq)) / 1000; // kWh
    const cost = energyConsumed * rateForDate(session.startTime);
    await EquipmentUsage.findByIdAndUpdate(session._id, { endTime: now, durationHours, energyConsumed, cost });
};

/**
 * The ONLY place device state should be changed from. Handles validation,
 * usage sessions, MQTT control publishing and the automation audit log.
 *
 * @param {number|object} idOrDoc  numeric equipment id or Equipment document
 * @param {object} changes         { status?, value?, schedule?, ...editable fields }
 * @param {object} opts            { source, detail, publish, estimatedSavings }
 */
const setDeviceState = async (idOrDoc, changes, opts = {}) => {
    const { source = 'user', detail, publish = true, estimatedSavings = 0, kwhSaved = 0 } = opts;
    const original = typeof idOrDoc === 'object' ? idOrDoc : await Equipment.findOne({ id: Number(idOrDoc) });
    if (!original) {
        const err = new Error('Equipment not found');
        err.status = 404;
        throw err;
    }

    const allowed = ['status', 'value', 'schedule', 'name', 'zone', 'power', 'type', 'minScale', 'maxScale', 'unit', 'shiftable', 'essential'];
    const updates = {};
    for (const key of allowed) if (changes[key] !== undefined) updates[key] = changes[key];

    if (updates.value !== undefined) {
        let v = Number(updates.value);
        if (!Number.isFinite(v)) delete updates.value;
        else {
            if (original.minScale != null) v = Math.max(original.minScale, v);
            if (original.maxScale != null) v = Math.min(original.maxScale, v);
            updates.value = v;
        }
    }
    if (updates.status !== undefined) updates.status = Boolean(updates.status);
    if (updates.power !== undefined) updates.power = Math.max(0, Number(updates.power) || 0);
    updates.lastChangedBy = source;

    const statusChanged = updates.status !== undefined && updates.status !== original.status;
    const valueChanged = updates.value !== undefined && updates.value !== original.value;

    // Close the session with the OLD setpoint before applying the change
    if (statusChanged && updates.status === false) await closeSession(original);

    const updated = await Equipment.findOneAndUpdate({ id: original.id }, { $set: updates }, { returnDocument: 'after' });

    if (statusChanged && updates.status === true) {
        await EquipmentUsage.create({ equipmentId: updated.id, startTime: new Date() });
    }
    // Load went up: let the autopilot check the load limit (it ignores its own actions)
    if (source !== 'optimizer' && ((statusChanged && updated.status) || (valueChanged && updated.status))) {
        require('./optimizer').onDeviceTurnedOn();
    }

    if (publish && (statusChanged || valueChanged)) {
        const command = statusChanged ? (updated.status ? 'ON' : 'OFF') : 'SET';
        mqtt().publishControl(updated, command);
    }

    if (statusChanged || valueChanged || updates.schedule) {
        const action = statusChanged ? (updated.status ? 'ON' : 'OFF') : valueChanged ? 'SET' : 'SCHEDULE';
        const defaultDetail = statusChanged
            ? `Turned ${updated.status ? 'ON' : 'OFF'}`
            : valueChanged ? `Set to ${updated.value}${updated.unit || ''}`
                : updated.schedule?.enabled ? `Scheduled at ${updated.schedule.time}` : 'Schedule cleared';
        if ((source !== 'user' && source !== 'device') || opts.log) {
            await AutomationLog.create({
                source, action, equipmentId: updated.id, equipmentName: updated.name,
                detail: detail || defaultDetail, estimatedSavings, kwhSaved,
            });
        }
    }

    return updated;
};

/**
 * Fast path for changing MANY devices at once (turn off a floor, a block, the whole campus).
 * One batched write per collection instead of ~5 round trips per device, then MQTT publishes.
 * 170 devices: ~0.3 s instead of ~30 s.
 *
 * @param {Array} devices   Equipment documents (already filtered by the caller)
 * @param {object} changes  { status?: boolean, value?: number }
 * @param {object} opts     { source, detail }
 * @returns updated device documents (only those that actually changed)
 */
const setManyDeviceStates = async (devices, changes, opts = {}) => {
    const { source = 'user', detail } = opts;
    const now = new Date();
    const targets = [];
    for (const eq of devices) {
        const u = {};
        if (changes.status !== undefined && Boolean(changes.status) !== eq.status) u.status = Boolean(changes.status);
        if (changes.value !== undefined && eq.maxScale !== null && eq.maxScale !== undefined) {
            let v = Number(changes.value);
            if (Number.isFinite(v)) {
                if (eq.minScale != null) v = Math.max(eq.minScale, v);
                v = Math.min(eq.maxScale, v);
                if (v !== eq.value) u.value = v;
            }
        }
        if (Object.keys(u).length) targets.push({ eq, u });
    }
    if (!targets.length) return [];

    // Close open usage sessions for devices being switched off (one query + one bulk write)
    const turningOff = targets.filter((x) => x.u.status === false);
    if (turningOff.length) {
        const byId = new Map(turningOff.map((x) => [x.eq.id, x.eq]));
        const open = await EquipmentUsage.find({ equipmentId: { $in: [...byId.keys()] }, endTime: null }).lean();
        if (open.length) {
            await EquipmentUsage.bulkWrite(open.map((sess) => {
                const eq = byId.get(sess.equipmentId);
                const durationHours = Math.max(0, (now - sess.startTime) / 3_600_000);
                const energyConsumed = durationHours * (eq.power * loadFactor(eq)) / 1000;
                return { updateOne: { filter: { _id: sess._id }, update: { $set: { endTime: now, durationHours, energyConsumed, cost: energyConsumed * rateForDate(sess.startTime) } } } };
            }), { ordered: false });
        }
    }

    await Equipment.bulkWrite(targets.map(({ eq, u }) => ({ updateOne: { filter: { id: eq.id }, update: { $set: { ...u, lastChangedBy: source } } } })), { ordered: false });

    const turningOn = targets.filter((x) => x.u.status === true);
    if (turningOn.length) await EquipmentUsage.insertMany(turningOn.map((x) => ({ equipmentId: x.eq.id, startTime: now })), { ordered: false });

    const updated = targets.map(({ eq, u }) => Object.assign(eq.toObject ? eq.toObject() : { ...eq }, u, { lastChangedBy: source }));

    // MQTT control commands (cheap, fire-and-forget)
    for (const d of updated) {
        const t = targets.find((x) => x.eq.id === d.id).u;
        mqtt().publishControl(d, t.status !== undefined ? (d.status ? 'ON' : 'OFF') : 'SET');
    }

    // Audit log: one entry per device in a single insert
    if (source !== 'user' || opts.log) {
        await AutomationLog.insertMany(updated.map((d) => {
            const t = targets.find((x) => x.eq.id === d.id).u;
            const action = t.status !== undefined ? (d.status ? 'ON' : 'OFF') : 'SET';
            return { source: source === 'device' ? 'user' : source, action, equipmentId: d.id, equipmentName: d.name, detail: detail || `${action}${action === 'SET' ? ` ${d.value}` : ''}` };
        }), { ordered: false });
    }

    if (turningOn.length || (changes.value !== undefined && updated.some((d) => d.status))) {
        if (source !== 'optimizer') require('./optimizer').onDeviceTurnedOn();
    }
    try { require('./analyticsService').clearCache(); } catch { /* optional */ }
    return updated;
};

module.exports = { setDeviceState, setManyDeviceStates, findDeviceByName, closeSession, normalize };
