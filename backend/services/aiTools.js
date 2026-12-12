const { SchemaType } = require('@google/generative-ai');
const Equipment = require('../models/Equipment');
const AppSettings = require('../models/AppSettings');
const T = require('../config/tariff');
const analytics = require('./analyticsService');
const optimizer = require('./optimizer');
const { setDeviceState, findDeviceByName } = require('./deviceService');
const { currentWatts } = require('./powerModel');

const S = SchemaType;

/** Gemini function declarations. Executed server-side by `executeTool`. */
const declarations = [
    {
        name: 'get_devices',
        description: 'List devices (max 40) with live status, setpoint, watts, location and schedule. Filter by block (A/B/C/SQ), floor (0=ground), room code (e.g. A-101), category (hvac, lighting, fans, it, av, lab, kitchen, infra) or status.',
        parameters: {
            type: S.OBJECT,
            properties: {
                block: { type: S.STRING }, floor: { type: S.NUMBER }, room: { type: S.STRING }, category: { type: S.STRING },
                status: { type: S.STRING, enum: ['on', 'off'], format: 'enum' }, q: { type: S.STRING, description: 'name search' },
            },
        },
    },
    {
        name: 'get_campus_overview',
        description: 'Campus summary: each block with floors, devices on, live kW, energy today, rooms active and after-hours waste.',
        parameters: { type: S.OBJECT, properties: {} },
    },
    {
        name: 'control_group',
        description: 'Turn ON/OFF or SET many devices at once by location/type, e.g. all lights on Block A floor 2, all ACs in Block B, everything in room C-101. OFF never touches essential/safety devices.',
        parameters: {
            type: S.OBJECT,
            properties: {
                action: { type: S.STRING, enum: ['ON', 'OFF', 'SET'], format: 'enum' },
                value: { type: S.NUMBER, description: 'for SET (°C for ACs, % for lights, level for fans)' },
                block: { type: S.STRING }, floor: { type: S.NUMBER }, room: { type: S.STRING },
                category: { type: S.STRING, description: 'hvac | lighting | fans | it | av | lab | kitchen | infra' },
                roomType: { type: S.STRING, description: 'classroom | faculty | computerLab | engineeringLab | seminar | library | office | cafeteria | auditorium | conference | corridor' },
                include_essential: { type: S.BOOLEAN, description: 'only when the user explicitly asks to include essential devices' },
            },
            required: ['action'],
        },
    },
    {
        name: 'control_device',
        description: 'Turn a device ON/OFF or SET its value (AC/heater temperature °C, fan level 1-5, light/speaker %). Optionally after a delay.',
        parameters: {
            type: S.OBJECT,
            properties: {
                device_name: { type: S.STRING, description: 'Device name, fuzzy match allowed, e.g. "AC" or "EV charger"' },
                action: { type: S.STRING, enum: ['ON', 'OFF', 'SET'], format: 'enum' },
                value: { type: S.NUMBER, description: 'New setpoint when action is SET (or ON with a value)' },
                delay_minutes: { type: S.NUMBER, description: 'Execute after this many minutes instead of now' },
            },
            required: ['device_name', 'action'],
        },
    },
    {
        name: 'schedule_device',
        description: 'Schedule a device to switch ON at on_time (HH:MM 24h) and optionally OFF at off_time. Use repeat for daily schedules.',
        parameters: {
            type: S.OBJECT,
            properties: {
                device_name: { type: S.STRING },
                on_time: { type: S.STRING, description: 'HH:MM 24-hour' },
                off_time: { type: S.STRING, description: 'HH:MM 24-hour, optional' },
                repeat: { type: S.BOOLEAN },
                cancel: { type: S.BOOLEAN, description: 'true to clear the schedule' },
            },
            required: ['device_name'],
        },
    },
    {
        name: 'get_energy_summary',
        description: 'Energy, cost (₹), CO2, peak share, efficiency score, month-to-date and projected bill for a period.',
        parameters: { type: S.OBJECT, properties: { range: { type: S.STRING, enum: ['today', '7d', '30d', 'mtd', '90d'], format: 'enum' } } },
    },
    {
        name: 'get_device_usage',
        description: 'Per-device kWh, cost, peak-hour share and change vs previous period.',
        parameters: { type: S.OBJECT, properties: { range: { type: S.STRING, enum: ['today', '7d', '30d', 'mtd'], format: 'enum' } } },
    },
    {
        name: 'get_recommendations',
        description: 'Data-driven cost optimisation recommendations with ₹/month savings and their ids.',
        parameters: { type: S.OBJECT, properties: {} },
    },
    {
        name: 'apply_recommendations',
        description: 'Execute optimisation recommendations (schedule to off-peak, adjust setpoints, switch off idle devices). Pass ids, or all=true.',
        parameters: {
            type: S.OBJECT,
            properties: { ids: { type: S.ARRAY, items: { type: S.STRING } }, all: { type: S.BOOLEAN } },
        },
    },
    {
        name: 'set_autopilot',
        description: 'Enable or disable continuous automatic optimisation (defers flexible loads and enforces AC comfort setpoint during peak tariff).',
        parameters: { type: S.OBJECT, properties: { enabled: { type: S.BOOLEAN } }, required: ['enabled'] },
    },
    {
        name: 'get_load_status',
        description: 'Live total load (kW) vs the configured load limit, overload flag and heaviest running devices.',
        parameters: { type: S.OBJECT, properties: {} },
    },
    {
        name: 'set_load_limit',
        description: 'Set the maximum total load in kW. When autopilot is on and the load exceeds it, flexible loads are deferred, heavy devices turned down, then non-essential devices switched off. 0 disables.',
        parameters: { type: S.OBJECT, properties: { max_kw: { type: S.NUMBER } }, required: ['max_kw'] },
    },
    {
        name: 'balance_load',
        description: 'Immediately bring the total load under the load limit (defer, turn down, then switch off heavy non-essential devices).',
        parameters: { type: S.OBJECT, properties: {} },
    },
    {
        name: 'control_all',
        description: 'Turn ALL devices ON or OFF at once (whole campus + staff quarters). OFF keeps essential/safety devices (server room, lifts, fridges, router, camera) running unless include_essential is true — only set it when the user explicitly asks to switch off essential devices too.',
        parameters: { type: S.OBJECT, properties: { action: { type: S.STRING, enum: ['ON', 'OFF'], format: 'enum' }, include_essential: { type: S.BOOLEAN } }, required: ['action'] },
    },
    {
        name: 'get_tariff',
        description: 'Time-of-day tariff windows and the current band/rate.',
        parameters: { type: S.OBJECT, properties: {} },
    },
];

const deviceView = (e) => ({
    id: e.id, name: e.name, zone: e.zone, status: e.status ? 'ON' : 'OFF', ratedWatts: e.power, currentWatts: currentWatts(e),
    value: e.value, unit: e.unit, range: e.minScale != null ? [e.minScale, e.maxScale] : null,
    shiftable: e.shiftable, essential: e.essential,
    schedule: e.schedule?.enabled ? { on: e.schedule.time, off: e.schedule.offTime, repeat: e.schedule.repeat } : null,
});

const hhmmIn = (minutes) => {
    const d = new Date(Date.now() + Math.max(1, Math.round(minutes)) * 60000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const validTime = (t) => typeof t === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(t.trim());
const padTime = (t) => t.trim().padStart(5, '0');

/** Execute a tool call. Returns a JSON-serialisable result. */
const executeTool = async (name, args = {}) => {
    switch (name) {
        case 'get_devices': {
            const { buildFilter } = require('./campusService');
            const list = await Equipment.find(buildFilter(args));
            const sorted = list.sort((a, b) => currentWatts(b) - currentWatts(a));
            return {
                matched: list.length, on: list.filter((e) => e.status).length,
                totalCurrentWatts: list.reduce((s, e) => s + currentWatts(e), 0),
                devices: sorted.slice(0, 40).map(deviceView), truncated: list.length > 40,
            };
        }
        case 'get_campus_overview': {
            const { overview } = require('./campusService');
            const o = await overview();
            return {
                totals: o.totals, afterHours: o.afterHours,
                blocks: o.blocks.map((b) => ({
                    block: b.block, name: b.name, devices: b.devices, on: b.on, liveKw: b.liveKw, kwhToday: b.kwhToday, afterHoursOn: b.afterHoursOn,
                    floors: b.floors.map((f) => ({ floor: f.floor, label: f.label, on: f.on, liveKw: f.liveKw, activeRooms: f.rooms.filter((r) => r.on).map((r) => r.room) })),
                })),
            };
        }
        case 'control_group': {
            const { bulkAction } = require('./campusService');
            const { action, value, include_essential: includeEssential, ...filter } = args;
            if (!Object.keys(filter).some((k) => filter[k] !== undefined && filter[k] !== '')) return { ok: false, error: 'Give a block, floor, room, category or roomType (use control_all for everything)' };
            const r = await bulkAction({ filter, action, value, includeEssential: Boolean(includeEssential), source: 'ai', label: 'AI group' });
            const load = String(action).toUpperCase() !== 'OFF' ? await optimizer.enforceLoadLimit() : { actions: [] };
            return { ok: true, ...r, loadManagement: load.actions.length ? { limitKw: load.limitKw, actions: load.actions } : null };
        }
        case 'control_device': {
            const eq = await findDeviceByName(args.device_name);
            if (!eq) return { ok: false, error: `No device matches "${args.device_name}"` };
            const action = String(args.action || '').toUpperCase();
            const delay = Number(args.delay_minutes) || 0;
            if (delay > 0) {
                if (action === 'OFF') {
                    await setDeviceState(eq, { schedule: { enabled: true, time: null, offTime: hhmmIn(delay), repeat: false, source: 'ai' } }, { source: 'ai', detail: `AI scheduled OFF in ${delay} min` });
                } else {
                    await setDeviceState(eq, { ...(args.value != null ? { value: args.value } : {}), schedule: { enabled: true, time: hhmmIn(delay), offTime: null, repeat: false, source: 'ai' } }, { source: 'ai', detail: `AI scheduled ON in ${delay} min` });
                }
                return { ok: true, device: eq.name, scheduled: `${action} in ${delay} min` };
            }
            const changes = {};
            if (action === 'ON') changes.status = true;
            if (action === 'OFF') changes.status = false;
            if ((action === 'SET' || action === 'ON') && args.value != null) changes.value = Number(args.value);
            if (action === 'SET' && !eq.status) changes.status = true;
            if (!Object.keys(changes).length) return { ok: false, error: 'Nothing to change' };
            const updated = await setDeviceState(eq, changes, { source: 'ai' });
            const load = updated.status ? await optimizer.enforceLoadLimit() : { actions: [] };
            const final = load.actions.length ? await Equipment.findOne({ id: updated.id }) : updated;
            return { ok: true, device: deviceView(final), loadManagement: load.actions.length ? { limitKw: load.limitKw, before: load.before, after: load.after, actions: load.actions } : null };
        }
        case 'schedule_device': {
            const eq = await findDeviceByName(args.device_name);
            if (!eq) return { ok: false, error: `No device matches "${args.device_name}"` };
            if (args.cancel) {
                await setDeviceState(eq, { schedule: { enabled: false, time: null, offTime: null, repeat: false, source: 'ai' } }, { source: 'ai' });
                return { ok: true, device: eq.name, schedule: null };
            }
            if (!validTime(args.on_time || '') && !validTime(args.off_time || '')) return { ok: false, error: 'Provide on_time and/or off_time as HH:MM' };
            const schedule = {
                enabled: true, time: validTime(args.on_time || '') ? padTime(args.on_time) : null,
                offTime: validTime(args.off_time || '') ? padTime(args.off_time) : null, repeat: Boolean(args.repeat), source: 'ai',
            };
            await setDeviceState(eq, { schedule }, { source: 'ai' });
            const band = schedule.time ? T.bandForHour(Number(schedule.time.slice(0, 2))) : null;
            return { ok: true, device: eq.name, schedule, tariffAtStart: band ? `${band.label} ₹${band.rate}/kWh` : null };
        }
        case 'get_energy_summary': {
            const s = await analytics.summary(args.range || 'mtd');
            return {
                range: s.range, totalKwh: s.totalKwh, totalCost: s.totalCost, co2Kg: s.co2Kg, avgDailyCost: s.avgDailyCost,
                peakSharePct: s.peakSharePct, efficiencyScore: s.efficiencyScore, change: s.change, livePowerKw: s.live.kw,
                activeDevices: s.live.activeDevices, today: s.today, month: s.month, currentTariff: s.currentTariff, autopilot: s.autoOptimize,
            };
        }
        case 'get_device_usage': {
            const d = await analytics.deviceBreakdown(args.range || '30d');
            return { range: args.range || '30d', devices: d.map(({ name, kwh, cost, peakSharePct, sharePct, changePct, hours }) => ({ name, kwh, cost, peakSharePct, sharePct, changePct, hours })) };
        }
        case 'get_recommendations': {
            const r = await optimizer.getRecommendations();
            return { recommendations: r.map(({ id, title, description, monthlySavings, priority, applied }) => ({ id, title, description, monthlySavings, priority, applied })), totalMonthlySavings: analytics.round(r.reduce((s, x) => s + x.savings, 0)) };
        }
        case 'apply_recommendations': {
            if (args.all || !args.ids?.length) {
                const res = await optimizer.applyAll('ai');
                return { applied: res.filter((r) => !r.error).map((r) => r.recommendation.title), errors: res.filter((r) => r.error) };
            }
            const out = [];
            for (const id of args.ids) {
                try { out.push((await optimizer.applyRecommendation(id, 'ai')).recommendation.title); } catch (e) { out.push(`${id}: ${e.message}`); }
            }
            return { applied: out };
        }
        case 'set_autopilot': {
            const s = await AppSettings.findOneAndUpdate({ key: 'global' }, { $set: { autoOptimize: Boolean(args.enabled) } }, { upsert: true, returnDocument: 'after' });
            let actions = [];
            if (s.autoOptimize) actions = await optimizer.runAutopilot();
            const load = await optimizer.getLoadStatus();
            return {
                ok: true, autopilot: s.autoOptimize, limitKw: s.maxLoadKw, loadKw: load.kw, tariff: T.bandForDate().label,
                immediateActions: actions.slice(0, 8), moreActions: Math.max(0, actions.length - 8),
                rules: 'Keeps load under the limit (defer flexible loads, turn down ACs/lights/fans, then switch off non-essential devices); during peak tariff defers EV chargers/heaters to 22:00 and holds ACs at the comfort setpoint.',
            };
        }
        case 'get_load_status':
            return optimizer.getLoadStatus();
        case 'set_load_limit': {
            const v = Number(args.max_kw);
            const floor = await optimizer.essentialRatedKw();
            if (!(v >= 0 && v <= 1000)) return { ok: false, error: 'max_kw must be between 0 and 1000' };
            if (v > 0 && v < floor) return { ok: false, error: `A ${v} kW limit is below the essential load (${floor} kW for server room, lifts, fridges, router and camera), so it could never be met. Use at least ${Math.ceil(floor)} kW, or 0 to disable the limit.` };
            const s = await AppSettings.findOneAndUpdate({ key: 'global' }, { $set: { maxLoadKw: v } }, { upsert: true, returnDocument: 'after' });
            const result = s.autoOptimize ? await optimizer.enforceLoadLimit() : { actions: [] };
            return { ok: true, maxLoadKw: v, autopilot: s.autoOptimize, immediateActions: result.actions, loadNowKw: result.after };
        }
        case 'balance_load': {
            const r = await optimizer.enforceLoadLimit({ force: true, source: 'ai' });
            return { ok: true, ...r, note: r.actions.length ? undefined : 'Load already within the limit' };
        }
        case 'control_all': {
            const { bulkAction } = require('./campusService');
            const on = String(args.action).toUpperCase() === 'ON';
            const r = await bulkAction({ filter: {}, action: on ? 'ON' : 'OFF', includeEssential: Boolean(args.include_essential), source: 'ai', label: `AI all ${on ? 'ON' : 'OFF'}` });
            const loadManagement = on ? await optimizer.enforceLoadLimit() : { actions: [] };
            const after = await Equipment.find();
            return {
                ok: true, action: on ? 'ON' : 'OFF', changed: r.changedNames, changedCount: r.changed, requestedKw: r.totalKw,
                keptOnEssential: r.keptOn, note: r.keptOn.length ? `${r.keptOn.length} essential/safety devices were kept running on purpose. Tell the user which, and that they can say "turn off everything including essential" to force it.` : undefined,
                totalKw: Math.round(after.reduce((s, e) => s + currentWatts(e), 0)) / 1000,
                loadManagement: loadManagement.actions.length ? { limitKw: loadManagement.limitKw, actions: loadManagement.actions } : null,
            };
        }
        case 'get_tariff':
            return { windows: T.WINDOWS.map(({ start, end, label, rate }) => ({ start, end, label, rate })), current: T.bandForDate() };
        default:
            return { ok: false, error: `Unknown tool ${name}` };
    }
};

const MUTATING = new Set(['control_group', 'control_device', 'schedule_device', 'apply_recommendations', 'set_autopilot', 'set_load_limit', 'balance_load', 'control_all']);

module.exports = { declarations, executeTool, MUTATING };
