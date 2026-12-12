const EnergyReading = require('../models/EnergyReading');
const SiteHourly = require('../models/SiteHourly');
const Equipment = require('../models/Equipment');
const AutomationLog = require('../models/AutomationLog');
const AppSettings = require('../models/AppSettings');
const T = require('../config/tariff');
const { currentWatts } = require('./powerModel');

const TZ = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const DAY = 86_400_000;
const round = (n, d = 2) => Math.round((Number(n) || 0) * 10 ** d) / 10 ** d;
const pctChange = (cur, prev) => (prev > 0 ? round(((cur - prev) / prev) * 100, 1) : null);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Resolve a range keyword into [from, to) plus the equally long previous period. */
const resolveRange = (range = '30d') => {
    const to = new Date();
    let from;
    if (range === 'today') { from = new Date(to); from.setHours(0, 0, 0, 0); }
    else if (range === 'mtd') from = new Date(to.getFullYear(), to.getMonth(), 1);
    else {
        const m = /^(\d+)([hd])$/.exec(range) || [null, '30', 'd'];
        from = new Date(to - Number(m[1]) * (m[2] === 'h' ? 3_600_000 : DAY));
    }
    const span = to - from;
    return { from, to, prevFrom: new Date(from - span), prevTo: from, days: span / DAY };
};

const totals = async (from, to, extraMatch = {}) => {
    if (!Object.keys(extraMatch).length) {
        const [site] = await SiteHourly.aggregate([
            { $match: { ts: { $gte: from, $lt: to } } },
            { $group: { _id: null, kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' }, peakKwh: { $sum: '$peakKwh' }, offPeakKwh: { $sum: '$offPeakKwh' } } },
        ]);
        return site || { kwh: 0, cost: 0, peakKwh: 0, offPeakKwh: 0 };
    }
    const [row] = await EnergyReading.aggregate([
        { $match: { ts: { $gte: from, $lt: to }, ...extraMatch } },
        {
            $group: {
                _id: null,
                kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' },
                peakKwh: { $sum: { $cond: [{ $eq: ['$band', 'PEAK'] }, '$kwh', 0] } },
                offPeakKwh: { $sum: { $cond: [{ $eq: ['$band', 'OFF_PEAK'] }, '$kwh', 0] } },
            },
        },
    ]);
    return row || { kwh: 0, cost: 0, peakKwh: 0, offPeakKwh: 0 };
};

const livePower = async () => {
    const list = await Equipment.find();
    const watts = list.reduce((s, e) => s + currentWatts(e), 0);
    return { watts, kw: round(watts / 1000, 3), activeDevices: list.filter((e) => e.status).length, totalDevices: list.length };
};

/**
 * Efficiency score 0-100: rewards low peak share, high off-peak share, and
 * consumption at or below the previous period.
 */
const efficiencyScore = (cur, prev) => {
    if (!cur.kwh) return 100;
    const peakShare = cur.peakKwh / cur.kwh;
    const offShare = cur.offPeakKwh / cur.kwh;
    let score = 100 - peakShare * 80 + offShare * 20;
    if (prev.kwh) score -= Math.max(0, (cur.kwh / prev.kwh - 1) * 50);
    return Math.round(Math.max(0, Math.min(100, score)));
};

const summary = async (range = '30d') => {
    const r = resolveRange(range);
    const [cur, prev, live, settings] = await Promise.all([
        totals(r.from, r.to), totals(r.prevFrom, r.prevTo), livePower(), AppSettings.get(),
    ]);

    // Month-to-date and projection
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const elapsedDays = Math.max((now - monthStart) / DAY, 1 / 24);
    const mtd = await totals(monthStart, now);
    const projectedKwh = (mtd.kwh / elapsedDays) * daysInMonth;
    const projectedEnergyCost = (mtd.cost / elapsedDays) * daysInMonth;

    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today - DAY);
    const sameTimeYesterday = new Date(now - DAY);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const [todayT, yestT, prevMonth] = await Promise.all([totals(today, now), totals(yesterday, sameTimeYesterday), totals(prevMonthStart, monthStart)]);

    const [saved] = await AutomationLog.aggregate([
        { $match: { createdAt: { $gte: monthStart } } },
        { $group: { _id: null, rupees: { $sum: '$estimatedSavings' }, kwh: { $sum: '$kwhSaved' } } },
    ]);

    // What the same energy would have cost if peak load ran off-peak
    const shiftableCostAtOffPeak = cur.cost - cur.peakKwh * (T.BANDS.PEAK.rate - T.BANDS.OFF_PEAK.rate);

    return {
        range, from: r.from, to: r.to,
        live,
        totalKwh: round(cur.kwh), totalCost: round(cur.cost), co2Kg: round(cur.kwh * T.EMISSION_FACTOR),
        avgDailyKwh: round(cur.kwh / r.days), avgDailyCost: round(cur.cost / r.days),
        peakSharePct: cur.kwh ? round((cur.peakKwh / cur.kwh) * 100, 1) : 0,
        offPeakSharePct: cur.kwh ? round((cur.offPeakKwh / cur.kwh) * 100, 1) : 0,
        avgRate: cur.kwh ? round(cur.cost / cur.kwh) : 0,
        change: {
            kwhPct: pctChange(cur.kwh, prev.kwh), costPct: pctChange(cur.cost, prev.cost),
        },
        previous: { totalKwh: round(prev.kwh), totalCost: round(prev.cost) },
        efficiencyScore: efficiencyScore(cur, prev),
        maxPossibleShiftSavings: round(cur.cost - Math.max(0, shiftableCostAtOffPeak)),
        today: { kwh: round(todayT.kwh), cost: round(todayT.cost), kwhChangePct: pctChange(todayT.kwh, yestT.kwh), costChangePct: pctChange(todayT.cost, yestT.cost) },
        month: {
            label: now.toLocaleString('en-IN', { month: 'long', year: 'numeric' }),
            kwh: round(mtd.kwh), energyCost: round(mtd.cost),
            projectedKwh: round(projectedKwh), projectedEnergyCost: round(projectedEnergyCost),
            projectedBill: round(billFromEnergyCost(projectedEnergyCost).total),
            budget: settings.monthlyBudget || round(billFromEnergyCost(prevMonth.cost).total),
            savingsAchieved: round(saved?.rupees || 0), kwhSaved: round(saved?.kwh || 0),
            co2AvoidedKg: round((saved?.kwh || 0) * T.EMISSION_FACTOR),
        },
        autoOptimize: settings.autoOptimize,
        currentTariff: T.bandForDate(now),
    };
};

/** Bucketed series: interval 'hour' | 'day' | 'month'. */
const timeseries = async ({ range = '7d', interval, equipmentId, block } = {}) => {
    const r = resolveRange(range);
    const unit = interval || (r.days <= 2 ? 'hour' : r.days <= 120 ? 'day' : 'month');
    const match = { ts: { $gte: r.from, $lt: r.to } };
    const bucket = { $dateTrunc: { date: '$ts', unit, timezone: TZ } };
    let rows;
    if (equipmentId || block) {
        if (equipmentId) match.equipmentId = Number(equipmentId);
        if (block) match.equipmentId = { $in: await Equipment.distinct('id', { block }) };
        rows = await EnergyReading.aggregate([
            { $match: match },
            {
                $group: {
                    _id: bucket, kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' },
                    peak: { $sum: { $cond: [{ $eq: ['$band', 'PEAK'] }, '$kwh', 0] } },
                    normal: { $sum: { $cond: [{ $eq: ['$band', 'NORMAL'] }, '$kwh', 0] } },
                    offPeak: { $sum: { $cond: [{ $eq: ['$band', 'OFF_PEAK'] }, '$kwh', 0] } },
                },
            },
            { $sort: { _id: 1 } },
        ]);
    } else {
        rows = await SiteHourly.aggregate([
            { $match: match },
            { $group: { _id: bucket, kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' }, peak: { $sum: '$peakKwh' }, normal: { $sum: '$normalKwh' }, offPeak: { $sum: '$offPeakKwh' } } },
            { $sort: { _id: 1 } },
        ]);
    }
    const label = (d) => {
        const dt = new Date(d);
        if (unit === 'hour') return `${String(dt.getHours()).padStart(2, '0')}:00`;
        if (unit === 'month') return `${MONTHS[dt.getMonth()]} ${String(dt.getFullYear()).slice(2)}`;
        return `${dt.getDate()} ${MONTHS[dt.getMonth()]}`;
    };
    return {
        range, interval: unit,
        points: rows.map((x) => ({
            ts: x._id, label: label(x._id),
            kwh: round(x.kwh, 3), cost: round(x.cost), co2: round(x.kwh * T.EMISSION_FACTOR, 3),
            peak: round(x.peak, 3), normal: round(x.normal, 3), offPeak: round(x.offPeak, 3),
        })),
    };
};

/** Average kWh per hour-of-day over the last N days, with tariff overlay. */
const hourlyProfile = async (days = 30) => {
    const from = new Date(Date.now() - days * DAY);
    const rows = await SiteHourly.aggregate([
        { $match: { ts: { $gte: from } } },
        { $group: { _id: { $hour: { date: '$ts', timezone: TZ } }, kwh: { $sum: '$kwh' } } },
    ]);
    return Array.from({ length: 24 }, (_, h) => {
        const row = rows.find((x) => x._id === h);
        const band = T.bandForHour(h);
        return { hour: `${String(h).padStart(2, '0')}:00`, avgKwh: round((row?.kwh || 0) / days, 3), rate: band.rate, band: band.key, bandLabel: band.label };
    });
};

/** Per-device consumption for a range with previous-period comparison. */
const deviceBreakdown = async (range = '30d') => {
    const r = resolveRange(range);
    const group = (from, to) => EnergyReading.aggregate([
        { $match: { ts: { $gte: from, $lt: to } } },
        {
            $group: {
                _id: '$equipmentId', kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' }, onMinutes: { $sum: '$onMinutes' },
                peakKwh: { $sum: { $cond: [{ $eq: ['$band', 'PEAK'] }, '$kwh', 0] } },
            },
        },
    ]);
    const [cur, prev, devices] = await Promise.all([group(r.from, r.to), group(r.prevFrom, r.prevTo), Equipment.find().lean()]);
    const total = cur.reduce((s, x) => s + x.kwh, 0) || 1;
    return devices.map((eq) => {
        const c = cur.find((x) => x._id === eq.id) || { kwh: 0, cost: 0, onMinutes: 0, peakKwh: 0 };
        const p = prev.find((x) => x._id === eq.id) || { kwh: 0, cost: 0 };
        return {
            id: eq.id, name: eq.name, zone: eq.zone, type: eq.type, power: eq.power, status: eq.status,
            shiftable: eq.shiftable, essential: eq.essential,
            kwh: round(c.kwh), cost: round(c.cost), hours: round(c.onMinutes / 60, 1),
            peakKwh: round(c.peakKwh), peakSharePct: c.kwh ? round((c.peakKwh / c.kwh) * 100, 1) : 0,
            sharePct: round((c.kwh / total) * 100, 1), co2Kg: round(c.kwh * T.EMISSION_FACTOR),
            prevKwh: round(p.kwh), prevCost: round(p.cost), changePct: pctChange(c.kwh, p.kwh),
        };
    }).sort((a, b) => b.kwh - a.kwh);
};

/** kWh / cost per block and per floor for a range. */
const blockBreakdown = async (range = '30d') => {
    const r = resolveRange(range);
    const [rows, devices] = await Promise.all([
        EnergyReading.aggregate([
            { $match: { ts: { $gte: r.from, $lt: r.to } } },
            { $group: { _id: '$equipmentId', kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' }, peakKwh: { $sum: { $cond: [{ $eq: ['$band', 'PEAK'] }, '$kwh', 0] } } } },
        ]),
        Equipment.find({}, { id: 1, block: 1, blockName: 1, floor: 1, status: 1, power: 1, value: 1, unit: 1, type: 1, maxScale: 1 }).lean(),
    ]);
    const byId = new Map(rows.map((x) => [x._id, x]));
    const blocks = new Map();
    for (const d of devices) {
        const key = d.block || 'Other';
        const b = blocks.get(key) || { block: key, name: d.blockName || key, kwh: 0, cost: 0, peakKwh: 0, devices: 0, on: 0, liveKw: 0, floors: new Map() };
        const u = byId.get(d.id) || { kwh: 0, cost: 0, peakKwh: 0 };
        b.kwh += u.kwh; b.cost += u.cost; b.peakKwh += u.peakKwh; b.devices += 1;
        if (d.status) { b.on += 1; b.liveKw += currentWatts(d) / 1000; }
        const fl = b.floors.get(d.floor ?? 0) || { floor: d.floor ?? 0, kwh: 0, cost: 0 };
        fl.kwh += u.kwh; fl.cost += u.cost;
        b.floors.set(d.floor ?? 0, fl);
        blocks.set(key, b);
    }
    return [...blocks.values()].map((b) => ({
        ...b, kwh: round(b.kwh), cost: round(b.cost), liveKw: round(b.liveKw, 2), peakSharePct: b.kwh ? round((b.peakKwh / b.kwh) * 100, 1) : 0,
        floors: [...b.floors.values()].sort((x, y) => x.floor - y.floor).map((f) => ({ ...f, kwh: round(f.kwh), cost: round(f.cost) })),
    })).sort((a, b) => a.block.localeCompare(b.block));
};

/** Tiny TTL cache so dashboards polling many endpoints stay fast at campus scale. */
const cache = new Map();
const cached = (fn, ttlMs = 30000) => async (...args) => {
    const key = `${fn.name}:${JSON.stringify(args)}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = await fn(...args);
    cache.set(key, { at: Date.now(), value });
    return value;
};
const clearCache = () => cache.clear();

/** Convert an energy-charge amount into a full bill. */
const billFromEnergyCost = (energy) => {
    const B = T.BILLING;
    const fixed = B.fixedChargePerMonth;
    const meterRent = B.meterRentPerMonth;
    const duty = energy * B.electricityDutyPct;
    const gst = (energy + fixed + duty) * B.gstPct;
    return { energy: round(energy), fixed, meterRent, duty: round(duty), gst: round(gst), total: round(energy + fixed + meterRent + duty + gst) };
};

/** Last N monthly bills (current month = projected). */
const billing = async (months = 6) => {
    const now = new Date();
    const from = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);
    const rows = await SiteHourly.aggregate([
        { $match: { ts: { $gte: from } } },
        {
            $group: {
                _id: { y: { $year: { date: '$ts', timezone: TZ } }, m: { $month: { date: '$ts', timezone: TZ } } },
                kwh: { $sum: '$kwh' }, cost: { $sum: '$cost' }, peakKwh: { $sum: '$peakKwh' },
                peakCost: { $sum: '$peakCost' }, normalCost: { $sum: '$normalCost' }, offPeakCost: { $sum: '$offPeakCost' },
            },
        },
    ]);
    const bills = [];
    for (let i = months - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const row = rows.find((x) => x._id.y === d.getFullYear() && x._id.m === d.getMonth() + 1) || { kwh: 0, cost: 0, peakKwh: 0, peakCost: 0, normalCost: 0, offPeakCost: 0 };
        const isCurrent = i === 0;
        const bill = billFromEnergyCost(row.cost);
        const due = new Date(d.getFullYear(), d.getMonth() + 1, T.BILLING.dueDayOfNextMonth);
        // cost if the peak kWh had been consumed off-peak instead
        const optimizedEnergy = row.cost - row.peakKwh * (T.BANDS.PEAK.rate - T.BANDS.OFF_PEAK.rate);
        bills.push({
            month: MONTHS[d.getMonth()], year: d.getFullYear(), label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
            billNumber: `ES-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}-0001`,
            units: round(row.kwh), ...bill,
            bands: { peak: round(row.peakCost), normal: round(row.normalCost), offPeak: round(row.offPeakCost) },
            optimizedTotal: round(billFromEnergyCost(Math.max(0, optimizedEnergy)).total),
            dueDate: due, status: isCurrent ? 'running' : due < now ? 'paid' : 'pending', isCurrent,
        });
    }
    const current = bills[bills.length - 1];
    const s = await summary('mtd');
    current.projected = { units: s.month.projectedKwh, ...billFromEnergyCost(s.month.projectedEnergyCost) };
    return { bills, tariff: T.WINDOWS, billing: T.BILLING };
};

/** Carbon stats for the current month + 6-month trend. */
const carbon = async () => {
    const now = new Date();
    const [devices, s, settings, trendRows] = await Promise.all([
        deviceBreakdown('mtd'), summary('mtd'), AppSettings.get(),
        timeseries({ range: '183d', interval: 'month' }),
    ]);
    const colors = ['hsl(210, 100%, 56%)', 'hsl(142, 71%, 45%)', 'hsl(25, 95%, 53%)', 'hsl(45, 93%, 58%)', 'hsl(271, 76%, 53%)', 'hsl(340, 82%, 52%)', 'hsl(180, 60%, 45%)', 'hsl(0, 0%, 55%)'];
    const totalEnergy = s.totalKwh;
    const totalEmissions = totalEnergy * T.EMISSION_FACTOR;
    const projectedEmissions = s.month.projectedKwh * T.EMISSION_FACTOR;
    const trend = trendRows.points.slice(-6).map((p) => {
        const d = new Date(p.ts);
        const isCurrent = d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
        return { month: MONTHS[d.getMonth()], year: d.getFullYear(), emissions: round(p.co2, 1), target: settings.carbonTargetKg, offPeakShare: p.kwh ? round((p.offPeak / p.kwh) * 100, 1) : 0, partial: isCurrent };
    });
    const prevMonths = trend.filter((t) => !t.partial);
    const baseline = prevMonths.length ? prevMonths.reduce((a, b) => a + b.emissions, 0) / prevMonths.length : projectedEmissions;
    const targetKg = settings.carbonTargetKg || round(baseline * 0.9, 0);
    trend.forEach((t) => { t.target = targetKg; });
    const co2Saved = Math.max(0, baseline - projectedEmissions) + s.month.co2AvoidedKg;
    return {
        totalEnergy: round(totalEnergy), totalEmissions: round(totalEmissions),
        projectedEmissions: round(projectedEmissions), baselineEmissions: round(baseline),
        co2Saved: round(co2Saved), co2AvoidedByAutomation: s.month.co2AvoidedKg,
        treesEquivalent: round(co2Saved / (T.KG_CO2_PER_TREE_YEAR / 12), 1),
        carKmEquivalent: round(totalEmissions / T.KG_CO2_PER_KM_CAR, 0),
        emissionFactor: T.EMISSION_FACTOR, targetKg,
        offPeakSharePct: s.offPeakSharePct, peakSharePct: s.peakSharePct, efficiencyScore: s.efficiencyScore,
        byDevice: (() => {
            const used = devices.filter((d) => d.kwh > 0);
            const top = used.slice(0, 7).map((d, i) => ({ name: d.name, totalEnergy: d.kwh, totalEmissions: d.co2Kg, value: d.co2Kg, color: colors[i] }));
            const rest = used.slice(7);
            if (rest.length) {
                const kwh = rest.reduce((s, d) => s + d.kwh, 0);
                top.push({ name: `Other ${rest.length} devices`, totalEnergy: round(kwh), totalEmissions: round(kwh * T.EMISSION_FACTOR), value: round(kwh * T.EMISSION_FACTOR), color: colors[7] });
            }
            return top;
        })(),
        byBlock: await blockBreakdown('mtd'),
        trend,
    };
};

module.exports = {
    resolveRange, totals, livePower, billFromEnergyCost, round, clearCache,
    summary: cached(summary, 15000), timeseries: cached(timeseries, 60000), hourlyProfile: cached(hourlyProfile, 300000),
    deviceBreakdown: cached(deviceBreakdown, 30000), billing: cached(billing, 60000), carbon: cached(carbon, 60000),
    blockBreakdown: cached(blockBreakdown, 30000),
};
