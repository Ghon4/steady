'use strict';

// The live path: the official Presage renderer binding, wrapped so the UI sees
// the same reading shape the simulated source emits. Everything here mirrors
// the vendor's electron-quickstart wiring: the SDK runs in the renderer, opens
// the camera itself on start(), and hands back a MediaStream for the preview.

const {
    SmartSpectraSDK,
    ProcessingStatus,
    breathingMetrics,
    cardioMetrics,
} = require('@smartspectra/node-sdk/renderer');

const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { extractReading } = require('../game/metrics.js');

function createSdkSource({ apiKey, onLog = () => {} } = {}) {
    if (!apiKey) throw new Error('no API key');

    const handlers = { reading: [], status: [], validation: [], error: [], stream: [] };
    let sdk = null;

    // Live diagnostics, so the screen can show what the SDK is actually doing
    // instead of leaving us to guess from a silent panel.
    const STATUS_NAMES = Object.fromEntries(
        Object.entries(ProcessingStatus).map(([k, v]) => [v, k.replace(/^k/, '')]),
    );
    const diag = {
        status: 'uninitialized',
        frames: 0,
        metrics: 0,
        frameTimes: [],
        metricTimes: [],
    };

    function rate(list, nowMs, windowMs = 2000) {
        const cutoff = nowMs - windowMs;
        while (list.length > 0 && list[0] < cutoff) list.shift();
        return Math.round((list.length / windowMs) * 1000 * 10) / 10;
    }

    function emit(kind, payload) {
        handlers[kind].forEach((fn) => {
            try { fn(payload); } catch (err) { onLog(`handler failed: ${err && err.message}`); }
        });
    }

    function ensure() {
        if (sdk) return sdk;
        sdk = new SmartSpectraSDK({
            apiKey,
            // Breathing drives the game; cardio gives the pulse the distractions
            // are measured against.
            requestedMetrics: [...breathingMetrics, ...cardioMetrics],
            enableAccumulatedOutput: false,
            // The SDK can send an anonymous diagnostic summary per session. This
            // app turns it off, and the consent section in the post says so.
            enableTelemetry: false,
        });

        sdk.on('metrics', (buf) => {
            diag.metrics += 1;
            diag.metricTimes.push(performance.now());
            try {
                emit('reading', extractReading(decodeMetrics(buf), Date.now()));
            } catch (err) {
                onLog(`decode failed: ${err && err.message}`);
            }
        });
        sdk.on('validationStatus', (code, timestampUs, hint) => emit('validation', { code, hint }));
        sdk.on('processingStatus', (status) => {
            diag.status = STATUS_NAMES[status] || `Status(${status})`;
            emit('status', status);
        });
        // Fired by the frame pump for every frame it hands to the SDK. Counting
        // these is the only honest way to know the real frame rate.
        sdk.on('frameSentThrough', (sent) => {
            if (!sent) return;
            diag.frames += 1;
            diag.frameTimes.push(performance.now());
        });
        sdk.on('error', (code, message, retryable) => emit('error', { code, message, retryable }));
        sdk.on('streamAvailable', (stream) => emit('stream', stream));
        return sdk;
    }

    return {
        name: 'sdk',
        simulated: false,
        onReading(fn) { handlers.reading.push(fn); return this; },
        onStatus(fn) { handlers.status.push(fn); return this; },
        onValidation(fn) { handlers.validation.push(fn); return this; },
        onError(fn) { handlers.error.push(fn); return this; },
        onStream(fn) { handlers.stream.push(fn); return this; },

        // Readiness lives in the main-process SDK, so it is asked for over the
        // preload bridge: camera present, frame rate sustainable for these
        // metrics. Returns { verdict, reason }.
        async readiness() {
            const host = typeof window !== 'undefined' ? window.steadyHost : null;
            if (!host || typeof host.checkCamera !== 'function') {
                return { verdict: 'unknown', reason: 'no host check available' };
            }
            try {
                const result = await host.checkCamera(apiKey);
                return result || { verdict: 'unknown', reason: 'no verdict returned' };
            } catch (err) {
                return { verdict: 'blocked', reason: err && err.message ? err.message : String(err) };
            }
        },

        async start() {
            await ensure().start();
        },

        diagnostics() {
            const now = performance.now();
            return {
                status: diag.status,
                fps: rate(diag.frameTimes, now),
                metricsPerSec: rate(diag.metricTimes, now),
                frames: diag.frames,
                metrics: diag.metrics,
            };
        },

        async stop() {
            diag.status = 'idle';
            if (!sdk) return;
            const dying = sdk;
            sdk = null;
            try { await dying.stop(); } catch { /* already stopped */ }
            try { dying.destroy(); } catch { /* already destroyed */ }
        },
    };
}

module.exports = { createSdkSource };
