// Renderer-only harness, never launches the installed Any Listen desktop app.
const { app, BrowserWindow } = require('electron')
app
  .whenReady()
  .then(() =>
    new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(
      process.env.PLAYBACK_FIXTURE_URL
    )
  )
