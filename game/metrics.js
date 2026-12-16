'use strict';

// Reading helpers shared by the live SDK path and the simulated path.
//
// A "reading" is the only shape the game understands:
//   { at, breathingRate, breathingConfidence, pulseRate, pulseConfidence }
// The SDK path builds one from a decoded Metrics protobuf, the simulated path
// builds one from the scripted curve. Everything downstream is identical.

function num(value) {
    if (value === null || value === undefined) return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
}

function lastSample(arr) {
    if (!Array.isArray(arr) || arr.length === 0) return null;
    return arr[arr.length - 1];
}

// The `metrics` event delivers a windowed slice since the previous emit, so the
// freshest estimate is the last element, not the first.
function extractReading(metrics, at) {
    const breathing = lastSample(metrics && metrics.breathing && metrics.breathing.rate);
    const pulse = lastSample(metrics && metrics.cardio && metrics.cardio.pulseRate);
    return {
        at,
        breathingRate: num(breathing && breathing.value),
        breathingConfidence: num(breathing && breathing.confidence),
        pulseRate: num(pulse && pulse.value),
        pulseConfidence: num(pulse && pulse.confidence),
    };
}

function isUsable(reading, minConfidence = 60) {
    if (!reading || reading.breathingRate === null || reading.breathingRate === undefined) return false;
    const c = reading.breathingConfidence;
    return c === null || c === undefined || c >= minConfidence;
}

// Median over a moving time window. Median rather than mean because a single
// bad frame estimate should not move the number the player is staring at.
class RollingMedian {
    constructor({ windowMs = 8000 } = {}) {
        this.windowMs = windowMs;
        this.items = [];
    }

    push(value, at) {
        const v = num(value);
        if (v === null || !Number.isFinite(at)) return;
        this.items.push({ value: v, at });
        this.prune(at);
    }

    prune(at) {
        const cutoff = at - this.windowMs;
        while (this.items.length > 0 && this.items[0].at < cutoff) this.items.shift();
    }

    get count() {
        return this.items.length;
    }

    get value() {
        if (this.items.length === 0) return null;
        const sorted = this.items.map((i) => i.value).sort((a, b) => a - b);
        const mid = sorted.length >> 1;
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }
}

module.exports = { num, lastSample, extractReading, isUsable, RollingMedian };
