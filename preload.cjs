'use strict';

// Preload. The SDK's own preload bridge is required first (it is what carries
// frames and callbacks between the renderer SDK and the main process), then a
// small extra bridge is exposed for the one thing the renderer SDK does not
// offer: the main-process readiness check.

const { contextBridge, ipcRenderer } = require('electron');

require('@smartspectra/node-sdk/preload');

contextBridge.exposeInMainWorld('steadyHost', {
    // Returns { verdict, reason } from the main-process SDK's own
    // checkDeviceReadiness(): is there a camera, and can it hold the frame rate
    // these metrics need.
    checkCamera: (apiKey) => ipcRenderer.invoke('steady:check-camera', String(apiKey || '')),
});
