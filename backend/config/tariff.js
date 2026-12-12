/**
 * Single source of truth for Time-of-Day (ToD) tariff, billing and carbon constants.
 * Rates are ₹/kWh. Hours are local time, [start, end).
 */
const BANDS = {
    OFF_PEAK: { key: 'OFF_PEAK', label: 'Off-Peak', rate: 4.0, color: 'hsl(142, 71%, 45%)' },
    NORMAL: { key: 'NORMAL', label: 'Normal', rate: 6.5, color: 'hsl(45, 93%, 58%)' },
    PEAK: { key: 'PEAK', label: 'Peak', rate: 8.5, color: 'hsl(0, 84%, 60%)' },
};

// Hour-of-day -> band
const HOURLY_BANDS = Array.from({ length: 24 }, (_, h) => {
    if (h >= 22 || h < 6) return BANDS.OFF_PEAK;
    if ((h >= 9 && h < 12) || (h >= 18 && h < 22)) return BANDS.PEAK;
    return BANDS.NORMAL;
});

const WINDOWS = [
    { start: '22:00', end: '06:00', ...BANDS.OFF_PEAK },
    { start: '06:00', end: '09:00', ...BANDS.NORMAL },
    { start: '09:00', end: '12:00', ...BANDS.PEAK },
    { start: '12:00', end: '18:00', ...BANDS.NORMAL },
    { start: '18:00', end: '22:00', ...BANDS.PEAK },
];

const bandForHour = (hour) => HOURLY_BANDS[((hour % 24) + 24) % 24];
const bandForDate = (date = new Date()) => bandForHour(new Date(date).getHours());
const rateForDate = (date = new Date()) => bandForDate(date).rate;

/** Next time (HH:MM) at which the off-peak band starts, used for load shifting. */
const OFF_PEAK_START = '22:00';

const BILLING = {
    fixedChargePerMonth: 120,     // ₹ fixed / connection charge
    meterRentPerMonth: 25,        // ₹
    electricityDutyPct: 0.05,     // 5% of energy charges
    gstPct: 0.18,                 // 18% on (energy + fixed + duty)
    dueDayOfNextMonth: 15,
};

// India grid average emission factor (CEA CO2 baseline, ~0.71 kg CO2 / kWh)
const EMISSION_FACTOR = 0.71;
const KG_CO2_PER_TREE_YEAR = 21;   // a mature tree absorbs ~21 kg CO2 / year
const KG_CO2_PER_KM_CAR = 0.17;    // average petrol car

module.exports = {
    BANDS,
    HOURLY_BANDS,
    WINDOWS,
    OFF_PEAK_START,
    BILLING,
    EMISSION_FACTOR,
    KG_CO2_PER_TREE_YEAR,
    KG_CO2_PER_KM_CAR,
    bandForHour,
    bandForDate,
    rateForDate,
};
