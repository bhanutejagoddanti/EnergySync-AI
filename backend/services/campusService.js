const Equipment = require('../models/Equipment');
const EnergyReading = require('../models/EnergyReading');
const { setManyDeviceStates } = require('./deviceService');
const { currentWatts } = require('./powerModel');
const { ROOM_TYPE_LABEL, floorLabel } = require('../config/campus');

const round = (n, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
const SCHEDULED_SPACES = ['classroom', 'faculty', 'computerLab', 'engineeringLab', 'seminar', 'conference', 'office', 'auditorium'];
const isAfterHours = (d = new Date()) => d.getDay() === 0 || d.getHours() < 8 || d.getHours() >= 19;

/**
 * Build a Mongo filter from UI/AI filter params.
 * filter: { block, floor, room, roomType, category, type, status: 'on'|'off', q, ids }
 */
const buildFilter = (f = {}) => {
    const q = {};
    if (f.ids?.length) q.id = { $in: f.ids.map(Number) };
    if (f.block) q.block = String(f.block).toUpperCase() === 'SQ' ? 'SQ' : String(f.block).toUpperCase();
    if (f.floor !== undefined && f.floor !== null && f.floor !== '') q.floor = Number(f.floor);
    if (f.room) q.room = f.room;
    if (f.roomType) q.roomType = f.roomType;
    if (f.category) q.category = f.category;
    if (f.type) q.type = f.type;
    if (f.status === 'on') q.status = true;
    if (f.status === 'off') q.status = false;
    if (f.q) q.name = { $regex: String(f.q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    return q;
};

let todayCache = { at: 0, map: new Map() };
const kwhToday = async () => {
    if (Date.now() - todayCache.at < 30000) return todayCache.map;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const rows = await EnergyReading.aggregate([
        { $match: { ts: { $gte: start } } },
        { $group: { _id: '$equipmentId', kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' } } },
    ]);
    todayCache = { at: Date.now(), map: new Map(rows.map((r) => [r._id, r])) };
    return todayCache.map;
};

/** Block → Floor → Room tree with live and today's stats, for the campus explorer. */
const overview = async () => {
    const [devices, today] = await Promise.all([Equipment.find().lean(), kwhToday()]);
    const afterHours = isAfterHours();
    const blocks = new Map();
    const totals = { devices: 0, on: 0, liveKw: 0, kwhToday: 0, costToday: 0, rooms: 0, activeRooms: 0, afterHoursOn: 0 };

    for (const d of devices) {
        const bKey = d.block || 'Other';
        const b = blocks.get(bKey) || { block: bKey, name: d.blockName || bKey, devices: 0, on: 0, liveKw: 0, kwhToday: 0, costToday: 0, afterHoursOn: 0, floors: new Map() };
        const fKey = d.floor ?? 0;
        const f = b.floors.get(fKey) || { floor: fKey, label: floorLabel(fKey), devices: 0, on: 0, liveKw: 0, kwhToday: 0, rooms: new Map() };
        const rKey = d.room || d.zone;
        const r = f.rooms.get(rKey) || {
            room: rKey, label: (d.zone || '').split(' · ').pop(), roomType: d.roomType, roomTypeLabel: ROOM_TYPE_LABEL[d.roomType] || d.roomType || '',
            devices: 0, on: 0, liveKw: 0, kwhToday: 0, afterHoursOn: 0, categories: {},
        };
        const w = currentWatts(d) / 1000;
        const t = today.get(d.id) || { kwh: 0, cost: 0 };
        const waste = afterHours && d.status && !d.essential && SCHEDULED_SPACES.includes(d.roomType);
        for (const node of [b, f, r, totals]) {
            node.devices += 1; node.liveKw += w; node.kwhToday += t.kwh;
            if (d.status) node.on += 1;
            if (waste && 'afterHoursOn' in node) node.afterHoursOn += 1;
        }
        b.costToday += t.cost; totals.costToday += t.cost;
        const c = d.category || 'other';
        r.categories[c] = r.categories[c] || { total: 0, on: 0 };
        r.categories[c].total += 1;
        if (d.status) r.categories[c].on += 1;
        f.rooms.set(rKey, r); b.floors.set(fKey, f); blocks.set(bKey, b);
    }

    const fmt = (o) => ({ ...o, liveKw: round(o.liveKw), kwhToday: round(o.kwhToday, 1), ...(o.costToday !== undefined ? { costToday: round(o.costToday) } : {}) });
    const out = [...blocks.values()].sort((a, b) => a.block.localeCompare(b.block)).map((b) => fmt({
        ...b,
        floors: [...b.floors.values()].sort((x, y) => x.floor - y.floor).map((f) => fmt({
            ...f, rooms: [...f.rooms.values()].sort((x, y) => x.room.localeCompare(y.room)).map(fmt),
        })),
    }));
    for (const b of out) for (const f of b.floors) { totals.rooms += f.rooms.length; totals.activeRooms += f.rooms.filter((r) => r.on > 0).length; }
    return { totals: fmt(totals), afterHours, blocks: out };
};

/**
 * Apply one action to every device matching a filter (or explicit ids).
 * OFF skips essential and safety-critical devices unless includeEssential.
 */
const SAFETY_RE = /elevator|lift|server|ups|precision|refrigerator|fridge/i;
const bulkAction = async ({ filter = {}, action, value, includeEssential = false, source = 'user', label }) => {
    const act = String(action || '').toUpperCase();
    if (!['ON', 'OFF', 'SET'].includes(act)) {
        const err = new Error('action must be ON, OFF or SET'); err.status = 400; throw err;
    }
    const devices = await Equipment.find(buildFilter(filter));
    const protectedDevs = []; const eligible = [];
    for (const eq of devices) {
        const isProtected = eq.essential || SAFETY_RE.test(eq.name);
        if (act !== 'ON' && !includeEssential && isProtected) { if (eq.status || act === 'SET') protectedDevs.push(eq.name); continue; }
        eligible.push(eq);
    }
    const changes = act === 'ON' ? { status: true } : act === 'OFF' ? { status: false } : { value: Number(value) };
    if (act === 'SET' && !Number.isFinite(Number(value))) { const err = new Error('value is required for SET'); err.status = 400; throw err; }
    const updated = await setManyDeviceStates(eligible, changes, { source, log: true, detail: `${label || 'Bulk'} ${act}${act === 'SET' ? ` ${value}` : ''}` });
    const changed = updated.map((d) => d.name);
    const skipped = protectedDevs;
    const after = await Equipment.find();
    return { matched: devices.length, changed: changed.length, changedNames: changed.slice(0, 20), skippedEssential: skipped.length, keptOn: skipped, totalKw: round(after.reduce((s, e) => s + currentWatts(e), 0) / 1000) };
};

module.exports = { overview, bulkAction, buildFilter, isAfterHours };
