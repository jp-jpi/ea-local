const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Preserve the existing account-registration folder across the display-name change.
app.setName('EA Local');
app.setAppUserModelId('local.ea.prototype');
if (process.env.EA_LOCAL_DATA_DIR) app.setPath('userData', path.resolve(process.env.EA_LOCAL_DATA_DIR));
const singleInstance = app.requestSingleInstanceLock();
let window, localApp, origin, quitting = false, askingToQuit = false, serverStopped = false;

async function requestQuit() {
  if (quitting || askingToQuit) return;
  askingToQuit = true;
  try {
    await localApp?.workspace.queue.catch(() => {});
    if (localApp?.workspace.isDirty() && window && !window.isDestroyed()) {
      const { response } = await dialog.showMessageBox(window, { type: 'warning', title: 'Unsaved project changes', message: 'Save the task register before closing?', detail: 'Draft edits are only in memory until saved to the project folder.', buttons: ['Save and close', 'Discard and close', 'Cancel'], defaultId: 2, cancelId: 2, noLink: true });
      if (response === 2) return;
      if (response === 0) {
        try { const state = await localApp.workspace.save(); if (state.artifactError) { await dialog.showMessageBox(window, { type: 'warning', message: state.artifactError }); } }
        catch (error) { dialog.showErrorBox('The project was not saved', error.message); return; }
      }
    }
    quitting = true; app.quit();
  } finally { askingToQuit = false; }
}
async function openManagedPath(file) {
  const error = await shell.openPath(file);
  if (error) throw new Error(`Windows could not open this project location: ${error}`);
}

function safeExternal(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'chatgpt.com' && parsed.pathname === '/settings/usage';
  } catch { return false; }
}

if (!singleInstance) app.quit();
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); } });
  app.whenReady().then(async () => {
    const { createApplication } = await import(pathToFileURL(path.join(__dirname, '..', 'server.mjs')).href);
    localApp = await createApplication({
      dataDir: path.join(app.getPath('userData'), 'registration'),
      projectAccess: {
        async chooseParent(name) {
          const result = await dialog.showOpenDialog(window, { title: `Choose a parent folder for ${name || 'the new project'}`, defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
          return result.canceled ? null : result.filePaths[0];
        },
        async chooseProjectFile() {
          const result = await dialog.showOpenDialog(window, { title: 'Open Project.ea.json or Task Register.csv', defaultPath: app.getPath('documents'), properties: ['openFile'], filters: [{ name: 'EA project or task register', extensions: ['json', 'csv'] }] });
          return result.canceled ? null : result.filePaths[0];
        },
        async confirmDiscard() {
          const { response } = await dialog.showMessageBox(window, { type: 'warning', title: 'Unsaved project changes', message: 'Discard the current draft?', detail: 'The saved register will stay on disk. Unsaved task edits will be lost.', buttons: ['Keep draft', 'Discard draft'], defaultId: 0, cancelId: 0, noLink: true });
          return response === 1;
        },
        showFolder: openManagedPath,
        openFile: openManagedPath
      },
      desktopAuth: {
        async openAuthorization(url) {
          const parsed = new URL(url);
          if (parsed.origin !== 'https://auth.openai.com' || parsed.pathname !== '/api/accounts/authorize') throw new Error('Unexpected authorization destination.');
          await shell.openExternal(url);
        },
        async onComplete({ sessionId, cookieName, origin: callbackOrigin }) {
          if (!window || window.isDestroyed() || callbackOrigin !== origin) return;
          await window.webContents.session.cookies.set({ url: origin, name: cookieName, value: sessionId, httpOnly: true, sameSite: 'lax', path: '/' });
          await window.loadURL(origin);
          if (window.isMinimized()) window.restore();
          window.show(); window.focus();
        }
      }
    });
    origin = await localApp.listen(0);
    app.setAboutPanelOptions({ applicationName: 'Executive Assistant', applicationVersion: app.getVersion(), version: app.getVersion() });
    window = new BrowserWindow({
      title: 'Executive Assistant', icon: path.join(__dirname, 'icon.ico'), width: 1380, height: 960, minWidth: 920, minHeight: 680,
      show: false, backgroundColor: '#f2f5f7',
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: !app.isPackaged }
    });
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    window.webContents.session.setPermissionCheckHandler(() => false);
    window.webContents.setWindowOpenHandler(({ url }) => { if (safeExternal(url)) shell.openExternal(url); return { action: 'deny' }; });
    window.webContents.on('will-navigate', (event, url) => {
      if (new URL(url).origin === origin) return;
      event.preventDefault(); if (safeExternal(url)) shell.openExternal(url);
    });
    window.webContents.on('will-attach-webview', event => event.preventDefault());
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'File', submenu: [
        { label: 'Open application folder', click: () => openManagedPath(app.isPackaged ? path.dirname(process.execPath) : path.resolve(__dirname, '..')).catch(error => dialog.showErrorBox('Could not open application folder', error.message)) },
        { type: 'separator' },
        { label: 'Quit Executive Assistant', accelerator: 'Alt+F4', click: requestQuit }
      ] },
      { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] },
      { label: 'Help', submenu: [{ label: 'About Executive Assistant', click: () => app.showAboutPanel() }] }
    ]));
    window.once('ready-to-show', () => window.show());
    await window.loadURL(origin);
    window.on('close', event => { if (!quitting) { event.preventDefault(); requestQuit(); } });
    window.on('closed', () => { window = null; });
  }).catch(error => {
    dialog.showErrorBox('EA Local could not start', error.code === 'EADDRINUSE' ? 'The local connection could not be opened. Close the app and try again.' : 'The desktop application could not start. Keep the executable and its source for troubleshooting.');
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (!quitting) { event.preventDefault(); requestQuit(); return; }
    if (!localApp || serverStopped) return;
    event.preventDefault(); serverStopped = true;
    localApp.server.closeAllConnections();
    localApp.server.close(() => app.quit());
  });
}
