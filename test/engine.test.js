'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { Engine } = require('../game/engine.js');

function reading(at, breathingRate, pulseRate = 68, confidence = 92) {
    return { at, breathingRate, breathingConfidence: confidence, pulseRate, pulseConfidence: 90 };
}

// Drive the engine at a fixed 1 Hz cadence for `seconds`, with breathing and
// pulse produced by the given functions of the second number.
function run(engine, seconds, rateAt, pulseAt = () => 68) {
    let now = 0;
    engine.start(now);
    engine.update(now, reading(now, rateAt(0), pulseAt(0)));
    for (let s = 1; s <= seconds; s += 1) {
        now += 1000;
        engine.update(now, reading(now, rateAt(s), pulseAt(s)));
    }
    return engine.state();
}

test('meter fills while breathing stays inside the band', () => {
    const engine = new Engine();
    const state = run(engine, 5, () => 9);
    assert.equal(state.status, 'running');
    assert.ok(state.meter > 5 && state.meter < 7, `meter was ${state.meter}`);
    assert.equal(state.inBand, true);
});

test('meter drains when breathing runs above the band', () => {
    const engine = new Engine();
    let now = 0;
    engine.start(now);
    engine.update(now, reading(now, 9));
    for (let s = 1; s <= 10; s += 1) { now += 1000; engine.update(now, reading(now, 9)); }
    const before = engine.meter;
    for (let s = 1; s <= 20; s += 1) { now += 1000; engine.update(now, reading(now, 20)); }
    assert.ok(engine.meter < before, `meter did not fall: ${before} -> ${engine.meter}`);
    assert.equal(engine.state().inBand, false);
});

test('no reading drains slowly instead of filling', () => {
    const engine = new Engine();
    let now = 0;
    engine.start(now);
    for (let s = 0; s <= 10; s += 1) {
        if (s > 0) now += 1000;
        engine.update(now, null);
    }
    assert.equal(engine.meter, 0, 'idle drain must never push the meter below zero');
    assert.equal(engine.state().hasReading, false);
});

test('a stopped signal expires from the rolling median and drains as idle', () => {
    const engine = new Engine();
    engine.start(0);
    engine.update(1000, reading(1000, 9));
    for (let s = 2; s <= 12; s += 1) {
        engine.update(s * 1000, null);
    }
    const state = engine.state();
    assert.equal(state.hasReading, false, 'old median must expire without new samples');
    assert.equal(engine.readingMs, 9000, 'only time with a fresh median counts as measured');
    assert.ok(engine.meter < 10.35, `meter kept filling on a stale sample: ${engine.meter}`);
});

test('a pulse jump during a distraction costs the meter once', () => {
    const engine = new Engine();
    const state = run(engine, 40, () => 9, (s) => (s >= 26 && s <= 30 ? 80 : 68));
    const rattled = engine.distractions.filter((d) => d.rattled);
    assert.equal(rattled.length, 1, 'exactly one distraction should have rattled');
    assert.equal(state.distractionsSeen, 1);
    const expected = 40 * 1.15 - 12;
    assert.ok(Math.abs(state.meter - expected) <= 1.5, `meter ${state.meter} not near ${expected}`);
});

test('a flat pulse survives the distraction and keeps the meter', () => {
    const engine = new Engine();
    const state = run(engine, 30, () => 9, () => 68);
    assert.equal(engine.distractions[0].rattled, false);
    assert.ok(Math.abs(state.meter - 30 * 1.15) <= 1, `meter was ${state.meter}`);
});

test('reaching the top of the meter wins the session', () => {
    const engine = new Engine();
    const state = run(engine, 95, () => 8);
    assert.equal(state.status, 'won');
    assert.equal(state.meter, 100);
});

test('a player who rattles every distraction runs out of time', () => {
    const engine = new Engine();
    // Breathing is good throughout, but the pulse jumps after every distraction.
    const state = run(engine, 120, () => 9, (s) => (s % 25 >= 1 && s % 25 <= 5 ? 84 : 68));
    assert.equal(state.status, 'ended', 'four rattled distractions should cost the session');
    assert.equal(engine.distractions.length, 4);
    assert.equal(engine.distractions.filter((d) => d.rattled).length, 4);
    assert.ok(state.meter < 100, `meter was ${state.meter}`);
});

test('the session ends at two minutes and reports a summary', () => {
    const engine = new Engine();
    const state = run(engine, 120, () => 20); // never in band
    assert.equal(state.status, 'ended');
    const summary = engine.summary();
    assert.equal(summary.outcome, 'ended');
    assert.equal(summary.bandPct, 0);
    assert.equal(summary.credits, 4);
    assert.equal(summary.distractions, 4, 'one distraction every 25 s across 120 s');
    assert.equal(summary.rattled, 0);
});

test('summary counts time in band and credits from elapsed time', () => {
    const engine = new Engine({ sessionMs: 60000 });
    run(engine, 60, (s) => (s < 30 ? 9 : 20));
    const summary = engine.summary();
    assert.ok(summary.bandPct >= 40 && summary.bandPct <= 60, `bandPct ${summary.bandPct}`);
    assert.equal(summary.credits, 2);
});

test('a long stall between updates is capped at one second of drift', () => {
    const engine = new Engine();
    engine.start(0);
    engine.update(0, reading(0, 9));
    engine.update(60000, reading(60000, 9)); // app was frozen for a minute
    assert.ok(engine.meter <= 1.16, `meter ${engine.meter} should not jump by a minute of fill`);
    assert.ok(engine.meter >= 1.14, `meter ${engine.meter} should still take one second`);
});

test('events record what happened, in order', () => {
    const engine = new Engine();
    run(engine, 30, () => 9, (s) => (s >= 26 && s <= 30 ? 82 : 68));
    const types = engine.events.map((e) => e.type);
    assert.deepEqual(types.slice(0, 3), ['started', 'distraction', 'rattled']);
});
