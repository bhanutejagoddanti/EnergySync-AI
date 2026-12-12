const analytics = require('../services/analyticsService');
const T = require('../config/tariff');
const { pickRange } = require('../middleware/http');

const summary = async (req, res) => res.json(await analytics.summary(pickRange(req.query.range, '30d')));

const timeseries = async (req, res) => {
    const interval = ['hour', 'day', 'week', 'month'].includes(req.query.interval) ? req.query.interval : undefined;
    res.json(await analytics.timeseries({ range: pickRange(req.query.range, '7d'), interval, equipmentId: req.query.equipmentId }));
};

const hourlyProfile = async (req, res) => {
    const days = Math.min(180, Math.max(1, Number(req.query.days) || 30));
    res.json(await analytics.hourlyProfile(days));
};

const devices = async (req, res) => res.json(await analytics.deviceBreakdown(pickRange(req.query.range, '30d')));

const billing = async (req, res) => res.json(await analytics.billing(Math.min(12, Math.max(1, Number(req.query.months) || 6))));

const getCarbonStats = async (req, res) => res.json(await analytics.carbon());

const getMonthlyTrend = async (req, res) => res.json((await analytics.carbon()).trend);

const tariff = (req, res) => res.json({ windows: T.WINDOWS, current: T.bandForDate(), hourly: T.HOURLY_BANDS.map((b, h) => ({ hour: h, ...b })), billing: T.BILLING, emissionFactor: T.EMISSION_FACTOR });

/** CSV export of the time-series for the selected range. */
const exportCsv = async (req, res) => {
    const range = pickRange(req.query.range, '30d');
    const [series, devs] = await Promise.all([analytics.timeseries({ range, interval: req.query.interval }), analytics.deviceBreakdown(range)]);
    const lines = ['period,kwh,cost_inr,co2_kg,peak_kwh,normal_kwh,offpeak_kwh'];
    series.points.forEach((p) => lines.push([new Date(p.ts).toISOString(), p.kwh, p.cost, p.co2, p.peak, p.normal, p.offPeak].join(',')));
    lines.push('', 'device,zone,kwh,cost_inr,peak_share_pct,hours_on,change_pct');
    devs.forEach((d) => lines.push([`"${d.name}"`, `"${d.zone}"`, d.kwh, d.cost, d.peakSharePct, d.hours, d.changePct ?? ''].join(',')));
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="energisync-report-${range}.csv"`);
    res.send(lines.join('\n'));
};

module.exports = { summary, timeseries, hourlyProfile, devices, billing, getCarbonStats, getMonthlyTrend, tariff, exportCsv };
