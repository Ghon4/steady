'use strict';

// The live path: the official Presage renderer binding, wrapped so the UI sees
// the same reading shape the simulated source emits. Everything here mirrors
// the vendor's electron-quickstart wiring: the SDK runs in the renderer, opens
// the camera itself on start(), and hands back a MediaStream for the preview.

const {
    SmartSpectraSDK,
    breathingMetrics,
    cardioMetrics,
} = require('@smartspectra/node-sdk/renderer');

const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { extractReading } = require('../game/metrics.js');

function createSdkSource({ apiKey, onLog = () => {} } = {}) {
    if (!apiKey) throw new Error('no API key');

    const handlers = { reading: [], status: [], validation: [], error: [], stream: [] };
    let sdk = null;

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
            try {
                emit('reading', extractReading(decodeMetrics(buf), Date.now()));
            } catch (err) {
                onLog(`decode failed: ${err && err.message}`);
            }
        });
        sdk.on('validationStatus', (code, timestampUs, hint) => emit('validation', { code, hint }));
        sdk.on('processingStatus', (status) => emit('status', status));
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

        async stop() {
            if (!sdk) return;
            const dying = sdk;
            sdk = null;
            try { await dying.stop(); } catch { /* already stopped */ }
            try { dying.destroy(); } catch { /* already destroyed */ }
        },
    };
}

module.exports = { createSdkSource };
