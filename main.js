'use strict';

// Main process. Mirrors the vendor's electron-quickstart wiring:
//   - the SDK runs in the renderer (@smartspectra/node-sdk/renderer),
//   - the package's own preload bridge carries the IPC to this process,
//   - this process binds that bridge and auto-allows the camera for the local
//     page only.

const path = require('path');
const { app, BrowserWindow, ipcMain, session } = require('electron');

const { bindSmartSpectraIpc } = require('@smartspectra/node-sdk/main');
const {
    SmartSpectraSDK,
    CameraSelection,
    breathingMetrics,
    cardioMetrics,
} = require('@smartspectra/node-sdk');

const argv = process.argv.slice(1);
const DEMO = argv.includes('--demo');
const QUICK = argv.includes('--quick');
const CAPTURE = argv.includes('--capture');
const CAPTURE_DIR = CAPTURE ? path.join(__dirname, '.selftest') : (process.env.STEADY_CAPTURE || null);

function createWindow() {
    const win = new BrowserWindow({
        width: 1180,
        height: 780,
        backgroundColor: '#0b0f14',
        title: 'Steady',
        webPreferences: {
            // The package preload is chained inside our own preload, which
            // needs node resolution, so the sandbox is off and context
            // isolation stays on.
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            sandbox: false,
            nodeIntegration: false,
        },
    });

    bindSmartSpectraIpc(win);

    // A local app: block popups and navigation away from the bundled page, so
    // nothing else can inherit this window's camera grant.
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());

    const query = {};
    if (DEMO) query.demo = '1';
    if (QUICK) query.pace = 'quick';
    win.loadFile(path.join(__dirname, 'index.html'), { query });

    if (CAPTURE_DIR) captureRun(win);
    return win;
}

// Headless verification hook: drives a demo session and writes screenshots.
// Used by `npm run selftest`; harmless in normal runs.
function captureRun(win) {
    const fs = require('node:fs');
    const dir = CAPTURE_DIR;
    fs.mkdirSync(dir, { recursive: true });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const shot = async (name) => {
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(dir, name), image.toPNG());
        console.log(`[capture] ${name}`);
    };

    win.webContents.once('did-finish-load', async () => {
        try {
            if (argv.includes('--live')) {
                // A live-path smoke test uses whatever key is already stored.
                await win.webContents.reload();
                await wait(1500);
            }
            await wait(1200);
            await shot('01-idle.png');
            await win.webContents.executeJavaScript('document.getElementById("btn-start").click()');
            await wait(7000);
            await shot('02-running.png');
            await wait(12000);
            await shot('03-mid.png');
            await wait(16000);
            await shot('04-late.png');
            await wait(14000);
            await shot('05-summary.png');
            const state = await win.webContents.executeJavaScript('JSON.stringify(window.__steady ? window.__steady.summary : null)');
            console.log(`[capture] summary ${state}`);
            const ui = await win.webContents.executeJavaScript(`JSON.stringify({
                hint: document.getElementById('validation').textContent,
                error: document.getElementById('error').hidden ? null : document.getElementById('error').textContent,
                status: document.getElementById('status-chip').textContent,
            })`);
            console.log(`[capture] ui ${ui}`);
        } catch (err) {
            console.error('[capture] failed', err);
        } finally {
            app.quit();
        }
    });
}

// The renderer SDK has no readiness call of its own, so the check runs here,
// in the main-process SDK, and the answer is handed back to the UI.
//
// Two rules learned the hard way: only one readiness check may be in flight at
// a time (the native layer answers "Device readiness is running" to a second
// one), and a "ready" answer is cached briefly so a re-press does not re-run it.
let probeSdk = null;
let probeKey = null;
let probeInFlight = null;
let probeReady = null;

async function runReadiness(apiKey) {
    if (probeInFlight) return probeInFlight;
    if (probeReady && probeReady.key === apiKey && Date.now() - probeReady.at < 60000) {
        return probeReady.result;
    }
    probeInFlight = (async () => {
        try {
            if (!probeSdk || probeKey !== apiKey) {
                if (probeSdk) { try { await probeSdk.destroy(); } catch { /* gone */ } }
                probeSdk = new SmartSpectraSDK({
                    apiKey,
                    requestedMetrics: [...breathingMetrics, ...cardioMetrics],
                    enableTelemetry: false,
                });
                probeKey = apiKey;
            }
            // Readiness judges the configured camera, so one has to be selected
            // first; without this the check answers "inconclusive".
            probeSdk.useCamera(CameraSelection.default);
            const result = await probeSdk.checkDeviceReadiness();
            return {
                verdict: (result && result.verdict) || 'unknown',
                reason: (result && result.reason) || '',
            };
        } catch (err) {
            return { verdict: 'blocked', reason: err && err.message ? err.message : String(err) };
        } finally {
            probeInFlight = null;
        }
    })();
    const result = await probeInFlight;
    // Release the probe's hold on the camera immediately: a probe left alive
    // keeps the device (and the native graph) and the real session then never
    // starts. Only the answer is cached, never the instance.
    if (probeSdk) {
        const dying = probeSdk;
        probeSdk = null;
        probeKey = null;
        try { await dying.destroy(); } catch { /* already gone */ }
    }
    if (result.verdict === 'ready') probeReady = { key: apiKey, at: Date.now(), result };
    return result;
}

ipcMain.handle('steady:check-camera', async (_event, apiKey) => {
    if (!apiKey) return { verdict: 'blocked', reason: 'no API key' };
    return runReadiness(apiKey);
});

app.whenReady().then(() => {
    // Allow the renderer's getUserMedia camera call for the bundled local page,
    // and nothing else. The OS camera prompt and LED still apply.
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = (details && details.requestingUrl) || (wc && wc.getURL()) || '';
        const mediaTypes = (details && details.mediaTypes) || [];
        const cameraOnly = mediaTypes.length === 1 && mediaTypes[0] === 'video';
        callback(permission === 'media' && cameraOnly && url.startsWith('file://'));
    });

    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
