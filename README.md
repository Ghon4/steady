# Steady

![tests](https://github.com/Ghon4/steady/actions/workflows/tests.yml/badge.svg)
A calm-down game that reads breathing and pulse from a webcam. Keep breathing between 6 and 12 breaths per minute while the meter fills; a pulse jump during a visual distraction can knock it back.

**Recorded run (shown in the demo):** 14% in band, 4/4 distractions survived, largest pulse jump +6 bpm, 4.0 credits used.

![Recorded live Steady session. Camera preview hidden; breathing, pulse, meter, and the distraction card are visible.](./steady-live-run.gif)

*Silent preview from a real SmartSpectra run. The camera preview is hidden here; no install is needed to view it.*

## The rules

| | |
| --- | --- |
| Session | 2 minutes |
| Fill | breathing rate inside 6 to 12 breaths per minute |
| Drain | outside the band, and slowly when there is no reading at all |
| Distraction | one every 25 seconds |
| Penalty | if your pulse rises 8 bpm or more while a distraction is open, the meter loses 12 points |
| Win | fill the meter to 100% before the clock runs out |

A full meter needs about 87 seconds of good breathing, so a win means actually
holding the band, and each rattled distraction costs about ten seconds of work.

## Requirements

- Node.js 22.12 or newer (24 LTS is what this was built against)
- A camera (a laptop webcam is fine; the SDK wants a stable, evenly lit shot)
- A SmartSpectra API key from <https://physiology.presagetech.com>. The free
  trial needs no card and includes about 100 credits, and 1 credit is 30 seconds
  of measurement, so roughly 50 minutes.

## Run it

```bash
npm install
npm start
```

On first run the app asks for the API key. It is kept in this app's local
storage on this machine and nowhere else. Or:

```bash
npm run demo      # same game, simulated signal, no key and no camera
```

Press **Start**. The app runs the SDK's own readiness check first (camera
present, frame rate sustainable) and tells you what it found before it measures
anything. Sit back far enough that your face and upper chest are both in frame,
and stay still: breathing is measured from chest movement, so a handheld or
moving camera will not work.

## Tests

```bash
npm test          # 20 tests over the game engine, the reading helpers and the simulated source
npm run selftest  # drives a demo session in a real window and writes screenshots to .selftest/
```

## How it is put together

| File | What it does |
| --- | --- |
| `main.js` | Electron main process: window, camera permission for the local page only, the readiness IPC, the screenshot hook |
| `preload.cjs` | Chains the SDK's own preload bridge and adds the readiness call |
| `renderer.js` | Entry point: key setup, demo mode, choosing the signal source |
| `renderer/ui.js` | The UI: DOM, render loop, painting the engine's state |
| `renderer/sdk-source.js` | The live source: SmartSpectra SDK in the renderer, metrics decoded into readings |
| `game/engine.js` | The whole game: band, meter, distractions, penalties, summary. No DOM, no timers, no SDK |
| `game/metrics.js` | Reading shape, median smoothing, extraction from decoded metrics |
| `game/sim.js` | Scripted signal for demo mode and the harness |
| `test/` | Node's built-in test runner, no extra dependencies |

The engine is pure, so the rules are tested directly rather than through the UI,
and the live and simulated paths feed it the same reading shape:

```js
{ at, breathingRate, breathingConfidence, pulseRate, pulseConfidence }
```

Metrics requested from the SDK: the breathing bundle (chest, abdomen, breathing
rate) and the cardio bundle (pulse rate, arterial pressure trace, HRV). The game
uses breathing rate and pulse rate; the rest is available if you want to build on
it.

## Credits

Measurement is metered by the SDK: 1 credit is 30 seconds of live measurement.
The app shows what a session used in its summary, so a two-minute run is about
4 credits.

## What this is not

A wellness exercise, not a medical device. It does not diagnose, treat or
monitor any condition, and the SDK's metrics are not cleared for medical use.
See [docs/consent-and-data-handling.md](docs/consent-and-data-handling.md) for
exactly what happens to the camera data.

## License

MIT for this app's code. The SmartSpectra SDK is proprietary and governed by
Presage's own terms.
