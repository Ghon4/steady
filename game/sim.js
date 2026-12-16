'use strict';

// A scripted stand-in for the SDK, used by demo mode and by the headless UI
// harness. It emits the same reading shape the live path emits, so the game,
// the meter and the summary are exercised by identical code.
//
// It is a simulation and the UI labels it as one everywhere it runs. Nothing
// here is ever presented as a measurement.

function mulberry32(seed) {
    let a = seed >>> 0;
    return function random() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Breathing curve in breaths per minute across a 120 second session: a nervous
// start, a settle, a spike on each distraction, a slow finish.
const BREATHING_CURVE = [
    [0, 17], [12000, 16], [20000, 12], [30000, 9], [44000, 8.5],
    [50000, 13], [56000, 10], [74000, 9], [80000, 14], [86000, 10],
    [104000, 8], [120000, 8],
];

function sampleCurve(curve, t) {
    if (t <= curve[0][0]) return curve[0][1];
    for (let i = 1; i < curve.length; i += 1) {
        const [t1, v1] = curve[i];
        if (t <= t1) {
            const [t0, v0] = curve[i - 1];
            const k = (t - t0) / (t1 - t0 || 1);
            return v0 + (v1 - v0) * k;
        }
    }
    return curve[curve.length - 1][1];
}

function createSimSource({ seed = 7, tickMs = 200, durationMs = 120000, distractionEveryMs = 25000 } = {}) {
    const random = mulberry32(seed);
    const handlers = { reading: [], status: [], validation: [], error: [], stream: [] };
    let timer = null;
    let startedAt = null;

    function emit(kind, payload) {
        handlers[kind].forEach((fn) => fn(payload));
    }

    function readingAt(elapsedMs, nowMs) {
        // The curve is written for a two minute session; a shorter run plays the
        // same shape faster so a quick session still tells the whole story.
        const breathing = sampleCurve(BREATHING_CURVE, (elapsedMs / durationMs) * 120000);
        // Pulse sits at 68 and jumps ~12 bpm just after each distraction, which
        // is what the engine's penalty watches.
        const jumpMs = Math.min(10000, distractionEveryMs * 0.4);
        const phase = elapsedMs % distractionEveryMs;
        const jump = phase < jumpMs ? 12 : 0;
        return {
            at: nowMs,
            breathingRate: round1(breathing + (random() - 0.5) * 1.2),
            breathingConfidence: 92,
            pulseRate: round1(68 + jump + (random() - 0.5) * 2),
            pulseConfidence: 88,
        };
    }

    return {
        name: 'sim',
        simulated: true,
        onReading(fn) { handlers.reading.push(fn); return this; },
        onStatus(fn) { handlers.status.push(fn); return this; },
        onValidation(fn) { handlers.validation.push(fn); return this; },
        onError(fn) { handlers.error.push(fn); return this; },
        onStream(fn) { handlers.stream.push(fn); return this; },

        async readiness() {
            return { verdict: 'simulated', reason: 'Simulated signal, no camera in use.' };
        },

        async start() {
            startedAt = Date.now();
            emit('status', 'kRunning');
            emit('validation', { code: 0, hint: 'Simulated signal' });
            timer = setInterval(() => {
                const now = Date.now();
                emit('reading', readingAt(now - startedAt, now));
            }, tickMs);
            // First sample immediately so the meter does not sit idle for a tick.
            const now = Date.now();
            emit('reading', readingAt(0, now));
        },

        async stop() {
            if (timer) clearInterval(timer);
            timer = null;
            emit('status', 'kIdle');
        },
    };
}

function round1(v) {
    return Math.round(v * 10) / 10;
}

module.exports = { createSimSource, sampleCurve, BREATHING_CURVE, mulberry32 };
