'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { extractReading, isUsable, RollingMedian } = require('../game/metrics.js');
const { createSimSource, sampleCurve, BREATHING_CURVE } = require('../game/sim.js');

test('extractReading takes the freshest sample from the windowed slice', () => {
    const decoded = {
        breathing: { rate: [{ value: 14, confidence: 80 }, { value: 9, confidence: 91 }] },
        cardio: { pulseRate: [{ value: 71, confidence: 70 }, { value: 74, confidence: 88 }] },
    };
    const r = extractReading(decoded, 1000);
    assert.equal(r.breathingRate, 9);
    assert.equal(r.breathingConfidence, 91);
    assert.equal(r.pulseRate, 74);
    assert.equal(r.pulseConfidence, 88);
    assert.equal(r.at, 1000);
});

test('extractReading tolerates missing bundles', () => {
    assert.deepEqual(extractReading({}, 5), {
        at: 5, breathingRate: null, breathingConfidence: null, pulseRate: null, pulseConfidence: null,
    });
    assert.deepEqual(extractReading(undefined, 5).breathingRate, null);
    const partial = extractReading({ cardio: { pulseRate: [{ value: 66 }] } }, 7);
    assert.equal(partial.pulseRate, 66);
    assert.equal(partial.pulseConfidence, null);
    assert.equal(partial.breathingRate, null);
});

test('isUsable needs a rate and treats missing confidence as acceptable', () => {
    assert.equal(isUsable({ breathingRate: 9, breathingConfidence: 90 }), true);
    assert.equal(isUsable({ breathingRate: 9, breathingConfidence: null }), true);
    assert.equal(isUsable({ breathingRate: 9, breathingConfidence: 20 }), false);
    assert.equal(isUsable({ breathingRate: null, breathingConfidence: 90 }), false);
    assert.equal(isUsable(null), false);
});

test('RollingMedian returns the median and drops samples outside the window', () => {
    const m = new RollingMedian({ windowMs: 4000 });
    [10, 12, 11].forEach((v, i) => m.push(v, i * 1000));
    assert.equal(m.value, 11);
    m.push(30, 5000); // 10@0 has aged out of the 4 s window, 12@1000 has not
    assert.equal(m.count, 3);
    assert.equal(m.value, 12);
    m.push(NaN, 5001);
    m.push(undefined, 5002);
    assert.equal(m.count, 3, 'non-numeric samples are ignored');
});

test('RollingMedian with no samples reads as null', () => {
    const m = new RollingMedian();
    assert.equal(m.value, null);
    assert.equal(m.count, 0);
});

test('the simulated breathing curve stays inside a plausible range', () => {
    for (let t = 0; t <= 120000; t += 500) {
        const v = sampleCurve(BREATHING_CURVE, t);
        assert.ok(v >= 6 && v <= 20, `breathing ${v} at ${t} ms is out of range`);
    }
});

test('the simulated source emits readings the engine can use, and stops cleanly', async () => {
    const source = createSimSource({ tickMs: 20 });
    const readings = [];
    source.onReading((r) => readings.push(r));
    await source.start();
    await new Promise((resolve) => setTimeout(resolve, 120));
    await source.stop();
    assert.ok(readings.length >= 2, `expected several readings, got ${readings.length}`);
    const r = readings[0];
    assert.equal(typeof r.breathingRate, 'number');
    assert.equal(typeof r.pulseRate, 'number');
    assert.ok(r.breathingRate > 5 && r.breathingRate < 25);
    assert.ok(r.pulseRate > 50 && r.pulseRate < 100);
    const countAfterStop = readings.length;
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(readings.length, countAfterStop, 'no readings after stop()');
});

test('two simulated sources with the same seed agree', async () => {
    const a = createSimSource({ seed: 11, tickMs: 5 });
    const b = createSimSource({ seed: 11, tickMs: 5 });
    const seenA = [];
    const seenB = [];
    a.onReading((r) => seenA.push(r.breathingRate));
    b.onReading((r) => seenB.push(r.breathingRate));
    await a.start();
    await b.start();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await a.stop();
    await b.stop();
    assert.ok(seenA.length > 0);
    assert.deepEqual(seenA.slice(0, Math.min(seenA.length, seenB.length)), seenB.slice(0, Math.min(seenA.length, seenB.length)));
});
