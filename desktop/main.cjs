const { app, BrowserWindow, Menu, shell, dialog, ipcMain } = require('electron');
const path = require('node:path');
const { readFile, writeFile, rename, mkdir, readdir, lstat } = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

// Preserve the existing account-registration folder across the display-name change.
app.setName('EA Local');
app.commandLine.appendSwitch('lang', 'en-US');
app.setAppUserModelId('local.ea.prototype');
if (process.env.EA_LOCAL_DATA_DIR) app.setPath('userData', path.resolve(process.env.EA_LOCAL_DATA_DIR));
const singleInstance = app.requestSingleInstanceLock();
let window, localApp, origin, quitting = false, askingToQuit = false, serverStopped = false;
let aiFeaturesVisible = true, settingsQueue = Promise.resolve();
const settingsPath = path.join(app.getPath('userData'), 'ui-settings.json');

function setAIVisibility(visible) {
  aiFeaturesVisible = visible;
  if (window && !window.isDestroyed()) window.webContents.send('ea:ai-visibility-changed', visible);
  settingsQueue = settingsQueue.then(async () => {
    await mkdir(path.dirname(settingsPath), { recursive: true });
    const temp = `${settingsPath}.tmp`;
    await writeFile(temp, JSON.stringify({ aiFeaturesVisible: visible }, null, 2) + '\n', { mode: 0o600 });
    await rename(temp, settingsPath);
  }).catch(() => {
    if (!quitting) dialog.showErrorBox('View preference was not saved', 'The AI view changed for this session, but its preference could not be saved for the next launch.');
  });
}

async function requestQuit() {
  if (quitting || askingToQuit) return;
  askingToQuit = true;
  try {
    await localApp?.workspace.queue.catch(() => {});
    await localApp?.projectLibrary?.queue.catch(() => {});
    await settingsQueue;
    quitting = true; app.quit();
  } finally { askingToQuit = false; }
}
async function openManagedPath(file) {
  const error = await shell.openPath(file);
  if (error) throw new Error(`Windows could not open this project location: ${error}`);
}
async function findDriveDesktop() {
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    const root = path.join(base, 'Google', 'Drive File Stream');
    try {
      const versions = (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.isSymbolicLink() && /^\d+(?:\.\d+)+$/.test(entry.name)).sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
      for (const version of versions) { const file = path.join(root, version.name, 'GoogleDriveFS.exe'); try { const info = await lstat(file); if (info.isFile() && !info.isSymbolicLink()) return file; } catch {} }
    } catch {}
  }
  return null;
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
    try {
      const settings = JSON.parse(await readFile(settingsPath, 'utf8'));
      if (typeof settings.aiFeaturesVisible === 'boolean') aiFeaturesVisible = settings.aiFeaturesVisible;
    } catch { /* A missing or unreadable view preference uses the default visible layout. */ }
    const { createApplication } = await import(pathToFileURL(path.join(__dirname, '..', 'server.mjs')).href);
    localApp = await createApplication({
      dataDir: path.join(app.getPath('userData'), 'registration'),
      projectLibraryFile: path.join(app.getPath('userData'), 'project-library.json'),
      projectAccess: {
        async chooseParent(name) {
          const result = await dialog.showOpenDialog(window, { title: `Choose a parent folder for ${name || 'the new project'}`, defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
          return result.canceled ? null : result.filePaths[0];
        },
        async chooseProjectFile() {
          const result = await dialog.showOpenDialog(window, { title: 'Open Project.ea.json or Task Register.csv', defaultPath: app.getPath('documents'), properties: ['openFile'], filters: [{ name: 'EA project or task register', extensions: ['json', 'csv'] }] });
          return result.canceled ? null : result.filePaths[0];
        },
        async chooseDriveRoot() {
          const result = await dialog.showOpenDialog(window, { title: 'Choose a synced Google Drive folder for EA projects', defaultPath: localApp?.driveProjects?.root || app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
          return result.canceled ? null : result.filePaths[0];
        },
        async driveDesktopStatus() { return { installed: Boolean(await findDriveDesktop()) }; },
        async openDriveDesktop() {
          const file = await findDriveDesktop(); if (!file) throw new Error('Google Drive for desktop is not installed. Install it from Google, sign in, then select its synced folder.');
          const error = await shell.openPath(file); if (error) throw new Error(`Google Drive for desktop could not start: ${error}`);
        },
        async chooseItemFiles(filters) {
          const result = await dialog.showOpenDialog(window, { title: 'Link existing files to this item', defaultPath: app.getPath('documents'), properties: ['openFile', 'multiSelections'], filters });
          return result.canceled ? null : result.filePaths;
        },
        revealFile: file => shell.showItemInFolder(file),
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
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, devTools: !app.isPackaged }
    });
    ipcMain.handle('ea:ai-visibility:get', event => {
      if (event.sender !== window?.webContents || new URL(event.senderFrame.url).origin !== origin) throw new Error('Unexpected view preference request.');
      return aiFeaturesVisible;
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
      { label: 'AI', submenu: [{ id: 'showAiFeatures', label: 'Show AI features', type: 'checkbox', checked: aiFeaturesVisible, click: item => setAIVisibility(item.checked) }] },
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
