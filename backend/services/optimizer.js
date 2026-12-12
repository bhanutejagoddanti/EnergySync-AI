const Equipment = require('../models/Equipment');
const EquipmentUsage = require('../models/EquipmentUsage');
const AppSettings = require('../models/AppSettings');
const AutomationLog = require('../models/AutomationLog');
const T = require('../config/tariff');
const { deviceBreakdown, round } = require('./analyticsService');
const { setDeviceState, setManyDeviceStates } = require('./deviceService');
const { currentWatts } = require('./powerModel');

const RATE_GAP = T.BANDS.PEAK.rate - T.BANDS.OFF_PEAK.rate;
const AC_SAVING_PER_DEGREE = 0.06;
const IDLE_TYPES = ['lighting', 'appliance', 'ventilation'];
const IDLE_HOURS = 3;

// Room air-conditioners only — water coolers, fridges and server-room precision ACs are excluded
const isAc = (eq) => eq.type === 'Cooling' && eq.unit === '°C' && (eq.maxScale || 0) >= 26
    && (eq.category === 'hvac' || /\bAC\b|air ?con/i.test(eq.name)) && !/cooler|fridge|refrigerator|precision/i.test(eq.name);

/** When to run a deferred flexible load: 22:00 if we're before the off-peak window, otherwise retry in 60 min. */
const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const deferTime = (now = new Date()) => (T.bandForDate(now).key === 'OFF_PEAK' ? hhmm(new Date(now.getTime() + 60 * 60000)) : T.OFF_PEAK_START);
const priority = (rupees) => (rupees >= 300 ? 'high' : rupees >= 60 ? 'medium' : 'low');

/**
 * Analyse the last 30 days of time-series + live state and produce ranked,
 * directly executable recommendations.
 */
const getRecommendations = async () => {
    const [devices, list, settings] = await Promise.all([deviceBreakdown('30d'), Equipment.find(), AppSettings.get()]);
    const band = T.bandForDate();
    const recs = [];

    for (const eq of list) {
        const usage = devices.find((d) => d.id === eq.id) || { kwh: 0, cost: 0, peakKwh: 0 };

        // 1. Load shifting for flexible loads that run in peak hours
        if (eq.shiftable && usage.peakKwh > 0.5) {
            const monthly = usage.peakKwh * RATE_GAP;
            recs.push({
                id: `shift-${eq.id}`, type: 'shift', equipmentId: eq.id, appliance: eq.name,
                title: `Shift ${eq.name} to off-peak`,
                description: `${round(usage.peakKwh, 1)} kWh of ${eq.name} ran in peak hours in the last 30 days at ₹${T.BANDS.PEAK.rate}/kWh. Running it after ${T.OFF_PEAK_START} costs ₹${T.BANDS.OFF_PEAK.rate}/kWh.`,
                currentTime: 'Peak (09-12, 18-22)', suggestedTime: '22:00 - 06:00', recommendedTime: T.OFF_PEAK_START,
                currentCost: round(usage.peakKwh * T.BANDS.PEAK.rate), optimizedCost: round(usage.peakKwh * T.BANDS.OFF_PEAK.rate),
                savings: round(monthly), monthlySavings: round(monthly), kwhSavedMonthly: 0,
                action: { ...(eq.status && band.key === 'PEAK' ? { status: false } : {}), schedule: { enabled: true, time: T.OFF_PEAK_START, offTime: null, repeat: true, source: 'optimizer' } },
                actionLabel: eq.schedule?.enabled && eq.schedule.time === T.OFF_PEAK_START ? 'Scheduled' : 'Schedule 22:00',
                applied: Boolean(eq.schedule?.enabled && eq.schedule.time === T.OFF_PEAK_START && !(eq.status && band.key === 'PEAK')),
                priority: priority(monthly),
            });
        }

    }

    // 2. AC setpoints — one campus-wide recommendation for every AC set below the comfort setpoint
    const coldAcs = list.filter((eq) => isAc(eq) && !eq.essential && eq.value < settings.comfortMinAcTemp);
    if (coldAcs.length) {
        let monthly = 0; let kwhSaved = 0;
        for (const eq of coldAcs) {
            const usage = devices.find((d) => d.id === eq.id) || { kwh: 0, cost: 0 };
            const fraction = Math.min(0.4, (settings.comfortMinAcTemp - eq.value) * AC_SAVING_PER_DEGREE);
            monthly += usage.cost * fraction; kwhSaved += usage.kwh * fraction;
        }
        if (monthly > 1) {
            const one = coldAcs.length === 1 ? coldAcs[0] : null;
            recs.push({
                id: one ? `setpoint-${one.id}` : 'setpoint-all', type: 'setpoint', equipmentId: one?.id, appliance: one ? one.name : `${coldAcs.length} ACs`,
                title: one ? `Raise ${one.name} to ${settings.comfortMinAcTemp}°C` : `Raise ${coldAcs.length} ACs to ${settings.comfortMinAcTemp}°C`,
                description: `Each 1°C higher saves ~6% cooling energy. ${coldAcs.length} AC(s) are set between ${Math.min(...coldAcs.map((e) => e.value))}°C and ${Math.max(...coldAcs.map((e) => e.value))}°C; a ${settings.comfortMinAcTemp}°C policy saves about ${round(kwhSaved, 0)} kWh a month.`,
                currentTime: `${Math.min(...coldAcs.map((e) => e.value))}-${Math.max(...coldAcs.map((e) => e.value))}°C`, suggestedTime: `${settings.comfortMinAcTemp}°C`, recommendedTime: null,
                currentCost: 0, optimizedCost: 0, savings: round(monthly), monthlySavings: round(monthly), kwhSavedMonthly: round(kwhSaved, 1),
                targets: coldAcs.map((e) => ({ equipmentId: e.id, action: { value: settings.comfortMinAcTemp } })),
                action: { value: settings.comfortMinAcTemp }, actionLabel: `Set ${settings.comfortMinAcTemp}°C`, priority: priority(monthly),
            });
        }
    }

    // 3. Waste: non-essential devices running out of hours (teaching/office spaces) or left on for hours
    const now = new Date();
    const hour = now.getHours();
    const afterHours = now.getDay() === 0 || hour < 8 || hour >= 19;
    const SCHEDULED_SPACES = ['classroom', 'faculty', 'computerLab', 'engineeringLab', 'seminar', 'conference', 'office', 'auditorium'];
    const open = await EquipmentUsage.find({ endTime: null });
    const wasteful = [];
    for (const eq of list.filter((e) => e.status && !e.essential && !SAFETY_RE.test(e.name))) {
        const session = open.find((x) => x.equipmentId === eq.id);
        const hoursOn = session ? (Date.now() - session.startTime) / 3_600_000 : 0;
        const outOfHours = afterHours && SCHEDULED_SPACES.includes(eq.roomType);
        const idle = hoursOn >= IDLE_HOURS && IDLE_TYPES.includes((eq.type || '').toLowerCase()) && !eq.shiftable;
        if (outOfHours || idle) wasteful.push({ eq, hoursOn, outOfHours });
    }
    if (wasteful.length) {
        const kwhPerDay = wasteful.reduce((sum, w) => sum + (currentWatts(w.eq) / 1000) * (w.outOfHours ? 4 : 2), 0);
        const monthly = kwhPerDay * 30 * band.rate;
        const rooms = [...new Set(wasteful.map((w) => w.eq.room).filter(Boolean))];
        const one = wasteful.length === 1 ? wasteful[0].eq : null;
        recs.push({
            id: one ? `idle-${one.id}` : 'idle-all', type: 'idle', equipmentId: one?.id, appliance: one ? one.name : `${wasteful.length} devices`,
            title: one ? `${one.name} is running ${afterHours ? 'after hours' : `for ${round(wasteful[0].hoursOn, 1)} h`}` : `Switch off ${wasteful.length} devices wasting energy${rooms.length ? ` in ${rooms.length} rooms` : ''}`,
            description: `${afterHours ? 'Out of class/office hours' : 'Left running for hours'}: ${wasteful.slice(0, 4).map((w) => w.eq.name).join(', ')}${wasteful.length > 4 ? ` and ${wasteful.length - 4} more` : ''}. Drawing ${round(wasteful.reduce((s2, w) => s2 + currentWatts(w.eq), 0) / 1000, 2)} kW now.`,
            currentTime: afterHours ? 'After hours' : 'Idle', suggestedTime: 'Off', recommendedTime: null,
            currentCost: round(monthly), optimizedCost: 0, savings: round(monthly), monthlySavings: round(monthly), kwhSavedMonthly: round(kwhPerDay * 30, 1),
            targets: wasteful.map((w) => ({ equipmentId: w.eq.id, action: { status: false } })),
            action: { status: false }, actionLabel: wasteful.length > 1 ? `Turn off ${wasteful.length}` : 'Turn off', priority: priority(monthly),
        });
    }

    // 4. Right now: running shiftable loads during peak
    if (band.key === 'PEAK') {
        for (const eq of list.filter((e) => e.status && e.shiftable && !e.essential)) {
            if (recs.some((r) => r.id === `shift-${eq.id}`)) continue;
            const kwhPerHour = currentWatts(eq) / 1000;
            const monthly = kwhPerHour * RATE_GAP * 30;
            recs.push({
                id: `defer-${eq.id}`, type: 'shift', equipmentId: eq.id, appliance: eq.name,
                title: `Defer ${eq.name} until ${T.OFF_PEAK_START}`,
                description: `It's drawing ${round(kwhPerHour, 2)} kW during the peak tariff right now.`,
                currentTime: 'Now (Peak)', suggestedTime: T.OFF_PEAK_START, recommendedTime: T.OFF_PEAK_START,
                currentCost: round(kwhPerHour * T.BANDS.PEAK.rate), optimizedCost: round(kwhPerHour * T.BANDS.OFF_PEAK.rate),
                savings: round(monthly), monthlySavings: round(monthly), kwhSavedMonthly: 0,
                action: { status: false, schedule: { enabled: true, time: T.OFF_PEAK_START, offTime: null, repeat: false, source: 'optimizer' } },
                actionLabel: 'Defer', priority: priority(monthly),
            });
        }
    }

    return recs.sort((a, b) => b.savings - a.savings);
};

/** Execute one recommendation. Returns the log entry. */
const applyRecommendation = async (recId, source = 'optimizer') => {
    const rec = (await getRecommendations()).find((r) => r.id === recId);
    if (!rec) {
        const err = new Error('Recommendation not found or no longer applicable');
        err.status = 404;
        throw err;
    }
    const dailySaving = rec.monthlySavings / 30;
    const targets = rec.targets || [{ equipmentId: rec.equipmentId, action: rec.action }];
    const share = 1 / targets.length;
    const updated = [];
    const sameSimpleAction = targets.length > 1 && targets.every((t) => JSON.stringify(t.action) === JSON.stringify(targets[0].action))
        && Object.keys(targets[0].action).every((k) => k === 'status' || k === 'value');
    if (sameSimpleAction) {
        // Group recommendation (e.g. 53 ACs → 24°C): one batched write
        const devs = await Equipment.find({ id: { $in: targets.map((t) => t.equipmentId) } });
        updated.push(...await setManyDeviceStates(devs, targets[0].action, { source, detail: `${rec.title} (est. ₹${round(rec.monthlySavings)}/month)` }));
        if (updated.length) {
            await AutomationLog.updateMany({ equipmentId: { $in: updated.map((d) => d.id) }, source, createdAt: { $gte: new Date(Date.now() - 60000) } },
                { $set: { estimatedSavings: round(dailySaving / updated.length), kwhSaved: round(rec.kwhSavedMonthly / 30 / updated.length, 3) } });
        }
    } else {
        for (const t of targets) {
            updated.push(await setDeviceState(t.equipmentId, t.action, {
                source, detail: `${rec.title} (est. ₹${round(rec.monthlySavings)}/month)`,
                estimatedSavings: round(dailySaving * share), kwhSaved: round((rec.kwhSavedMonthly / 30) * share, 3),
            }));
        }
    }
    return { recommendation: rec, equipment: updated.length === 1 ? updated[0] : updated, count: updated.length };
};

const applyAll = async (source = 'optimizer', minPriority = 'low') => {
    const order = { low: 0, medium: 1, high: 2 };
    const recs = (await getRecommendations()).filter((r) => !r.applied && order[r.priority] >= order[minPriority]);
    const results = [];
    for (const r of recs) {
        try { results.push(await applyRecommendation(r.id, source)); } catch (e) { results.push({ error: e.message, id: r.id }); }
    }
    return results;
};

/**
 * Autopilot: runs every few minutes when settings.autoOptimize is on.
 * During PEAK it defers flexible loads and enforces the AC comfort setpoint.
 */
const runAutopilot = async () => {
    const settings = await AppSettings.get();
    if (!settings.autoOptimize) return [];
    const band = T.bandForDate();
    const load = await enforceLoadLimit();
    const actions = load.actions.map((a) => `${a.device}: ${a.action}`);
    if (band.key !== 'PEAK') {
        if (actions.length) console.log(`🤖 Autopilot: ${actions.length} load action(s)`);
        return actions;
    }

    // Peak tariff rules
    const list = await Equipment.find({ status: true, essential: { $ne: true } });
    const target = settings.comfortMinAcTemp;
    for (const eq of list.filter((e) => e.shiftable)) {
        const kwh = currentWatts(eq) / 1000;
        await setDeviceState(eq, { status: false, schedule: { enabled: true, time: T.OFF_PEAK_START, offTime: null, repeat: false, source: 'optimizer' } }, {
            source: 'optimizer', detail: `Autopilot deferred to ${T.OFF_PEAK_START} (peak tariff)`, estimatedSavings: round(kwh * RATE_GAP * 2),
        });
        actions.push(`Deferred ${eq.name} to ${T.OFF_PEAK_START}`);
    }
    // only ACs whose setpoint can actually reach the comfort temperature
    const cold = list.filter((e) => !e.shiftable && isAc(e) && e.value < target && (e.maxScale ?? 30) >= target);
    if (cold.length) {
        const updated = await setManyDeviceStates(cold, { value: target }, { source: 'optimizer', detail: `Autopilot raised setpoint to ${target}°C during peak` });
        if (updated.length) actions.push(`Raised ${updated.length} AC(s) to ${target}°C`);
    }
    if (actions.length) console.log(`🤖 Autopilot: ${actions.join(', ')}`);
    return actions;
};

// ───────────────────────────── Load management ─────────────────────────────
// Devices that must never be switched off automatically for safety reasons
const SAFETY_RE = /elevator|lift|medical|pump/i;
const REDUCE_STEPS = (eq, settings) => {
    const unit = eq.unit || '';
    if (isAc(eq)) {
        const target = Math.max(eq.value, Math.min(eq.maxScale ?? 30, settings.comfortMinAcTemp + 2));
        if (eq.essential) return null;
        return target > eq.value ? { value: target, label: `AC setpoint ${eq.value}→${target}°C` } : null;
    }
    if ((eq.type || '').toLowerCase() === 'heating' && unit === '°C') {
        const target = Math.max(eq.minScale ?? 30, eq.value - 10);
        return target < eq.value ? { value: target, label: `thermostat ${eq.value}→${target}°C` } : null;
    }
    if (unit === '%' && eq.value > 40) return { value: 40, label: `level ${eq.value}%→40%` };
    if (unit === 'Level' && eq.value > 2) return { value: 2, label: `speed ${eq.value}→2` };
    return null;
};

/** The load that can never be shed (essential + safety devices), in kW. */
const essentialKw = async () => {
    const list = await Equipment.find({ status: true });
    return round(list.filter((e) => e.essential || SAFETY_RE.test(e.name)).reduce((s2, e) => s2 + currentWatts(e), 0) / 1000, 2);
};
const essentialRatedKw = async () => {
    const list = await Equipment.find();
    return round(list.filter((e) => e.essential || SAFETY_RE.test(e.name)).reduce((s2, e) => s2 + e.power, 0) / 1000, 1);
};

/** Live load vs limit. */
const getLoadStatus = async () => {
    const [list, settings] = await Promise.all([Equipment.find(), AppSettings.get()]);
    const watts = list.reduce((s, e) => s + currentWatts(e), 0);
    const limitW = (settings.maxLoadKw || 0) * 1000;
    const heavy = list.filter((e) => e.status).map((e) => ({ name: e.name, watts: currentWatts(e) })).sort((a, b) => b.watts - a.watts).slice(0, 3);
    return {
        kw: round(watts / 1000, 2), limitKw: settings.maxLoadKw, overloaded: limitW > 0 && watts > limitW,
        utilisationPct: limitW ? round((watts / limitW) * 100, 0) : null, heaviest: heavy, autopilot: settings.autoOptimize,
    };
};

/**
 * Detects when the total draw exceeds settings.maxLoadKw and brings it back
 * under the limit with the least disruptive actions first:
 *   1. defer flexible (shiftable) loads to off-peak, heaviest first
 *   2. turn down heavy devices (AC setpoint up, dim lights, lower fan speed)
 *   3. switch off remaining non-essential devices, heaviest first
 * Essential and safety-critical devices are never touched.
 * @param {boolean} force  run even when autopilot is off (manual "balance load now")
 */
let shedding = null; // single-flight: concurrent triggers share one run
const enforceLoadLimit = (opts = {}) => {
    if (shedding) return shedding;
    shedding = runLoadLimit(opts).finally(() => { shedding = null; });
    return shedding;
};

const runLoadLimit = async ({ force = false, source = 'optimizer' } = {}) => {
    const settings = await AppSettings.get();
    if (!force && !settings.autoOptimize) return { actions: [], before: null, after: null };
    const limitW = (settings.maxLoadKw || 0) * 1000;
    const list = await Equipment.find();
    let total = list.reduce((s, e) => s + currentWatts(e), 0);
    const before = total;
    if (!limitW || total <= limitW) return { actions: [], before: round(before / 1000, 2), after: round(total / 1000, 2), limitKw: settings.maxLoadKw };

    const header = `Load ${round(before / 1000, 2)} kW > limit ${settings.maxLoadKw} kW`;
    const band = T.bandForDate();
    const touched = new Set();
    const candidates = () => list.filter((e) => e.status && !e.essential && !SAFETY_RE.test(e.name) && !touched.has(e.id)).sort((x, y) => currentWatts(y) - currentWatts(x));

    // ── Plan in memory (cheapest-to-comfort first), then apply in batches ──
    const defer = []; const reduce = new Map(); const off = []; const actions = [];
    const deferAt = deferTime();
    const deferShiftable = () => {
        for (const eq of candidates().filter((e) => e.shiftable)) {
            if (total <= limitW) break;
            total -= currentWatts(eq); touched.add(eq.id); defer.push(eq);
            actions.push({ device: eq.name, action: `deferred to ${deferAt}`, savedW: currentWatts(eq) });
        }
    };
    // Outside off-peak, flexible loads are the cheapest thing to move. During off-peak they are
    // exactly where they should be, so they are only postponed (by 60 min) as a last resort.
    if (band.key !== 'OFF_PEAK') deferShiftable();
    for (const eq of candidates()) {
        if (total <= limitW) break;
        const step = REDUCE_STEPS(eq, settings);
        if (!step) continue;
        const saved = currentWatts(eq) - currentWatts({ ...eq.toObject(), value: step.value });
        if (saved <= 0) continue;
        total -= saved; touched.add(eq.id);
        const key = String(step.value);
        reduce.set(key, [...(reduce.get(key) || []), eq]);
        actions.push({ device: eq.name, action: `reduced ${step.label}`, savedW: saved });
    }
    for (const eq of [...list].filter((e) => e.status && !e.essential && !SAFETY_RE.test(e.name) && !e.shiftable && !defer.includes(e)).sort((x, y) => currentWatts(y) - currentWatts(x))) {
        if (total <= limitW) break;
        const reducedTo = [...reduce.entries()].find(([, arr]) => arr.includes(eq));
        const w = reducedTo ? currentWatts({ ...eq.toObject(), value: Number(reducedTo[0]) }) : currentWatts(eq);
        total -= w; off.push(eq);
        actions.push({ device: eq.name, action: 'switched off', savedW: w });
    }

    if (total > limitW) deferShiftable(); // off-peak: postpone flexible loads only if still over the limit

    // ── Apply ──
    for (const eq of defer) {
        const kwh = currentWatts(eq) / 1000;
        // keep a repeating daily schedule if the device already has one; otherwise a one-off retry
        const keep = eq.schedule?.enabled && eq.schedule.repeat;
        await setDeviceState(eq, { status: false, ...(keep ? {} : { schedule: { enabled: true, time: deferAt, offTime: null, repeat: false, source: 'optimizer' } }) },
            { source, detail: `${header}: deferred to ${keep ? eq.schedule.time : deferAt}`, estimatedSavings: round(kwh * Math.max(0, band.rate - T.BANDS.OFF_PEAK.rate)) });
    }
    for (const [value, devs] of reduce) {
        const remaining = devs.filter((d) => !off.includes(d));
        if (remaining.length) await setManyDeviceStates(remaining, { value: Number(value) }, { source, detail: `${header}: turned down to ${value}` });
    }
    if (off.length) await setManyDeviceStates(off, { status: false }, { source, detail: `${header}: switched off` });

    if (actions.length) console.log(`⚖️  ${header} → ${actions.length} action(s) → ${round(total / 1000, 2)} kW`);
    return { actions, before: round(before / 1000, 2), after: round(total / 1000, 2), limitKw: settings.maxLoadKw };
};

// React quickly when a user/AI/device turns something on (debounced)
let loadCheckTimer = null;
const onDeviceTurnedOn = () => {
    clearTimeout(loadCheckTimer);
    loadCheckTimer = setTimeout(() => enforceLoadLimit().catch((e) => console.error('Load check error:', e.message)), 1500);
};

let timer = null;
let loadTimer = null;
const startAutopilot = (intervalMs = 5 * 60 * 1000) => {
    if (timer) return;
    console.log('🤖 Optimisation autopilot loop started (load check every 30 s)');
    timer = setInterval(() => runAutopilot().catch((e) => console.error('Autopilot error:', e.message)), intervalMs);
    loadTimer = setInterval(() => enforceLoadLimit().catch((e) => console.error('Load check error:', e.message)), 30_000);
};
const stopAutopilot = () => { clearInterval(timer); clearInterval(loadTimer); clearTimeout(loadCheckTimer); timer = null; loadTimer = null; };

/** Automation audit log, newest first. Optional since (Date) and sources filter. */
const getLog = (limit = 50, { since, sources } = {}) => {
    const q = {};
    if (since && !Number.isNaN(since.getTime())) q.createdAt = { $gt: since };
    if (sources?.length) q.source = { $in: sources };
    return AutomationLog.find(q).sort({ createdAt: -1 }).limit(limit).lean();
};

module.exports = { essentialKw, essentialRatedKw, deferTime, isAc, getRecommendations, applyRecommendation, applyAll, runAutopilot, startAutopilot, stopAutopilot, getLog, enforceLoadLimit, getLoadStatus, onDeviceTurnedOn };
