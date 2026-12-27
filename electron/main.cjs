const { app, BrowserWindow, ipcMain, session, shell, webContents, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { startElectronAutoUpdate } = require('./updater.cjs');

// The Electron blocker wrapper disables Chromium's security warnings as a
// side effect. Keep the host setting unchanged; context isolation stays on.
const previousSecurityWarnings = process.env.ELECTRON_DISABLE_SECURITY_WARNINGS;
let ElectronBlocker;
try {
  ({ ElectronBlocker } = require('@ghostery/adblocker-electron'));
} catch (error) {
  console.warn('Neogara: ad blocker dependency could not be loaded', error);
} finally {
  if (previousSecurityWarnings === undefined) delete process.env.ELECTRON_DISABLE_SECURITY_WARNINGS;
  else process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = previousSecurityWarnings;
}

let mainWindow;
let browserSession;
let incognitoSession;
let adBlocker;
let incognitoAdBlocker;
let adBlockerEnabled = true;
let adBlockExceptions = [];
let sitePermissions = {};
let permissionRendererReady = false;
let autoUpdateController;
const activeDownloads = new Map();
const pendingPermissions = new Map();

// Brave's default catalog combines these community lists with Brave's own rules.
const AD_BLOCK_LISTS = [
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2020.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2021.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2022.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2023.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2024.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2025.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-2026.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters-general.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt',
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/brave-specific.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/brave-social.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/brave-unbreak.txt',
];
const AD_BLOCK_RESOURCES_URL = 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/resources.json';

// Keep a small offline fallback available while the full lists are loading or
// when the device is offline. The full engine replaces this one in the background.
const FALLBACK_AD_BLOCK_FILTERS = [
  '||doubleclick.net^',
  '||googlesyndication.com^',
  '||googleadservices.com^',
  '||adservice.google.com^',
  '||adsafeprotected.com^',
  '||adsrvr.org^',
  '||taboola.com^',
  '||outbrain.com^',
  '||criteo.com^',
  '||popads.net^',
  '||propellerads.com^',
  '||revcontent.com^',
].join('\n');

const AD_BLOCK_CACHE_TTL = 24 * 60 * 60 * 1000;
const PERMISSION_LABELS = {
  camera: 'камеру',
  microphone: 'микрофон',
  notifications: 'уведомления',
  geolocation: 'геолокацию',
  media: 'камеру и микрофон',
};

function sendDownload(payload) {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('download:event', payload);
  }
}

function downloadSnapshot(item, id, type, error, incognito = false) {
  const paused = typeof item.isPaused === 'function' && item.isPaused();
  let state = 'progressing';
  if (type === 'finished') state = item.getState();
  else if (type === 'cancelled') state = 'cancelled';
  else if (type === 'paused' || paused) state = 'paused';
  else if (item.getState() === 'interrupted') state = 'interrupted';
  return {
    id,
    type,
    url: item.getURL(),
    filename: item.getFilename() || 'Загрузка',
    state,
    receivedBytes: item.getReceivedBytes(),
    totalBytes: item.getTotalBytes(),
    path: item.getSavePath(),
    error,
    ...(incognito ? { incognito: true } : {}),
  };
}

function registerDownloadHandler(targetSession, incognito = false) {
  targetSession.on('will-download', (_event, item) => {
    // Electron 45 cancels the item when will-download calls preventDefault().
    // Setting the destination synchronously is enough to suppress the dialog.
    const id = randomUUID();
    const suggested = item.getFilename() || 'neogara-download';
    const destination = path.join(app.getPath('downloads'), suggested);
    activeDownloads.set(id, { item, incognito });
    item.setSavePath(destination);
    sendDownload(downloadSnapshot(item, id, 'started', undefined, incognito));

    item.on('updated', () => sendDownload(downloadSnapshot(item, id, 'updated', undefined, incognito)));
    item.on('done', (_event, state) => {
      const error = state === 'interrupted' ? 'Не удалось сохранить файл' : undefined;
      sendDownload(downloadSnapshot(item, id, 'finished', error, incognito));
      activeDownloads.delete(id);
    });
  });
}

function normalizeExceptionList(value) {
  if (!Array.isArray(value)) return [];
  const result = new Set();
  for (const item of value) {
    if (typeof item !== 'string' || !item.trim()) continue;
    try {
      const candidate = item.trim();
      const url = new URL(candidate.includes('://') ? candidate : `https://${candidate}`);
      if (url.hostname) result.add(url.hostname.toLowerCase());
    } catch {
      // Ignore malformed entries rather than disabling the blocker.
    }
  }
  return [...result];
}

function hostnameAllowed(value) {
  if (!value) return false;
  try {
    const hostname = new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    return adBlockExceptions.some((exception) => {
      const allowed = exception.replace(/^www\./, '');
      return hostname === allowed || hostname.endsWith(`.${allowed}`);
    });
  } catch {
    return false;
  }
}

function requestAllowed(details) {
  if (!adBlockExceptions.length) return false;
  const candidates = [details.url, details.referrer, details.sourceUrl];
  try {
    if (details.webContentsId) {
      const contents = webContents.fromId(details.webContentsId);
      if (contents && !contents.isDestroyed()) candidates.unshift(contents.getURL());
    }
  } catch {
    // The guest may already be gone; URL-based checks still apply.
  }
  return candidates.some(hostnameAllowed);
}

/** Adds site exceptions without rebuilding or serializing the filter engine. */
function wrapBlocker(blocker) {
  if (!blocker || blocker.__neogaraWrapped) return blocker;
  const beforeRequest = blocker.onBeforeRequest;
  const headersReceived = blocker.onHeadersReceived;
  const injectCosmetics = blocker.onInjectCosmeticFilters;
  blocker.onBeforeRequest = (details, callback) => {
    if (requestAllowed(details)) {
      callback({});
      return;
    }
    beforeRequest.call(blocker, details, callback);
  };
  blocker.onHeadersReceived = (details, callback) => {
    if (requestAllowed(details)) {
      callback({});
      return;
    }
    headersReceived.call(blocker, details, callback);
  };
  blocker.onInjectCosmeticFilters = (event, url, message) => {
    let allowed = hostnameAllowed(url);
    try {
      if (event.sender && !event.sender.isDestroyed()) allowed ||= hostnameAllowed(event.sender.getURL());
    } catch {
      // The frame may have navigated away while the request was in flight.
    }
    if (allowed) return;
    injectCosmetics.call(blocker, event, url, message);
  };
  blocker.__neogaraWrapped = true;
  return blocker;
}

function adBlockerCache(kind = 'primary') {
  return {
    path: path.join(app.getPath('userData'), kind === 'incognito' ? 'brave-adblock-incognito-engine.bin' : 'brave-adblock-engine.bin'),
    read: async (file) => {
      const stat = await fs.promises.stat(file);
      if (Date.now() - stat.mtimeMs > AD_BLOCK_CACHE_TTL) throw new Error('Adblock cache expired');
      return fs.promises.readFile(file);
    },
    write: (file, data) => fs.promises.writeFile(file, data),
  };
}

function fetchWithTimeout(url) {
  return fetch(url, { signal: AbortSignal.timeout(15_000) });
}

function clearIncognitoData() {
  if (!incognitoSession) return Promise.resolve();
  return Promise.all([
    incognitoSession.clearStorageData({
      storages: ['cookies', 'filesystem', 'indexdb', 'localstorage', 'shadercache', 'serviceworkers', 'cachestorage'],
    }),
    incognitoSession.clearCache(),
    incognitoSession.clearAuthCache(),
  ]).then(() => undefined);
}

function setSessionBlockerState(targetSession, blocker) {
  if (!targetSession || !blocker) return;
  const isEnabled = blocker.isBlockingEnabled(targetSession);
  if (adBlockerEnabled && !isEnabled) {
    wrapBlocker(blocker);
    blocker.enableBlockingInSession(targetSession);
  }
  if (!adBlockerEnabled && isEnabled) blocker.disableBlockingInSession(targetSession);
}

function applyAdBlockerState() {
  setSessionBlockerState(browserSession, adBlocker);
  setSessionBlockerState(incognitoSession, incognitoAdBlocker);
}

function disableSessionBlocker(targetSession, blocker) {
  if (targetSession && blocker?.isBlockingEnabled(targetSession)) {
    blocker.disableBlockingInSession(targetSession);
  }
}

function replaceAdBlocker(nextBlockers) {
  // Disable both contexts before enabling the new pair. The incognito engine
  // has cosmetic filters disabled, so it cannot duplicate the primary IPC handlers.
  disableSessionBlocker(browserSession, adBlocker);
  disableSessionBlocker(incognitoSession, incognitoAdBlocker);
  adBlocker = nextBlockers.primary;
  incognitoAdBlocker = nextBlockers.incognito;
  applyAdBlockerState();
}

async function fetchAdBlockList(url) {
  try {
    const response = await fetchWithTimeout(url);
    return response.ok ? await response.text() : '';
  } catch {
    // A single unavailable subscription must not disable the other lists.
    return '';
  }
}

async function loadFullAdBlocker() {
  const primaryCache = adBlockerCache('primary');
  const incognitoCache = adBlockerCache('incognito');
  try {
    const [primaryCached, incognitoCached] = await Promise.all([
      primaryCache.read(primaryCache.path),
      incognitoCache.read(incognitoCache.path),
    ]);
    return {
      primary: ElectronBlocker.deserialize(primaryCached),
      incognito: ElectronBlocker.deserialize(incognitoCached),
    };
  } catch {
    // Missing, expired, or incompatible caches are rebuilt from the lists.
  }

  const lists = await Promise.all(AD_BLOCK_LISTS.map(fetchAdBlockList));
  if (!lists.some(Boolean)) throw new Error('No ad blocker lists could be downloaded');

  // Keep the offline domains even when only part of the subscriptions loads.
  const filters = [FALLBACK_AD_BLOCK_FILTERS, ...lists].join('\n');
  const primary = ElectronBlocker.parse(filters);
  // A second network-only engine avoids duplicate cosmetic-filter IPC handlers
  // when the same filter set is used by the isolated incognito session.
  const incognito = ElectronBlocker.parse(filters, { loadCosmeticFilters: false });
  try {
    const response = await fetchWithTimeout(AD_BLOCK_RESOURCES_URL);
    if (response.ok) {
      const resources = await response.text();
      for (const blocker of [primary, incognito]) {
        try {
          blocker.updateResources(resources, String(resources.length));
        } catch {
          // Resources are optional for individual filters.
        }
      }
    }
  } catch {
    // Scriptlet resources are optional; network and cosmetic filters still work.
  }
  await Promise.all([
    primaryCache.write(primaryCache.path, primary.serialize()).catch(() => {}),
    incognitoCache.write(incognitoCache.path, incognito.serialize()).catch(() => {}),
  ]);
  return { primary, incognito };
}

async function initializeAdBlocker() {
  if (!ElectronBlocker || (!browserSession && !incognitoSession)) return;

  // Start with offline network filtering so the first tabs are protected while
  // the complete Brave-compatible lists are downloaded in the background.
  try {
    adBlocker = ElectronBlocker.parse(FALLBACK_AD_BLOCK_FILTERS, { loadCosmeticFilters: false });
    incognitoAdBlocker = ElectronBlocker.parse(FALLBACK_AD_BLOCK_FILTERS, { loadCosmeticFilters: false });
    applyAdBlockerState();
  } catch (error) {
    console.warn('Neogara: offline ad blocker could not be initialized', error);
  }

  try {
    replaceAdBlocker(await loadFullAdBlocker());
  } catch (error) {
    // The fallback remains active when a list or the network is unavailable.
    console.warn('Neogara: full ad blocker lists could not be loaded; using fallback', error);
  }
}

function permissionSite(webContentsValue, requestingOrigin, details) {
  const value = details?.requestingUrl || details?.securityOrigin || requestingOrigin || webContentsValue?.getURL?.() || '';
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function permissionKeys(permission, details) {
  if (permission === 'media') {
    const types = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
    const keys = [];
    if (!types.length || types.includes('video')) keys.push('camera');
    if (!types.length || types.includes('audio')) keys.push('microphone');
    return keys;
  }
  if (permission === 'videoCapture') return ['camera'];
  if (permission === 'audioCapture') return ['microphone'];
  if (permission === 'notifications') return ['notifications'];
  if (permission === 'geolocation' || permission === 'geolocation-approximate') return ['geolocation'];
  return [];
}

function permissionDecision(permission, details, site, privateSession) {
  const keys = permissionKeys(permission, details);
  if (!keys.length) return null;
  const decisions = keys.map((key) => privateSession ? 'ask' : (sitePermissions[site]?.[key] || 'ask'));
  if (decisions.includes('deny')) return 'deny';
  if (decisions.every((decision) => decision === 'allow')) return 'allow';
  return 'ask';
}

function cancelPendingPermissions() {
  for (const pending of pendingPermissions.values()) pending.callback(false);
  pendingPermissions.clear();
}

function configurePermissionHandlers(targetSession, privateSession = false) {
  targetSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const site = permissionSite(contents, requestingOrigin, details);
    const decision = permissionDecision(permission, details, site, privateSession);
    // Unknown permissions retain Chromium's default behavior.
    return decision === null ? true : decision === 'allow';
  });
  targetSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const requestingOrigin = details?.requestingUrl || details?.securityOrigin || contents?.getURL?.() || '';
    const site = permissionSite(contents, requestingOrigin, details);
    const decision = permissionDecision(permission, details, site, privateSession);
    if (decision === null || decision === 'allow') {
      callback(true);
      return;
    }
    if (decision === 'deny') {
      callback(false);
      return;
    }
    const id = randomUUID();
    const keys = permissionKeys(permission, details);
    const target = mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
    if (!target) {
      callback(false);
      return;
    }
    const payload = {
      id,
      origin: site || requestingOrigin || 'этот сайт',
      permission: keys.length === 1 ? keys[0] : 'media',
    };
    pendingPermissions.set(id, { callback, payload });
    if (permissionRendererReady) target.send('permission:request', payload);
  });
}

// This function is serialized into the guest page. It returns plain data only;
// no HTML or scripts are sent to the renderer.
function extractReaderContent() {
  const root = document.querySelector('article') || document.querySelector('main') || document.body;
  if (!root) return { title: document.title, url: location.href, blocks: [] };
  const clone = root.cloneNode(true);
  clone.querySelectorAll('script,style,noscript,nav,footer,form,button,svg,iframe,aside').forEach((element) => element.remove());
  const blocks = [];
  const seen = new Set();
  for (const element of clone.querySelectorAll('h1,h2,h3,h4,p,li')) {
    if (element.querySelector('p,li,h1,h2,h3,h4')) continue;
    const value = (element.textContent || '').replace(/\s+/g, ' ').trim();
    if (value.length < 2 || seen.has(value)) continue;
    seen.add(value);
    const heading = /^H[1-4]$/.test(element.tagName);
    blocks.push({ type: heading ? 'heading' : 'paragraph', text: value });
    if (blocks.length >= 120) break;
  }
  if (!blocks.length) {
    const value = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    if (value) blocks.push({ type: 'paragraph', text: value.slice(0, 20000) });
  }
  return { title: document.title || root.textContent?.trim().slice(0, 120) || 'Статья', url: location.href, blocks };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 900,
    minHeight: 620,
    frame: false,
    show: false,
    backgroundColor: '#0d0f14',
    title: 'Neogara',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) permissionRendererReady = false;
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
    permissionRendererReady = false;
    cancelPendingPermissions();
    void clearIncognitoData().catch(() => {});
  });
}

app.whenReady().then(() => {
  app.setName('Neogara');

  // Normal tabs use a persistent session. Incognito tabs use an in-memory
  // partition, so their cookies and site data are isolated from normal tabs.
  browserSession = session.fromPartition('persist:neogara');
  incognitoSession = session.fromPartition('neogara-incognito');
  registerDownloadHandler(browserSession);
  registerDownloadHandler(incognitoSession, true);
  configurePermissionHandlers(browserSession);
  configurePermissionHandlers(incognitoSession, true);

  void initializeAdBlocker();
  createWindow();
  startElectronAutoUpdate({ app }).then((controller) => {
    autoUpdateController = controller;
  }).catch(() => {
    console.warn('Neogara updater could not start');
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  autoUpdateController?.stop?.();
  cancelPendingPermissions();
  void clearIncognitoData().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('adblock:set-enabled', (_event, enabled) => {
  if (typeof enabled !== 'boolean') throw new Error('Ad blocker setting must be a boolean');
  adBlockerEnabled = enabled;
  applyAdBlockerState();
});

ipcMain.handle('adblock:set-exceptions', (_event, value) => {
  adBlockExceptions = normalizeExceptionList(value);
  return adBlockExceptions;
});

ipcMain.handle('permissions:set', (_event, value) => {
  const next = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [site, rules] of Object.entries(value)) {
      try {
        const hostname = new URL(site.includes('://') ? site : `https://${site}`).hostname.toLowerCase();
        if (!hostname || !rules || typeof rules !== 'object') continue;
        const clean = {};
        for (const key of ['camera', 'microphone', 'notifications', 'geolocation']) {
          if (['ask', 'allow', 'deny'].includes(rules[key])) clean[key] = rules[key];
        }
        if (Object.keys(clean).length) next[hostname] = clean;
      } catch {
        // Ignore malformed permission entries.
      }
    }
  }
  sitePermissions = next;
  return sitePermissions;
});

ipcMain.handle('permissions:ready', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (permissionRendererReady) return true;
  permissionRendererReady = true;
  for (const pending of pendingPermissions.values()) {
    mainWindow.webContents.send('permission:request', pending.payload);
  }
  return true;
});

ipcMain.handle('permissions:respond', (_event, id, allowed) => {
  if (typeof id !== 'string' || typeof allowed !== 'boolean') return false;
  const pending = pendingPermissions.get(id);
  if (!pending) return false;
  pendingPermissions.delete(id);
  pending.callback(allowed);
  return true;
});

ipcMain.handle('incognito:clear', () => clearIncognitoData());

ipcMain.handle('downloads:control', (_event, id, action) => {
  if (typeof id !== 'string' || !['pause', 'resume', 'cancel'].includes(action)) return false;
  const entry = activeDownloads.get(id);
  if (!entry || entry.incognito) return false;
  const { item } = entry;
  if (action === 'pause' && !item.isPaused()) {
    item.pause();
    sendDownload(downloadSnapshot(item, id, 'paused'));
  } else if (action === 'resume' && item.isPaused()) {
    item.resume();
    sendDownload(downloadSnapshot(item, id, 'resumed'));
  } else if (action === 'cancel') {
    item.cancel();
    sendDownload(downloadSnapshot(item, id, 'cancelled'));
  }
  return true;
});

ipcMain.handle('webview:reader', async (_event, webContentsId) => {
  const contents = webContents.fromId(webContentsId);
  if (!contents || contents.isDestroyed()) throw new Error('Вкладка уже закрыта');
  const result = await contents.executeJavaScript(`(${extractReaderContent.toString()})()`);
  if (!result || !Array.isArray(result.blocks)) throw new Error('Не удалось прочитать статью');
  return result;
});

ipcMain.handle('webview:register', (event, webContentsId) => {
  const contents = webContents.fromId(webContentsId);
  if (!contents || contents.isDestroyed()) return;

  // A webview guest has its own webContents. Intercept window.open there and
  // ask the embedder to create a Neogara tab instead of a separate OS window.
  contents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        if (!event.sender.isDestroyed()) {
          event.sender.send('webview:open-window', { webContentsId, url: parsed.toString() });
        }
      }
    } catch {
      // Invalid and non-web URLs are denied by returning the handler response.
    }
    return { action: 'deny' };
  });
});

ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('window:close', () => mainWindow?.close());

ipcMain.handle('shell:open-external', async (_event, value) => {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Neogara может открыть только HTTP и HTTPS ссылки');
  }
  await shell.openExternal(url.toString());
});

ipcMain.handle('shell:save-text', async (_event, payload) => {
  if (!payload || typeof payload.filename !== 'string' || typeof payload.content !== 'string') {
    throw new Error('Некорректные данные для сохранения');
  }
  const filename = path.basename(payload.filename).replace(/[^a-zA-Z0-9_.-]/g, '_') || 'neogara-export.txt';
  const result = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(app.getPath('downloads'), filename),
    filters: [{ name: 'Текстовые файлы', extensions: [path.extname(filename).slice(1) || 'txt'] }],
  });
  if (result.canceled || !result.filePath) return false;
  await fs.promises.writeFile(result.filePath, payload.content, 'utf8');
  return true;
});

ipcMain.handle('downloads:open-folder', () => shell.openPath(app.getPath('downloads')));
