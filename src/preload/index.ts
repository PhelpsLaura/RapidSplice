import { contextBridge } from 'electron'

// Custom APIs for renderer; filled in subtask 2
const api = {}

// The window is sandboxed with context isolation on, so `window.api` is the
// renderer's only way to reach the main process.
contextBridge.exposeInMainWorld('api', api)
