'use strict';

const { RollingMedian, isUsable } = require('./metrics.js');

// The whole game is this file plus the renderer. It is deliberately pure: no
// DOM, no timers, no SDK. Feed it a clock and readings, read the state back.
//
// The rule the game is built on: the steady meter only fills while the player's
// breathing rate sits inside the band. A distraction opens every 25 seconds,
// and if the pulse climbs more than the threshold while one is open, the meter
// takes a hit. Two minutes, one meter, no luck.
//
// Tuning: a full meter needs about 87 seconds of good breathing inside a 120
// second session, so winning means actually holding the band, and one rattled
// distraction costs roughly ten seconds of work.

const DEFAULT_CONFIG = {
    sessionMs: 120000,
    bandMin: 6,
    bandMax: 12,
    fillPerSec: 1.15,
    drainPerSec: 0.9,
    idleDrainPerSec: 0.5,
    distractionEveryMs: 25000,
    distractionWindowMs: 15000,
    pulseDelta: 8,
    distractionPenalty: 12,
    meterMax: 100,
    minBreathingConfidence: 60,
    breathingSmoothMs: 8000,
    pulseSmoothMs: 4000,
};

const DISTRACTIONS = [
    'Your phone buzzes on the desk.',
    'Someone knocks, twice, hard.',
    'A calendar reminder fires: standup in five.',
    'The laptop fan spins up and stays there.',
];

class Engine {
    constructor(config = {}) {
        this.config = { ...DEFAULT_CONFIG, ...config };
        this.reset();
    }

    reset() {
        const c = this.config;
        this.status = 'idle'; // idle | running | won | ended
        this.elapsedMs = 0;
        this.meter = 0;
        this.inBandMs = 0;
        this.readingMs = 0;
        this.distractions = [];
        this.openDistraction = null;
        this.nextDistractionAt = c.distractionEveryMs;
        this.maxPulseDelta = 0;
        this.lastNow = null;
        this.breathing = new RollingMedian({ windowMs: c.breathingSmoothMs });
        this.pulse = new RollingMedian({ windowMs: c.pulseSmoothMs });
        this.events = [];
    }

    start(nowMs) {
        if (this.status !== 'idle') return;
        this.status = 'running';
        this.lastNow = nowMs;
        this.emit('started', {});
    }

    emit(type, payload) {
        this.events.push({ type, at: this.elapsedMs, ...payload });
    }

    // dt comes from the caller's clock, and a long stall counts as one second
    // so a frozen window cannot teleport the meter.
    update(nowMs, reading) {
        if (this.status !== 'running') return this.state();
        const dtMs = this.lastNow === null ? 0 : Math.max(0, nowMs - this.lastNow);
        this.lastNow = nowMs;
        if (dtMs === 0) return this.state();

        const c = this.config;
        const dt = Math.min(dtMs, 1000) / 1000;
        this.elapsedMs += dtMs;

        // Prune on every clock tick, not only when another SDK sample arrives.
        // Otherwise a stopped camera callback leaves the last median alive
        // indefinitely and the game keeps scoring from an old reading.
        this.breathing.prune(this.elapsedMs);
        this.pulse.prune(this.elapsedMs);

        if (reading) {
            this.breathing.push(reading.breathingRate, this.elapsedMs);
            this.pulse.push(reading.pulseRate, this.elapsedMs);
        }

        const breathingRate = this.breathing.value;
        const usable = isUsable(
            { breathingRate, breathingConfidence: reading ? reading.breathingConfidence : null },
            c.minBreathingConfidence,
        );

        if (usable) {
            this.readingMs += dtMs;
            const inBand = breathingRate >= c.bandMin && breathingRate <= c.bandMax;
            if (inBand) this.inBandMs += dtMs;
            this.meter += (inBand ? c.fillPerSec : -c.drainPerSec) * dt;
        } else {
            this.meter -= c.idleDrainPerSec * dt;
        }
        this.meter = clamp(this.meter, 0, c.meterMax);

        this.updateDistraction();

        if (this.meter >= c.meterMax) {
            this.status = 'won';
            this.emit('won', { elapsedMs: this.elapsedMs });
        } else if (this.elapsedMs >= c.sessionMs) {
            this.status = 'ended';
            this.emit('ended', { elapsedMs: this.elapsedMs });
        }

        return this.state();
    }

    updateDistraction() {
        const c = this.config;
        const pulse = this.pulse.value;

        if (!this.openDistraction && this.elapsedMs >= this.nextDistractionAt && this.nextDistractionAt < c.sessionMs) {
            this.openDistraction = {
                at: this.elapsedMs,
                message: DISTRACTIONS[this.distractions.length % DISTRACTIONS.length],
                baselinePulse: pulse,
                rattled: false,
                delta: 0,
            };
            this.distractions.push(this.openDistraction);
            this.nextDistractionAt += c.distractionEveryMs;
            this.emit('distraction', { message: this.openDistraction.message });
        }

        const open = this.openDistraction;
        if (!open) return;

        if (pulse !== null && open.baselinePulse !== null) {
            open.delta = pulse - open.baselinePulse;
            if (open.delta > this.maxPulseDelta) this.maxPulseDelta = open.delta;
            if (!open.rattled && open.delta >= c.pulseDelta) {
                open.rattled = true;
                this.meter = clamp(this.meter - c.distractionPenalty, 0, c.meterMax);
                this.emit('rattled', { delta: open.delta });
            }
        }

        if (this.elapsedMs - open.at >= c.distractionWindowMs) {
            open.resolved = true;
            this.emit(open.rattled ? 'distraction-lost' : 'distraction-survived', {});
            this.openDistraction = null;
        }
    }

    state() {
        const c = this.config;
        const rate = this.breathing.value;
        return {
            status: this.status,
            elapsedMs: this.elapsedMs,
            remainingMs: Math.max(0, c.sessionMs - this.elapsedMs),
            meter: this.meter,
            meterMax: c.meterMax,
            breathingRate: rate,
            pulseRate: this.pulse.value,
            band: { min: c.bandMin, max: c.bandMax },
            inBand: rate !== null && rate >= c.bandMin && rate <= c.bandMax,
            hasReading: this.breathing.count > 0,
            distraction: this.openDistraction
                ? { message: this.openDistraction.message, rattled: this.openDistraction.rattled }
                : null,
            distractionsSeen: this.distractions.length,
            nextDistractionInMs: this.status === 'running'
                ? Math.max(0, this.nextDistractionAt - this.elapsedMs)
                : null,
        };
    }

    summary() {
        const measuredMs = this.readingMs || 1;
        const rattled = this.distractions.filter((d) => d.rattled).length;
        return {
            outcome: this.status,
            elapsedMs: this.elapsedMs,
            bandPct: Math.round((this.inBandMs / measuredMs) * 100),
            distractions: this.distractions.length,
            survived: this.distractions.length - rattled,
            rattled,
            maxPulseDelta: Math.round(this.maxPulseDelta),
            credits: Math.round((this.elapsedMs / 1000 / 30) * 10) / 10,
        };
    }
}

function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
}

module.exports = { Engine, DEFAULT_CONFIG, DISTRACTIONS, clamp };
