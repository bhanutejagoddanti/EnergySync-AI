/**
 * Generates 6 months of realistic EquipmentUsage history (ON/OFF sessions)
 * for the EXISTING devices, then rebuilds the hourly EnergyReading roll-up
 * that the analytics endpoints query.
 *
 *   npm run seed                 # 180 days (default)
 *   node scripts/seedUsageHistory.js --days 90
 *
 * - Devices are not created or added: only equipment already in the database is used.
 * - Only previously seeded sessions (source: 'seed') are replaced; live sessions are kept.
 * - Deterministic PRNG, so every run produces the same history.
 * - The history deliberately contains tariff-unfriendly habits (EV charging in the
 *   evening peak, AC at 21-23°C) so the optimiser has real savings to find.
 */
require('dotenv').config({ quiet: true });
const mongoose = require('mongoose');
const Equipment = require('../models/Equipment');
const EquipmentUsage = require('../models/EquipmentUsage');
const EnergyReading = require('../models/EnergyReading');
const SiteHourly = require('../models/SiteHourly');
const { bandForDate } = require('../config/tariff');
const { loadFactor } = require('../services/powerModel');

const argDays = process.argv.indexOf('--days');
const DAYS = argDays > -1 ? Number(process.argv[argDays + 1]) : 180;
const HOUR = 3_600_000;
const MIN = 60_000;

// Deterministic PRNG (mulberry32)
let seed = 20261211;
const rand = () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const jitter = (x, pct = 0.15) => Math.max(0, x * (1 + (rand() * 2 - 1) * pct));

// Cooling demand by month (Jan..Dec) for a hot Indian city
const AC_SEASON = [0.15, 0.25, 0.55, 0.85, 1.0, 0.9, 0.7, 0.7, 0.75, 0.6, 0.35, 0.2];

/**
 * Usage profile per device name: fraction of each hour the device is ON (0..1)
 * and the setpoint used. Matched case-insensitively on the device name.
 */
const PROFILES = [
    [/\bac\b|air ?con/i, (h, d) => {
        const s = AC_SEASON[d.month];
        let f = 0;
        if (h >= 13 && h < 17) f = 0.55 * s;
        if (h >= 19) f = 0.8 * s;
        if (h < 5) f = 0.6 * s;
        if (d.weekend && h >= 10 && h < 13) f = 0.6 * s;
        return { f, value: d.acSetpoint };
    }],
    [/fridge|refrigerator/i, () => ({ f: jitter(0.42, 0.2), cycle: true })],
    [/speaker/i, (h, d) => ({ f: h >= 19 && h < 23 ? (d.weekend ? 0.7 : 0.35) : 0 })],
    [/light/i, (h) => ({ f: h >= 18 && h < 23 ? 0.9 : h >= 5 && h < 7 ? 0.5 : 0 })],
    [/\btv\b|television/i, (h, d) => ({ f: h >= 19 && h < 23 ? 0.85 : d.weekend && h >= 11 && h < 16 ? 0.6 : 0 })],
    [/fan/i, (h) => ({ f: h >= 10 && h < 18 ? 0.5 : 0 })],
    [/router|wifi|camera|cctv/i, () => ({ f: 1 })],
    [/elevator|lift/i, (h) => ({ f: h >= 7 && h < 22 ? jitter(0.06, 0.5) : 0.01, cycle: true })],
    [/ev|charger/i, (h, d) => {      // plugged in on arrival home -> evening PEAK charging
        if (!d.evDay) return { f: 0 };
        return { f: { 18: 0.5, 19: 1, 20: 1, 21: 0.4 }[h] || 0 };
    }],
];
// ── Campus profiles (by room type / category) ──────────────────────────────
// Class timetable: weekdays 09-17 (lunch at 13), Saturday half day, Sunday closed.
// Includes realistic waste: rooms left on after class / overnight.
const occupancy = (h, d, { open = 9, close = 17, sat = 13, prob = 0.8 } = {}) => {
    if (d.dow === 0) return 0;
    const end = d.dow === 6 ? sat : close;
    if (h < open || h >= end) return 0;
    if (h === 13) return prob * 0.4;
    return prob;
};
const CAMPUS = {
    classroom: (eq, h, d) => {
        const occ = d.roomOcc(eq.room, h);
        const left = d.leftOn(eq.room, h); // forgot to switch off after the last class
        const on = occ || left;
        const s = AC_SEASON[d.month];
        switch (eq.category) {
            case 'hvac': return { f: on ? 0.85 * s + 0.05 : 0, value: d.acSetpoint };
            case 'lighting': return { f: on ? 0.9 : 0 };
            case 'fans': return { f: on ? 0.9 * (1 - s * 0.5) : 0 };
            case 'av': return { f: occ ? 0.6 : left ? 0.5 : 0 };
            default: return { f: on ? 0.5 : 0 };
        }
    },
    faculty: (eq, h, d) => {
        const occ = occupancy(h, d, { open: 9, close: 18, prob: 0.9 }) > 0 || d.leftOn(eq.room, h);
        if (eq.category === 'hvac') return { f: occ ? 0.8 * AC_SEASON[d.month] + 0.1 : 0, value: d.acSetpoint };
        if (eq.category === 'it') return { f: occ ? 0.85 : h >= 18 && h < 22 ? 0.15 : 0.03 }; // PCs left on
        return { f: occ ? 0.8 : 0 };
    },
    computerLab: (eq, h, d) => {
        const occ = d.roomOcc(eq.room, h) || d.leftOn(eq.room, h);
        if (eq.category === 'hvac') return { f: occ ? 0.9 * AC_SEASON[d.month] + 0.1 : 0, value: d.acSetpoint };
        if (eq.category === 'it') return { f: occ ? 0.9 : 0.05 };
        return { f: occ ? 0.85 : 0 };
    },
    engineeringLab: (eq, h, d) => {
        const occ = d.roomOcc(eq.room, h);
        if (eq.category === 'lab') return { f: occ ? 0.45 : 0 };
        if (eq.category === 'hvac') return { f: occ ? 0.8 * AC_SEASON[d.month] + 0.1 : 0, value: d.acSetpoint };
        return { f: occ ? 0.85 : 0 };
    },
    seminar: (eq, h, d) => {
        const ev = d.event(eq.room, h);
        if (eq.category === 'hvac') return { f: ev ? 0.9 * AC_SEASON[d.month] + 0.1 : 0, value: d.acSetpoint };
        return { f: ev ? 0.9 : 0 };
    },
    auditorium: (eq, h, d) => {
        const ev = d.event(eq.room, h);
        if (eq.category === 'hvac') return { f: ev ? 0.95 * AC_SEASON[d.month] + 0.05 : 0, value: d.acSetpoint };
        return { f: ev ? 0.85 : 0 };
    },
    conference: (eq, h, d) => {
        const m = d.event(eq.room, h);
        if (eq.category === 'hvac') return { f: m ? 0.9 * AC_SEASON[d.month] : 0, value: d.acSetpoint };
        return { f: m ? 0.9 : 0 };
    },
    serverRoom: () => ({ f: 1 }),
    library: (eq, h, d) => {
        const open = d.dow === 0 ? h >= 10 && h < 17 : h >= 8 && h < 22;
        const busy = open ? (h >= 10 && h < 20 ? 0.9 : 0.5) : 0;
        if (eq.category === 'hvac') return { f: busy * AC_SEASON[d.month] + (open ? 0.1 : 0), value: d.acSetpoint };
        if (eq.category === 'fans') return { f: busy * (1 - AC_SEASON[d.month] * 0.5) };
        return { f: open ? 0.95 : 0 };
    },
    office: (eq, h, d) => {
        const occ = occupancy(h, d, { open: 9, close: 18, prob: 0.95 }) > 0;
        if (eq.category === 'hvac') return { f: occ ? 0.75 * AC_SEASON[d.month] + 0.1 : 0, value: d.acSetpoint };
        if (eq.category === 'it') return { f: occ ? 0.85 : 0.02 };
        return { f: occ ? 0.85 : 0 };
    },
    cafeteria: (eq, h, d) => {
        const open = h >= 7 && h < 20 && d.dow !== 0;
        if (eq.essential) return { f: jitter(0.45, 0.2), cycle: true };
        if (eq.type === 'Heating') return { f: h === 7 || h === 12 ? 0.8 : h === 18 ? 0.5 : 0, value: 60 }; // peak-hour heating
        if (eq.name.includes('Coffee')) return { f: open ? (h === 8 || h === 11 || h === 16 ? 0.6 : 0.2) : 0, cycle: true };
        return { f: open ? 0.9 : 0 };
    },
    corridor: (eq, h, d) => {
        if (eq.category === 'lighting') return { f: (h >= 18 && h < 23) || (h >= 6 && h < 8) ? 0.95 : h >= 23 || h < 6 ? 0.3 : 0.1 };
        return { f: d.dow !== 0 && h >= 8 && h < 18 ? 0.5 : 0.05, cycle: true };
    },
    infra: (eq, h, d) => {
        if (/lift/i.test(eq.name)) return { f: h >= 8 && h < 19 && d.dow !== 0 ? jitter(0.12, 0.4) : 0.01, cycle: true };
        if (/pump/i.test(eq.name)) return { f: h === 6 || h === 18 || h === 19 ? 0.9 : 0 }; // evening peak pumping
        if (/ev charger/i.test(eq.name)) return { f: d.dow !== 0 && d.evDay && h >= 9 && h < 12 ? 0.9 : 0 };  // morning peak charging
        if (/street/i.test(eq.name)) return { f: h >= 18 || h < 6 ? 1 : 0 };
        return { f: 0 };
    },
};

const profileFor = (eq) => {
    if (eq.roomType && CAMPUS[eq.roomType]) return (h, d) => CAMPUS[eq.roomType](eq, h, d);
    return PROFILES.find(([re]) => re.test(eq.name))?.[1]
        || ((h) => ({ f: eq.essential ? 1 : h >= 18 && h < 23 ? 0.4 : 0 }));
};

/** Per-day helpers: deterministic room timetables, after-hours waste and events. */
const dayHelpers = (day) => {
    const occ = new Map(); const left = new Map(); const events = new Map();
    const roomOcc = (room, h) => {
        if (!occ.has(room)) {
            occ.set(room, Array.from({ length: 24 }, (_, hh) => rand() < occupancy(hh, day)));
            // ~12% of rooms left running after the last class for 1-3 h; ~3% overnight
            const r = rand();
            const lastHour = occ.get(room).lastIndexOf(true);
            left.set(room, lastHour < 0 ? 0 : r < 0.03 ? 24 - lastHour - 1 : r < 0.15 ? 1 + Math.floor(rand() * 3) : 0);
        }
        return occ.get(room)[h];
    };
    const leftOn = (room, h) => {
        roomOcc(room, 0);
        const lastHour = occ.get(room).lastIndexOf(true);
        return lastHour >= 0 && h > lastHour && h <= lastHour + left.get(room);
    };
    const event = (room, h) => {
        if (!events.has(room)) {
            const has = day.dow !== 0 && rand() < 0.35;
            const start = rand() < 0.5 ? 10 : 15;
            events.set(room, has ? [start, start + 2 + Math.floor(rand() * 2)] : null);
        }
        const e = events.get(room);
        return Boolean(e && h >= e[0] && h < e[1]);
    };
    return { roomOcc, leftOn, event };
};

/** Turn hourly ON-fractions into realistic sessions (merging contiguous running hours). */
const buildSessions = (eq, dayStart, day) => {
    const profile = profileFor(eq);
    const sessions = [];
    let open = null;
    for (let h = 0; h < 24; h++) {
        const { f: raw, value, cycle } = profile(h, day);
        const f = Math.min(1, Math.max(0, raw || 0));
        const hourStart = dayStart.getTime() + h * HOUR;
        if (f < 0.02) { if (open) { sessions.push(open); open = null; } continue; }
        const minutes = Math.max(2, Math.round(f * 60));
        if (f >= 0.97 && !cycle) {
            // runs the full hour: extend the open session
            if (open && open.end === hourStart && open.value === value) open.end = hourStart + HOUR;
            else { if (open) sessions.push(open); open = { start: hourStart, end: hourStart + HOUR, value }; }
            continue;
        }
        // partial hour: continue an open session into this hour, else start at a random offset
        if (open && open.end === hourStart && !cycle) {
            open.end = hourStart + minutes * MIN;
            sessions.push(open); open = null;
        } else {
            if (open) { sessions.push(open); open = null; }
            const offset = Math.floor(rand() * (60 - minutes + 1));
            const s = { start: hourStart + offset * MIN, end: hourStart + (offset + minutes) * MIN, value };
            if (offset + minutes === 60 && !cycle) open = s; else sessions.push(s);
        }
    }
    if (open) sessions.push(open);
    return sessions;
};

(async () => {
    try {
        await mongoose.connect(process.env.MONGO_URI || 'mongodb://localhost:27017/energisync');
        const devices = await Equipment.find().lean();
        if (!devices.length) throw new Error('No equipment found. Run `npm run seed:devices` first.');

        const now = new Date();
        const today = new Date(now); today.setHours(0, 0, 0, 0);
        const from = new Date(today); from.setDate(from.getDate() - DAYS);

        const usageDocs = [];
        const hourly = new Map(); // `${equipmentId}|${hourTs}` -> reading

        for (let dayStart = new Date(from); dayStart < now; dayStart.setDate(dayStart.getDate() + 1)) {
            const dow = dayStart.getDay();
            const weekend = dow === 0 || dow === 6;
            const day = {
                dow, weekend, month: dayStart.getMonth(),
                evDay: rand() < 0.55, acSetpoint: 21 + Math.floor(rand() * 3),
            };
            Object.assign(day, dayHelpers(day));
            for (const eq of devices) {
                for (const s of buildSessions(eq, new Date(dayStart), day)) {
                    const end = Math.min(s.end, now.getTime());
                    if (end <= s.start) continue;
                    const watts = jitter(eq.power * loadFactor({ ...eq, value: s.value ?? eq.value }), 0.08);
                    let kwh = 0; let cost = 0;
                    // split the session across hour buckets for ToD cost + hourly roll-up
                    for (let t = s.start; t < end;) {
                        const hourDate = new Date(t); hourDate.setMinutes(0, 0, 0);
                        const hourTs = hourDate.getTime();
                        const sliceEnd = Math.min(end, hourTs + HOUR);
                        const sliceKwh = (watts / 1000) * ((sliceEnd - t) / HOUR);
                        const band = bandForDate(new Date(t));
                        kwh += sliceKwh; cost += sliceKwh * band.rate;
                        const key = `${eq.id}|${hourTs}`;
                        const r = hourly.get(key) || { ts: new Date(hourTs), equipmentId: eq.id, zone: eq.zone, kwh: 0, cost: 0, rate: band.rate, band: band.key, onMinutes: 0, source: 'seed' };
                        r.kwh += sliceKwh; r.cost += sliceKwh * band.rate; r.onMinutes += (sliceEnd - t) / MIN;
                        hourly.set(key, r);
                        t = sliceEnd;
                    }
                    usageDocs.push({
                        equipmentId: eq.id, startTime: new Date(s.start), endTime: new Date(end),
                        durationHours: +((end - s.start) / HOUR).toFixed(4),
                        energyConsumed: +kwh.toFixed(5), cost: +cost.toFixed(4), source: 'seed',
                    });
                }
            }
        }

        // Replace previously seeded history only (live sessions are kept)
        await EquipmentUsage.deleteMany({ source: 'seed' });
        for (let i = 0; i < usageDocs.length; i += 5000) await EquipmentUsage.insertMany(usageDocs.slice(i, i + 5000), { ordered: false });

        // Rebuild the hourly roll-up for the seeded period (current hour is left to the live recorder)
        const currentHour = new Date(now); currentHour.setMinutes(0, 0, 0);
        await EnergyReading.deleteMany({ ts: { $lt: currentHour } });
        const readings = [...hourly.values()].filter((r) => r.ts < currentHour).map((r) => ({
            ...r, kwh: +r.kwh.toFixed(5), cost: +r.cost.toFixed(4), onMinutes: Math.round(r.onMinutes),
        }));
        for (let i = 0; i < readings.length; i += 5000) await EnergyReading.insertMany(readings.slice(i, i + 5000), { ordered: false });

        await SiteHourly.rebuild();

        const total = usageDocs.reduce((s, d) => s + d.energyConsumed, 0);
        console.log(`✅ ${usageDocs.length} EquipmentUsage sessions for ${devices.length} existing devices over ${DAYS} days (${total.toFixed(0)} kWh)`);
        console.log(`   ${readings.length} hourly EnergyReading rows rebuilt for analytics`);
        process.exit(0);
    } catch (err) {
        console.error('Usage history seeding failed:', err);
        process.exit(1);
    }
})();
