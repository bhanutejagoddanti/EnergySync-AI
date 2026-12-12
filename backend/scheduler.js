const Equipment = require('./models/Equipment');
const { setDeviceState } = require('./services/deviceService');

let timer = null;
let lastMinute = null;

const hhmm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * Executes device schedules. schedule.time switches a device ON,
 * schedule.offTime switches it OFF; non-repeating schedules disable themselves.
 */
const runDue = async (now = new Date()) => {
    const current = hhmm(now);
    if (current === lastMinute) return;
    lastMinute = current;

    const due = await Equipment.find({
        'schedule.enabled': true,
        $or: [{ 'schedule.time': current }, { 'schedule.offTime': current }],
    });

    for (const eq of due) {
        const s = eq.schedule?.toObject ? eq.schedule.toObject() : { ...eq.schedule };
        const turnOn = s.time === current;
        const finished = !s.repeat && (turnOn ? !s.offTime : true);
        try {
            await setDeviceState(eq, { status: turnOn, ...(finished ? { schedule: { ...s, enabled: false } } : {}) }, {
                source: 'scheduler', detail: `Scheduled ${turnOn ? 'start' : 'stop'} at ${current}`,
            });
            console.log(`⏰ Scheduler: ${eq.name} -> ${turnOn ? 'ON' : 'OFF'}`);
        } catch (e) {
            console.error(`Scheduler failed for ${eq.name}:`, e.message);
        }
    }
};

const startScheduler = () => {
    if (timer) return;
    console.log('⏰ Equipment scheduler started (checks every 20 s)');
    timer = setInterval(() => runDue().catch((e) => console.error('Scheduler error:', e.message)), 20_000);
};
const stopScheduler = () => { clearInterval(timer); timer = null; };

module.exports = { startScheduler, stopScheduler, runDue };
