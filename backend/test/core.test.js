const { test } = require('node:test');
const assert = require('node:assert/strict');
const T = require('../config/tariff');
const { loadFactor, currentWatts } = require('../services/powerModel');
const { billFromEnergyCost } = require('../services/analyticsService');

test('ToD tariff bands cover every hour correctly', () => {
    assert.equal(T.bandForHour(23).key, 'OFF_PEAK');
    assert.equal(T.bandForHour(3).key, 'OFF_PEAK');
    assert.equal(T.bandForHour(7).key, 'NORMAL');
    assert.equal(T.bandForHour(10).key, 'PEAK');
    assert.equal(T.bandForHour(14).key, 'NORMAL');
    assert.equal(T.bandForHour(19).key, 'PEAK');
    assert.equal(T.HOURLY_BANDS.length, 24);
    assert.ok(T.HOURLY_BANDS.every((b) => b.rate > 0));
});

test('AC load factor falls as the setpoint rises', () => {
    const ac = { type: 'Cooling', unit: '°C', maxScale: 30, power: 1000, status: true };
    assert.ok(loadFactor({ ...ac, value: 24 }) < loadFactor({ ...ac, value: 20 }));
    assert.equal(currentWatts({ ...ac, value: 20 }), 1000);
    assert.equal(currentWatts({ ...ac, value: 20, status: false }), 0);
});

test('dimmable and level devices scale with their setting', () => {
    assert.equal(loadFactor({ unit: '%', value: 50 }), 0.5);
    assert.equal(loadFactor({ unit: 'Level', value: 5, maxScale: 5 }), 1);
    assert.equal(loadFactor({ unit: '', value: 0 }), 1);
});

test('bill includes fixed charges, duty and GST', () => {
    const b = billFromEnergyCost(1000);
    assert.equal(b.energy, 1000);
    assert.equal(b.duty, 50);
    assert.equal(b.gst, Math.round((1000 + T.BILLING.fixedChargePerMonth + 50) * 0.18 * 100) / 100);
    assert.equal(b.total, Math.round((1000 + T.BILLING.fixedChargePerMonth + T.BILLING.meterRentPerMonth + 50 + b.gst) * 100) / 100);
});
