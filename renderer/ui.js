'use strict';

const { Engine } = require('../game/engine.js');

// UI controller. Owns the DOM, the render loop and the Engine; knows nothing
// about the SDK. It is handed a `source` (live SDK or simulated) that emits
// readings, and it paints whatever the engine says.
//
// `manual: true` turns off the internal requestAnimationFrame loop so a test
// harness can drive tick(nowMs) with its own clock. Same code either way.

const VALIDATION_TEXT = {
    0: 'Reading is good. Stay still.',
};

function mountSteady({ root = document, source, mode = 'live', manual = false, config = {} } = {}) {
    const $ = (id) => root.getElementById(id);
    const els = {
        preview: $('preview'),
        previewEmpty: $('preview-empty'),
        simWave: $('sim-wave'),
        clock: $('clock'),
        pulse: $('pulse'),
        breathing: $('breathing'),
        gaugeMarker: $('gauge-marker'),
        meterFill: $('meter-fill'),
        meterPct: $('meter-pct'),
        timerFill: $('timer-fill'),
        distraction: $('distraction'),
        dLabel: $('d-label'),
        dMessage: $('d-message'),
        statusChip: $('status-chip'),
        modeChip: $('mode-chip'),
        validation: $('validation'),
        diag: $('diag'),
        error: $('error'),
        btnStart: $('btn-start'),
        btnStop: $('btn-stop'),
        btnReset: $('btn-reset'),
        setup: $('setup'),
        apiKey: $('api-key'),
        btnSaveKey: $('btn-save-key'),
        btnDemo: $('btn-demo'),
        setupError: $('setup-error'),
        summary: $('summary'),
        summaryTitle: $('summary-title'),
        summaryLead: $('summary-lead'),
        sBand: $('s-band'),
        sSurvived: $('s-survived'),
        sPulse: $('s-pulse'),
        sCredits: $('s-credits'),
        btnAgain: $('btn-again'),
        btnCloseSummary: $('btn-close-summary'),
    };

    const engine = new Engine(config);
    const simulated = !!source.simulated;
    const wave = [];
    let lastReading = null;
    let frame = null;
    let started = false;
    let starting = false;
    const clock = () => performance.now();

    // -- painting ---------------------------------------------------------
    function paint(state) {
        const rate = state.breathingRate;
        els.breathing.textContent = rate === null ? '--' : rate.toFixed(1);
        els.pulse.textContent = state.pulseRate === null ? '--' : Math.round(state.pulseRate).toString();

        const pct = rate === null ? 0 : clamp(((rate - 4) / 12) * 100, 0, 100);
        els.gaugeMarker.style.left = `${pct}%`;

        const meterPct = Math.round((state.meter / state.meterMax) * 100);
        els.meterFill.style.width = `${meterPct}%`;
        els.meterPct.textContent = `${meterPct}%`;

        const remaining = clamp(state.remainingMs / engine.config.sessionMs, 0, 1);
        els.timerFill.style.width = `${remaining * 100}%`;
        const secs = Math.ceil(state.remainingMs / 1000);
        els.clock.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

        if (simulated) drawWave();

        if (state.distraction) {
            els.distraction.hidden = false;
            els.distraction.classList.remove('quiet');
            els.distraction.classList.toggle('rattled', state.distraction.rattled);
            els.dLabel.textContent = state.distraction.rattled ? 'Rattled' : 'Distraction';
            els.dMessage.textContent = state.distraction.message;
        } else {
            els.distraction.hidden = false;
            els.distraction.classList.add('quiet');
            els.distraction.classList.remove('rattled');
            els.dLabel.textContent = 'Quiet';
            els.dMessage.textContent = nextDistractionText(state);
        }

        const chip = els.statusChip;
        chip.className = 'chip';
        if (state.status === 'running') { chip.textContent = 'Measuring'; chip.classList.add('chip-running'); }
        else if (state.status === 'won') { chip.textContent = 'Steady'; chip.classList.add('chip-won'); }
        else if (state.status === 'ended') { chip.textContent = 'Time'; chip.classList.add('chip-ended'); }
        else { chip.textContent = 'Idle'; chip.classList.add('chip-idle'); }
    }

    function setValidation({ code, hint } = {}) {
        const text = hint || VALIDATION_TEXT[code] || (code === undefined ? 'Waiting for the first reading.' : `Code ${code}`);
        els.validation.textContent = text;
        els.validation.className = 'hint';
        if (code === 0) els.validation.classList.add('hint-ok');
        else if (hint) els.validation.classList.add('hint-warn');
    }

    function showError(message) {
        els.error.hidden = false;
        els.error.textContent = message;
    }

    function clearError() {
        els.error.hidden = true;
        els.error.textContent = '';
    }

    // The diagnostic line is deliberately plain: SDK status, real frame rate
    // into the SDK, and how many metric packets are coming back. If a session
    // ever looks stuck again, this says which of the three is the problem.
    function paintDiagnostics() {
        if (!els.diag) return;
        if (typeof source.diagnostics !== 'function') {
            els.diag.textContent = 'simulated signal';
            return;
        }
        const d = source.diagnostics();
        els.diag.textContent = `sdk ${d.status} - ${d.fps} fps - ${d.metricsPerSec} metrics/s`;
    }

    function setMode(label, simulated) {
        els.modeChip.textContent = label;
        els.modeChip.className = `chip ${simulated ? 'chip-sim' : 'chip-live'}`;
    }

    // A moving line of the last 12 seconds, so demo mode shows something alive
    // instead of an empty camera box. Labelled as simulated on the canvas.
    function drawWave() {
        const canvas = els.simWave;
        if (!canvas || canvas.hidden) return;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (!width || !height) return;
        const dpr = window.devicePixelRatio || 1;
        if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
        }
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const nowMs = clock();
        const spanMs = 12000;
        const yOf = (v) => height - ((v - 4) / 16) * height;
        const xOf = (t) => width - ((nowMs - t) / spanMs) * width;

        ctx.fillStyle = 'rgba(79, 209, 165, 0.10)';
        const bandTop = yOf(engine.config.bandMax);
        const bandBottom = yOf(engine.config.bandMin);
        ctx.fillRect(0, bandTop, width, bandBottom - bandTop);

        ctx.strokeStyle = '#4fd1a5';
        ctx.lineWidth = 2;
        ctx.beginPath();
        let started = false;
        for (const point of wave) {
            if (nowMs - point.t > spanMs) continue;
            const x = xOf(point.t);
            const y = yOf(point.v);
            if (!started) { ctx.moveTo(x, y); started = true; } else { ctx.lineTo(x, y); }
        }
        ctx.stroke();

        ctx.fillStyle = 'rgba(230, 237, 243, 0.45)';
        ctx.font = '11px "Segoe UI", sans-serif';
        ctx.fillText('SIMULATED SIGNAL - NOT A MEASUREMENT', 14, 20);
    }

    // -- loop -------------------------------------------------------------
    function tick(nowMs) {
        const fresh = lastReading && nowMs - lastReading.at <= 2500 ? lastReading : null;
        const state = engine.update(nowMs, fresh);
        paint(state);
        if (state.status === 'won' || state.status === 'ended') finish();
        return state;
    }

    let lastDiagPaint = 0;
    function loop() {
        frame = requestAnimationFrame(loop);
        const now = clock();
        tick(now);
        if (now - lastDiagPaint > 500) {
            lastDiagPaint = now;
            paintDiagnostics();
        }
    }

    function startLoop() {
        if (manual || frame !== null) return;
        frame = requestAnimationFrame(loop);
    }

    function stopLoop() {
        if (frame !== null) { cancelAnimationFrame(frame); frame = null; }
    }

    // -- lifecycle --------------------------------------------------------
    // A readiness verdict can be transient: if a check is already in flight the
    // native layer answers "Device readiness is running" instead of judging the
    // camera. That is a wait-and-ask-again, not a failure.
    function isTransient(ready) {
        return !!ready && ready.verdict === 'blocked' && /readiness is running/i.test(ready.reason || '');
    }

    async function start() {
        if (started || starting) return;
        starting = true;
        // Disable straight away: a second press during the readiness check used
        // to start a competing check and fail the first one.
        els.btnStart.disabled = true;
        clearError();
        engine.reset();
        lastReading = null;
        paint(engine.state());
        try {
            if (typeof source.readiness === 'function') {
                let ready = await source.readiness();
                if (isTransient(ready)) {
                    await new Promise((resolve) => setTimeout(resolve, 1500));
                    ready = await source.readiness();
                }
                const verdict = ready && ready.verdict ? ready.verdict : 'unknown';
                setValidation({ hint: `Device check: ${verdict}${ready && ready.reason ? ` - ${ready.reason}` : ''}` });
                if (verdict === 'blocked') {
                    showError(`Camera check failed: ${ready && ready.reason ? ready.reason : 'device not ready'}`);
                    return;
                }
            }
            await source.start();
        } catch (err) {
            showError(`Could not start: ${err && err.message ? err.message : err}`);
            return;
        } finally {
            starting = false;
            if (!started) els.btnStart.disabled = false;
        }
        started = true;
        // The engine has to be armed once the source is live, otherwise the
        // session never begins: the panel shows readings but the clock and the
        // meter never move.
        engine.start(clock());
        els.btnStart.disabled = true;
        els.btnStop.disabled = false;
        els.btnReset.disabled = false;
        startLoop();
    }

    async function stop() {
        stopLoop();
        started = false;
        try { await source.stop(); } catch { /* already down */ }
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        paint(engine.state());
    }

    // The session is over either way: let the SDK release the camera instead of
    // holding it open behind the summary screen.
    function releaseSource() {
        try { Promise.resolve(source.stop()).catch(() => {}); } catch { /* already down */ }
    }

    function reset() {
        stopLoop();
        releaseSource();
        started = false;
        engine.reset();
        lastReading = null;
        els.summary.hidden = true;
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        els.btnReset.disabled = true;
        setValidation({});
        paint(engine.state());
    }

    function finish() {
        stopLoop();
        releaseSource();
        started = false;
        els.btnStart.disabled = false;
        els.btnStop.disabled = true;
        const s = engine.summary();
        els.summaryTitle.textContent = s.outcome === 'won' ? 'Steady, all the way' : 'Out of time';
        els.summaryLead.textContent = s.outcome === 'won'
            ? 'The meter filled before the clock ran out.'
            : 'The clock ran out before the meter filled. That is the exercise: the next one is easier.';
        els.sBand.textContent = `${s.bandPct}%`;
        els.sSurvived.textContent = `${s.survived} of ${s.distractions}`;
        els.sPulse.textContent = `+${s.maxPulseDelta} bpm`;
        els.sCredits.textContent = `${s.credits.toFixed(1)} credits`;
        els.summary.hidden = false;
    }

    // -- wiring -----------------------------------------------------------
    source.onReading((reading) => {
        const at = clock();
        lastReading = { ...reading, at };
        if (simulated && typeof reading.breathingRate === 'number') {
            wave.push({ t: at, v: reading.breathingRate });
            if (wave.length > 600) wave.shift();
        }
    });
    source.onValidation((v) => setValidation(v));
    source.onError((e) => showError(e && e.message ? e.message : String(e)));
    if (typeof source.onStream === 'function') {
        source.onStream((stream) => {
            const video = els.preview;
            video.srcObject = stream;
            // Autoplay policy needs both of these set on the element itself,
            // not just the attributes in the markup.
            video.muted = true;
            video.playsInline = true;
            // Show the element only once a stream is attached: a video with no
            // source paints a black rectangle over the panel.
            video.classList.add('has-stream');
            els.previewEmpty.hidden = true;
            const play = () => {
                video.play().catch((err) => console.info('[steady] preview play failed:', err && err.message));
            };
            if (video.readyState >= 2) play();
            else video.addEventListener('loadeddata', play, { once: true });
        });
    }

    els.btnStart.addEventListener('click', () => { start(); });
    els.btnStop.addEventListener('click', () => { stop(); });
    els.btnReset.addEventListener('click', () => { reset(); });
    els.btnAgain.addEventListener('click', () => { reset(); start(); });
    els.btnCloseSummary.addEventListener('click', () => { els.summary.hidden = true; });

    paintDiagnostics();

    if (simulated) {
        els.simWave.hidden = false;
        els.previewEmpty.hidden = true;
        els.validation.textContent = 'Simulated signal, no camera in use.';
        els.validation.className = 'hint hint-warn';
    }

    paint(engine.state());

    return {
        els,
        engine,
        start,
        stop,
        reset,
        tick,
        paint,
        setValidation,
        setMode,
        showError,
        clock,
        get state() { return engine.state(); },
        get summary() { return engine.summary(); },
    };
}

function nextDistractionText(state) {
    if (state.status !== 'running') return 'Press start when you are sitting still.';
    const waitMs = state.nextDistractionInMs;
    if (waitMs === null || waitMs === undefined) return 'Nothing to shake you yet.';
    return `Next distraction in ${Math.max(0, Math.ceil(waitMs / 1000))}s. Keep the meter filling.`;
}

function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
}

module.exports = { mountSteady, VALIDATION_TEXT };
