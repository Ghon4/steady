# Consent and data handling

This is the section the app's own documentation carries, and the one the
submission post reproduces. It is written to be checkable against the code.

## What the camera is used for

Steady uses the camera for one thing: measuring breathing rate and pulse rate
while a session is running. The camera is opened when you press **Start** and
released when the session ends, you press **Stop**, or the window closes. The
preview you see in the app is the same stream the SDK is reading; there is no
second camera access.

The app asks for the camera through the operating system's normal permission
prompt, and the Electron window grants that permission only to its own bundled
local page.

## Where the video goes

Nowhere. Frames are read from the camera track in the renderer, drawn into an
offscreen canvas to extract pixels, and handed to the SmartSpectra SDK running on
the same machine. The SDK's own documentation states that all metric computation
runs on-device and that no facial images or video are stored or transmitted
(<https://smartspectra.presagetech.com/docs>).

This app stores no frames, no images, no recordings and no clips, at any point,
in any form.

## What does leave the machine

Two things, both from the SDK rather than from this app:

1. **Key and subscription validation.** The SDK contacts Presage's backend to
   authenticate the API key and validate the subscription. No frames and no
   measurements are part of that call.
2. **Optional SDK telemetry.** The SDK can send an aggregate, anonymous
   diagnostic summary per session: SDK version, device details, requested
   metrics, camera settings, frame-rate statistics, and free-text diagnostic
   messages. Never video frames, never measured values. See
   <https://smartspectra.presagetech.com/docs/telemetry-and-privacy>.

**This app turns telemetry off**: the SDK is constructed with
`enableTelemetry: false` (`renderer/sdk-source.js`), and the readiness probe in
`main.js` does the same. With that setting, the only network traffic is the key
validation in point 1.

There is no analytics, no crash reporting, no third-party AI service, and no
upload of anything, anywhere.

## What this app stores

- **The API key**, in this app's local storage on this machine, so you do not
  retype it each launch. Nothing else is stored.
- **Session numbers** (breathing rate, pulse rate, meter, summary) live in memory
  only, for the length of the session. Closing the app discards them. The summary
  screen shows time in the band, distractions survived, the biggest pulse jump
  and the measurement credits used; none of it is written to disk or sent
  anywhere.

To remove the key, clear this app's local storage (or delete the app's data
directory). To remove the app's data entirely, uninstall it.

## Retention and deletion

Nothing is retained, so there is nothing to delete beyond the API key above.
Closing the app ends every session and releases the camera.

## Consent in the app

- Nothing is measured until you press **Start**.
- The session length is fixed and visible (2 minutes) and the clock is on screen
  the whole time.
- **Stop** ends measurement immediately and releases the camera.
- The app tells you when it is not getting a usable reading rather than
  pretending to measure.

## What this app is not

A wellness exercise, not a medical device. It does not diagnose, treat, or
monitor any condition. The SDK's metrics are offered for general wellness and
informational purposes and are not cleared for medical use. If you build on this
app, keep that framing, and keep this section with it.
