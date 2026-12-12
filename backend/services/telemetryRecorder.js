const Equipment = require('../models/Equipment');
const EnergyReading = require('../models/EnergyReading');
const SiteHourly = require('../models/SiteHourly');
const { bandForDate } = require('../config/tariff');
const { currentWatts } = require('./powerModel');

const INTERVAL_MS = 60 * 1000;
let timer = null;
let lastTick = null;

const hourStart = (d) => { const h = new Date(d); h.setMinutes(0, 0, 0); return h; };

/**
 * Every minute, add the energy each running device used since the last tick
 * into its hourly EnergyReading bucket. This keeps the time-series (and every
 * chart built on it) growing in real time.
 */
const tick = async () => {
    const now = new Date();
    const elapsedMin = lastTick ? Math.min(5, (now - lastTick) / 60000) : 1;
    lastTick = now;

    const running = await Equipment.find({ status: true });
    if (!running.length) return;

    const ts = hourStart(now);
    const band = bandForDate(now);
    const ops = running.map((eq) => {
        const kwh = (currentWatts(eq) / 1000) * (elapsedMin / 60);
        return {
            updateOne: {
                filter: { equipmentId: eq.id, ts },
                update: {
                    $inc: { kwh, cost: kwh * band.rate, onMinutes: elapsedMin },
                    $set: { zone: eq.zone, rate: band.rate, band: band.key },
                    $setOnInsert: { source: 'live' },
                },
                upsert: true,
            },
        };
    });
    await EnergyReading.bulkWrite(ops, { ordered: false });

    // Keep the site-wide hourly roll-up in step
    const kwhTotal = running.reduce((sum, eq) => sum + (currentWatts(eq) / 1000) * (elapsedMin / 60), 0);
    const f = SiteHourly.bandField[band.key];
    await SiteHourly.updateOne({ ts }, { $inc: { kwh: kwhTotal, cost: kwhTotal * band.rate, [`${f}Kwh`]: kwhTotal, [`${f}Cost`]: kwhTotal * band.rate } }, { upsert: true });
};

const start = () => {
    if (timer) return;
    console.log('📈 Telemetry recorder started (1 min resolution)');
    timer = setInterval(() => tick().catch((e) => console.error('Recorder error:', e.message)), INTERVAL_MS);
};

const stop = () => { clearInterval(timer); timer = null; };

module.exports = { start, stop, tick };
