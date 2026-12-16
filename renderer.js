'use strict';

// Renderer entry point, bundled by esbuild into dist/renderer.bundle.js.
//
// Two ways in: a real SmartSpectra key (stored only in this app's local
// storage) or demo mode, which runs the same game against a simulated signal.
// The mode is labelled in the header at all times.

const { mountSteady } = require('./renderer/ui.js');
const { createSimSource } = require('./game/sim.js');
const { createSdkSource } = require('./renderer/sdk-source.js');

const KEY_STORAGE = 'steady.apiKey';
const params = new URLSearchParams(window.location.search);

function readKey() {
    try { return window.localStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; }
}

function writeKey(value) {
    try { window.localStorage.setItem(KEY_STORAGE, value); } catch { /* storage disabled */ }
}

const el = (id) => document.getElementById(id);

let controller = null;

// A short run, for a quick look or a screenshot pass: same rules, less clock.
const QUICK_CONFIG = {
    sessionMs: 45000,
    distractionEveryMs: 10000,
    distractionWindowMs: 6000,
};

function boot({ apiKey, demo }) {
    const config = params.get('pace') === 'quick' ? QUICK_CONFIG : {};
    let source;
    if (demo) {
        source = createSimSource({
            durationMs: config.sessionMs || 120000,
            distractionEveryMs: config.distractionEveryMs || 25000,
        });
    } else {
        source = createSdkSource({ apiKey, onLog: (m) => console.info('[steady]', m) });
    }
    controller = mountSteady({ source, config });
    controller.setMode(demo ? 'Demo signal' : 'Live signal', demo);
    document.body.dataset.mode = demo ? 'demo' : 'live';
    window.__steady = controller;
    el('setup').hidden = true;
    return controller;
}

function showSetup() {
    el('setup').hidden = false;
    el('api-key').focus();
}

function wireSetup() {
    el('btn-save-key').addEventListener('click', () => {
        const key = el('api-key').value.trim();
        if (!key) {
            el('setup-error').hidden = false;
            el('setup-error').textContent = 'Paste the key first, or pick demo mode.';
            return;
        }
        writeKey(key);
        el('setup-error').hidden = true;
        boot({ apiKey: key, demo: false });
    });

    el('btn-demo').addEventListener('click', () => {
        boot({ demo: true });
    });
}

function main() {
    wireSetup();
    const forcedDemo = params.get('demo') === '1';
    const key = readKey();

    if (forcedDemo) {
        boot({ demo: true });
        return;
    }
    if (!key) {
        showSetup();
        return;
    }
    boot({ apiKey: key, demo: false });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main);
} else {
    main();
}
