const { app, BrowserWindow, ipcMain, session, shell, webContents, dialog, Menu, clipboard } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { startElectronAutoUpdate } = require('./updater.cjs');
const { createExtensionManager } = require('./extensions.cjs');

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
let defaultSitePermissions = {};
let downloadFolder = '';
let pageZoom = 1;
const registeredWebviews = new Set();
const contextMenuRegistered = new WeakSet();
const pictureInPictureTemplate = fs.readFileSync(path.join(__dirname, '../scripts/video-pip.js'), 'utf8');
let permissionRendererReady = false;
let autoUpdateController;
let extensionManager;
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

const PERMISSION_KEYS = [
  'camera', 'microphone', 'notifications', 'geolocation', 'clipboardRead', 'clipboardWrite',
  'displayCapture', 'midi', 'midiSysex', 'sensors', 'localFonts',
  'windowManagement', 'pointerLock', 'fileSystemAccess',
];
const PERMISSION_LABELS = {
  camera: 'камеру',
  microphone: 'микрофон',
  notifications: 'уведомления',
  geolocation: 'геолокацию',
  clipboardRead: 'буфер обмена',
  clipboardWrite: 'запись в буфер обмена',
  displayCapture: 'экран',
  midi: 'MIDI-устройства',
  midiSysex: 'системные сообщения MIDI',
  sensors: 'датчики',
  localFonts: 'локальные шрифты',
  windowManagement: 'окна',
  pointerLock: 'указатель',
  fileSystemAccess: 'файловую систему',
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

function downloadsDirectory() {
  return downloadFolder || app.getPath('downloads');
}

/** "report.pdf" -> "report (1).pdf" -> ... so downloads never overwrite. */
function uniqueDownloadPath(folder, filename) {
  const base = path.basename(filename) || 'neogara-download';
  const ext = path.extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  let candidate = path.join(folder, base);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(folder, `${stem} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

function registerDownloadHandler(targetSession, incognito = false) {
  targetSession.on('will-download', (_event, item) => {
    // Electron 45 cancels the item when will-download calls preventDefault().
    // Setting the destination synchronously is enough to suppress the dialog.
    const id = randomUUID();
    const suggested = item.getFilename() || 'neogara-download';
    const destination = uniqueDownloadPath(downloadsDirectory(), suggested);
    try {
      fs.mkdirSync(downloadsDirectory(), { recursive: true });
      item.setSavePath(destination);
    } catch {
      item.cancel();
      sendDownload({
        id,
        type: 'finished',
        url: item.getURL(),
        filename: suggested,
        state: 'interrupted',
        receivedBytes: 0,
        totalBytes: item.getTotalBytes(),
        error: 'Не удалось сохранить файл в выбранной папке',
        ...(incognito ? { incognito: true } : {}),
      });
      return;
    }
    activeDownloads.set(id, { item, incognito });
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

const AD_BLOCK_CACHE_TTL = 24 * 60 * 60 * 1000;

function adBlockerCache(kind = 'primary') {
  return {
    path: path.join(app.getPath('userData'), kind === 'incognito' ? 'brave-adblock-incognito-engine.bin' : 'brave-adblock-engine.bin'),
    // Serve the cache regardless of age: a stale engine beats the 12-domain
    // offline fallback when the lists cannot be refreshed (offline/flaky).
    // Fresh lists are re-downloaded and re-cached on every launch anyway.
    read: async (file) => fs.promises.readFile(file),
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

async function loadAdBlockerFromCache() {
  const primaryCache = adBlockerCache('primary');
  const incognitoCache = adBlockerCache('incognito');
  const [primaryCached, incognitoCached, stat] = await Promise.all([
    primaryCache.read(primaryCache.path),
    incognitoCache.read(incognitoCache.path),
    fs.promises.stat(primaryCache.path),
  ]);
  return {
    primary: ElectronBlocker.deserialize(primaryCached),
    incognito: ElectronBlocker.deserialize(incognitoCached),
    ageMs: Date.now() - stat.mtimeMs,
  };
}

async function fetchFullAdBlocker() {
  const primaryCache = adBlockerCache('primary');
  const incognitoCache = adBlockerCache('incognito');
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

  // A cached engine of any age beats the 12-domain fallback. Only when it
  // is older than the TTL do we re-download the lists (in the background);
  // a failed refresh keeps the stale engine instead of freezing forever.
  let cached = null;
  try {
    cached = await loadAdBlockerFromCache();
  } catch {
    cached = null;
  }
  if (cached) {
    replaceAdBlocker(cached);
    if (cached.ageMs <= AD_BLOCK_CACHE_TTL) return;
  }

  // Download the full lists in the background; the cached engine (any age)
  // or the offline fallback stays active meanwhile, and a failed download
  // never replaces a working engine with nothing.
  void fetchFullAdBlocker()
    .then((fresh) => replaceAdBlocker(fresh))
    .catch((error) => {
      console.warn(
        cached
          ? 'Neogara: ad blocker list refresh failed; keeping the stale cached engine'
          : 'Neogara: full ad blocker lists could not be loaded; using fallback',
        error,
      );
    });
}

function permissionSite(webContentsValue, requestingOrigin, details) {
  const value = details?.securityOrigin || requestingOrigin || details?.requestingUrl || webContentsValue?.getURL?.() || '';
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function permissionKeys(permission, details) {
  if (permission === 'media') {
    const types = Array.isArray(details?.mediaTypes)
      ? details.mediaTypes
      : details?.mediaType ? [details.mediaType] : [];
    const keys = [];
    if (!types.length || types.includes('video')) keys.push('camera');
    if (!types.length || types.includes('audio')) keys.push('microphone');
    return keys;
  }
  const mappings = {
    videoCapture: ['camera'],
    audioCapture: ['microphone'],
    notifications: ['notifications'],
    geolocation: ['geolocation'],
    'geolocation-approximate': ['geolocation'],
    'clipboard-read': ['clipboardRead'],
    'clipboard-sanitized-write': ['clipboardWrite'],
    'deprecated-sync-clipboard-read': ['clipboardRead'],
    'display-capture': ['displayCapture'],
    midi: ['midi'],
    midiSysex: ['midiSysex'],
    sensors: ['sensors'],
    'local-fonts': ['localFonts'],
    'window-management': ['windowManagement'],
    pointerLock: ['pointerLock'],
    fileSystem: ['fileSystemAccess'],
  };
  return mappings[permission] || [];
}

function permissionDecision(permission, details, site, privateSession) {
  // These Chromium capabilities are normally granted without a site-permission
  // prompt. Keep that behavior while unknown sensitive requests fail closed.
  if (['fullscreen', 'automatic-fullscreen', 'mediaKeySystem'].includes(permission)) return 'allow';
  const keys = permissionKeys(permission, details);
  // Unknown permissions must not be silently granted by a handler which only
  // knows about a subset of Chromium's permission names. Ask before allowing.
  if (!keys.length) return 'ask';
  const decisions = keys.map((key) => privateSession
    ? 'ask'
    : (sitePermissions[site]?.[key] || defaultSitePermissions[key] || 'ask'));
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
    // A check must fail closed while an ask/deny decision is pending.
    return decision === 'allow';
  });
  targetSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const requestingOrigin = details?.requestingUrl || details?.securityOrigin || contents?.getURL?.() || '';
    const site = permissionSite(contents, requestingOrigin, details);
    const decision = permissionDecision(permission, details, site, privateSession);
    if (decision === 'allow') {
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
      permission: keys.length === 1 ? keys[0] : keys.length > 1 ? 'media' : permission,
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

function isAllowedMainWindowNavigation(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return true;
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    return Boolean(devServerUrl && url.startsWith(devServerUrl.replace(/\/+$/, '')));
  } catch {
    return false;
  }
}

// Guest webviews must not attach with relaxed preferences or a preload of
// their own choosing: the guest preload is registered on the sessions, and
// isolation stays locked down no matter what attributes a page sets.
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (_attachEvent, webPreferences) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
  });
});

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
  // The embedder UI must never navigate itself to a web page (or anywhere
  // outside the packaged app / dev server): guests live in <webview>s.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedMainWindowNavigation(url)) event.preventDefault();
  });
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
    registeredWebviews.clear();
    permissionRendererReady = false;
    cancelPendingPermissions();
    void clearIncognitoData().catch(() => {});
  });
}

// Report a plain Chrome user agent on web sessions. Electron's default UA
// carries an "Electron/<version>" token, which makes Google sign-in serve
// its "JavaScript is disabled" interstitial (their capability probe refuses
// embedded-looking browsers). The bundled Chromium version keeps the UA
// honest; only the Electron/app tokens are dropped.
function browserUserAgent() {
  const platformToken = {
    win32: 'Windows NT 10.0; Win64; x64',
    darwin: 'Macintosh; Intel Mac OS X 10_15_7',
    linux: 'X11; Linux x86_64',
  }[process.platform] || 'X11; Linux x86_64';
  return `Mozilla/5.0 (${platformToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
}

function applyBrowserUserAgent(target) {
  try {
    target.setUserAgent(browserUserAgent());
  } catch (error) {
    console.warn('Neogara: could not set browser user agent', error);
  }
}

app.whenReady().then(() => {
  app.setName('Neogara');

  // Normal tabs use a persistent session. Incognito tabs use an in-memory
  // partition, so their cookies and site data are isolated from normal tabs.
  browserSession = session.fromPartition('persist:neogara');
  incognitoSession = session.fromPartition('neogara-incognito');
  applyBrowserUserAgent(session.defaultSession);
  applyBrowserUserAgent(browserSession);
  applyBrowserUserAgent(incognitoSession);
  // Register from the main process so the sandboxed embedder preload does not
  // need Node's path/url modules (removed from Electron 45 sandboxes).
  for (const [target, id] of [
    [browserSession, 'neogara-video-pip-normal'],
    [incognitoSession, 'neogara-video-pip-incognito'],
  ]) {
    try {
      target.registerPreloadScript({
        id,
        type: 'frame',
        filePath: path.join(__dirname, 'guest-preload.cjs'),
        matches: ['http://*/*', 'https://*/*'],
      });
    } catch (error) {
      // The direct video API and its explicit result still work without the
      // optional event-forwarding preload; never prevent the shell starting.
      console.warn(`Neogara: could not register guest PiP preload for ${id}`, error);
    }
  }
  registerDownloadHandler(browserSession);
  registerDownloadHandler(incognitoSession, true);
  configurePermissionHandlers(browserSession);
  configurePermissionHandlers(incognitoSession, true);

  // Chrome extensions run only in the persistent tabs session
  // (persist:neogara): the default session hosts Neogara's own UI and must
  // never run extension content scripts, and in-memory incognito sessions
  // cannot load extensions at all. Enabled extensions reload on every boot.
  extensionManager = createExtensionManager({
    extensionsDir: path.join(app.getPath('userData'), 'extensions'),
    sessions: [browserSession],
    logger: console,
    onChange: () => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('extensions:changed');
      }
    },
  });
  void extensionManager.loadEnabledOnStartup().catch((error) => {
    console.warn('Neogara: could not load stored extensions', error);
  });

  void initializeAdBlocker();
  createWindow();
  startElectronAutoUpdate({
    app,
    onState: (info) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('update:state', info);
      }
    },
  }).then((controller) => {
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

function normalizePermissionChoices(value) {
  const clean = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return clean;
  for (const key of PERMISSION_KEYS) {
    if (['ask', 'allow', 'deny'].includes(value[key])) clean[key] = value[key];
  }
  return clean;
}

function normalizePermissionSites(value) {
  const next = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return next;
  for (const [site, rules] of Object.entries(value)) {
    try {
      const hostname = new URL(site.includes('://') ? site : `https://${site}`).hostname.toLowerCase();
      if (!hostname) continue;
      const clean = normalizePermissionChoices(rules);
      if (Object.keys(clean).length) next[hostname] = clean;
    } catch {
      // Ignore malformed permission entries.
    }
  }
  return next;
}

ipcMain.handle('permissions:set', (_event, value) => {
  sitePermissions = normalizePermissionSites(value);
  return sitePermissions;
});

ipcMain.handle('permissions:defaults:set', (_event, value) => {
  const clean = normalizePermissionChoices(value);
  defaultSitePermissions = { ...Object.fromEntries(PERMISSION_KEYS.map((key) => [key, 'ask'])), ...clean };
  return defaultSitePermissions;
});

ipcMain.handle('permissions:capabilities', () => [...PERMISSION_KEYS]);

ipcMain.handle('permissions:ready', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (permissionRendererReady) return true;
  permissionRendererReady = true;
  for (const pending of pendingPermissions.values()) {
    mainWindow.webContents.send('permission:request', pending.payload);
  }
  return true;
});

ipcMain.handle('permissions:respond', (event, id, allowed) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  if (typeof id !== 'string' || typeof allowed !== 'boolean') return false;
  const pending = pendingPermissions.get(id);
  if (!pending) return false;
  pendingPermissions.delete(id);
  pending.callback(allowed);
  return true;
});

ipcMain.handle('incognito:clear', () => clearIncognitoData());

ipcMain.handle('update:apply', () => Boolean(autoUpdateController?.applyUpdate?.()));
ipcMain.handle('update:set-policy', (_event, policy) => {
  autoUpdateController?.setPolicy?.(policy);
  return true;
});
ipcMain.handle('update:check-now', () => {
  void autoUpdateController?.checkNow?.();
  return Boolean(autoUpdateController);
});
ipcMain.handle('update:download', () => Boolean(autoUpdateController?.downloadUpdate?.()));

ipcMain.handle('extensions:open-options', async (event, id) => {
  if (!extensionManager || !mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    return { ok: false, error: 'Окно настроек расширения недоступно' };
  }
  const url = extensionManager.getOptionsUrl(id);
  if (!url) return { ok: false, error: 'У этого расширения нет доступной страницы настроек' };

  const optionsWindow = new BrowserWindow({
    parent: mainWindow,
    width: 1040,
    height: 760,
    minWidth: 640,
    minHeight: 480,
    show: false,
    backgroundColor: '#17191d',
    title: 'Настройки расширения',
    webPreferences: {
      partition: 'persist:neogara',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  optionsWindow.once('ready-to-show', () => optionsWindow.show());
  optionsWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('http://') || target.startsWith('https://')) {
      void shell.openExternal(target);
    }
    return { action: 'deny' };
  });
  try {
    await optionsWindow.loadURL(url);
    return { ok: true };
  } catch (error) {
    if (!optionsWindow.isDestroyed()) optionsWindow.destroy();
    console.warn('Neogara: failed to open extension options', error);
    return { ok: false, error: 'Не удалось открыть настройки расширения' };
  }
});

ipcMain.handle('extensions:list', async () => (extensionManager ? extensionManager.list() : []));

ipcMain.handle('extensions:install', async (_event, payload) => {
  if (!extensionManager) return { ok: false, error: 'Расширения недоступны' };
  const input = typeof payload === 'string' ? payload : payload?.input;
  const enableAfterInstall = !(typeof payload === 'object' && payload !== null && payload.enableAfterInstall === false);
  if (typeof input !== 'string' || !input.trim()) return { ok: false, error: 'Вставьте ссылку из Chrome Web Store или ID расширения' };
  return extensionManager.install(input, { enableAfterInstall });
});

ipcMain.handle('extensions:set-enabled', async (_event, payload) => {
  if (!extensionManager) return { ok: false, error: 'Расширения недоступны' };
  if (!payload || typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean') {
    return { ok: false, error: 'Некорректный запрос' };
  }
  return extensionManager.setEnabled(payload.id, payload.enabled);
});

// The guest preload turns the Web Store's disabled "Add to Chrome" button
// into a Neogara install button. Only a registered guest currently showing a
// chromewebstore.google.com page may use these channels.
function isStoreGuestSender(event) {
  let senderUrl = '';
  try {
    senderUrl = event.senderFrame?.url || event.sender?.getURL?.() || '';
  } catch {
    senderUrl = '';
  }
  let hostname = '';
  try {
    hostname = new URL(senderUrl).hostname;
  } catch {
    hostname = '';
  }
  return hostname === 'chromewebstore.google.com' && isRegisteredGuestSender(event);
}

ipcMain.handle('extensions:install-from-store', async (event, payload) => {
  if (!extensionManager) return { ok: false, error: 'Расширения недоступны' };
  if (!isStoreGuestSender(event)) {
    return { ok: false, error: 'Установка доступна только со страницы Chrome Web Store' };
  }
  const input = typeof payload === 'string' ? payload : payload?.input;
  const enableAfterInstall = !(typeof payload === 'object' && payload !== null && payload.enableAfterInstall === false);
  if (typeof input !== 'string' || !input.trim()) return { ok: false, error: 'Некорректный ID расширения' };
  return extensionManager.install(input, { enableAfterInstall });
});

ipcMain.handle('extensions:set-enabled-from-store', async (event, payload) => {
  if (!extensionManager) return { ok: false, error: 'Расширения недоступны' };
  if (!isStoreGuestSender(event)) {
    return { ok: false, error: 'Действие доступно только со страницы Chrome Web Store' };
  }
  if (!payload || typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean') {
    return { ok: false, error: 'Некорректный запрос' };
  }
  return extensionManager.setEnabled(payload.id, payload.enabled);
});

ipcMain.handle('extensions:remove-from-store', async (event, id) => {
  if (!extensionManager) return { ok: false, error: 'Расширения недоступны' };
  if (!isStoreGuestSender(event)) {
    return { ok: false, error: 'Действие доступно только со страницы Chrome Web Store' };
  }
  if (typeof id !== 'string') return { ok: false, error: 'Некорректный ID расширения' };
  return extensionManager.remove(id);
});

ipcMain.handle('extensions:remove', async (_event, id) => {
  if (!extensionManager) return { ok: false, error: 'Расширения недоступны' };
  if (typeof id !== 'string') return { ok: false, error: 'Некорректный ID расширения' };
  return extensionManager.remove(id);
});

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

function normalizedWebUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname ? url.toString() : null;
  } catch {
    return null;
  }
}

function sendOpenWindow(contentsId, value, forceNewTab = false) {
  if (!registeredWebviews.has(contentsId) || !mainWindow || mainWindow.isDestroyed()) return false;
  const url = normalizedWebUrl(value);
  if (!url) return false;
  mainWindow.webContents.send('webview:open-window', {
    webContentsId: contentsId,
    url,
    ...(forceNewTab ? { forceNewTab: true } : {}),
  });
  return true;
}

function sendPipState(contentsId, active, error) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('neogara:pip-state', {
    webContentsId: contentsId,
    active,
    ...(error ? { error } : {}),
  });
}

async function togglePip(target, request = null) {
  // The optional lexical parameter lets a context-menu action select the exact
  // video without changing the page or adding a global marker. With no request
  // the helper retains its normal playing/largest-video selection.
  const script = `((neogaraPipTarget) => (${pictureInPictureTemplate}))(${request ? JSON.stringify(request) : 'null'})`;
  const result = await target.executeJavaScript(script, true);
  if (!result || typeof result.ok !== 'boolean' || typeof result.active !== 'boolean') {
    throw new Error('Не удалось получить результат picture-in-picture');
  }
  if (!result.ok) throw new Error(result.error || 'Не удалось изменить picture-in-picture');
  return { active: result.active };
}

async function runContextPip(contents, frame, details) {
  if (contents.isDestroyed() || !registeredWebviews.has(contents.id)) return;
  try {
    if (!frameIsUsable(frame) || typeof frame.executeJavaScript !== 'function') {
      throw new Error('Frame с видео больше недоступен');
    }
    const request = {
      source: typeof details.srcURL === 'string' ? details.srcURL : '',
      x: Number.isFinite(details.x) ? details.x : null,
      y: Number.isFinite(details.y) ? details.y : null,
    };
    const hasTarget = Boolean(request.source || (request.x !== null && request.y !== null));
    const result = await togglePip(frame, hasTarget ? request : null);
    sendPipState(contents.id, result.active);
  } catch (error) {
    sendPipState(contents.id, false, error instanceof Error ? error.message : 'Не удалось изменить picture-in-picture');
  }
}

function frameIsUsable(frame) {
  return Boolean(frame && (typeof frame.isDestroyed !== 'function' || !frame.isDestroyed()));
}

function runFrameVideoAction(contents, details, action) {
  const frame = details.frame;
  if (!frameIsUsable(frame) || typeof frame.executeJavaScript !== 'function') return;
  const source = typeof details.srcURL === 'string' ? details.srcURL : '';
  const x = Number.isFinite(details.x) ? details.x : -1;
  const y = Number.isFinite(details.y) ? details.y : -1;
  // Run in the frame which owned the context-menu event. This is important for
  // videos in iframes and avoids guessing a video from the top-level document.
  const script = `(() => {
    const source = ${JSON.stringify(source)};
    const x = ${JSON.stringify(x)};
    const y = ${JSON.stringify(y)};
    const action = ${JSON.stringify(action)};
    const videos = [];
    const visited = new Set();
    const scan = (root) => {
      if (!root || visited.has(root)) return;
      visited.add(root);
      for (const video of root.querySelectorAll('video')) videos.push(video);
      for (const element of root.querySelectorAll('*')) {
        if (element.shadowRoot) scan(element.shadowRoot);
      }
    };
    scan(document);
    const matches = (video) => !source || video.currentSrc === source || video.src === source;
    const atPoint = (video) => {
      const rect = video.getBoundingClientRect();
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    const video = videos.find((candidate) => atPoint(candidate) && matches(candidate))
      || (!source ? videos.find(atPoint) : null)
      || videos.find(matches);
    if (!video) return false;
    if (action === 'loop') video.loop = !video.loop;
    if (action === 'controls') video.controls = true;
    return true;
  })()`;
  void frame.executeJavaScript(script, true).catch(() => {
    // The frame may have navigated between the context-menu event and click.
  });
}

function showGuestContextMenu(contents, params) {
  if (!mainWindow || mainWindow.isDestroyed() || contents.isDestroyed() || !registeredWebviews.has(contents.id)) return false;
  const details = params || {};
  const linkUrl = normalizedWebUrl(details.linkURL);
  const mediaUrl = normalizedWebUrl(details.srcURL);
  const copyMediaUrl = typeof details.srcURL === 'string' && details.srcURL ? details.srcURL : null;
  const isVideo = details.mediaType === 'video';
  const frame = details.frame;
  const canFrame = frameIsUsable(frame);
  const canEvaluate = canFrame && typeof frame.executeJavaScript === 'function';
  const mediaFlags = details.mediaFlags || {};
  const template = [];

  if (isVideo) {
    template.push(
      {
        label: 'Loop',
        type: 'checkbox',
        checked: Boolean(mediaFlags.isLooping),
        enabled: canEvaluate && mediaFlags.canLoop !== false,
        click: () => runFrameVideoAction(contents, details, 'loop'),
      },
      {
        label: 'Show all controls',
        enabled: canEvaluate && mediaFlags.canToggleControls !== false,
        click: () => runFrameVideoAction(contents, details, 'controls'),
      },
      { type: 'separator' },
      { label: 'Open video in new tab', enabled: Boolean(mediaUrl), click: () => sendOpenWindow(contents.id, mediaUrl, true) },
      {
        label: 'Save video frame as…',
        enabled: canFrame && typeof frame.saveVideoFrameAs === 'function',
        click: () => frame.saveVideoFrameAs(details.x, details.y),
      },
      {
        label: 'Save video…',
        enabled: Boolean(mediaUrl) && mediaFlags.canSave !== false,
        click: () => {
          const target = canFrame && typeof frame.downloadURL === 'function' ? frame : contents;
          target.downloadURL(mediaUrl);
        },
      },
      {
        label: 'Copy video frame',
        enabled: canFrame && typeof frame.copyVideoFrameAt === 'function',
        click: () => frame.copyVideoFrameAt(details.x, details.y),
      },
      { label: 'Copy video address', enabled: Boolean(copyMediaUrl), click: () => clipboard.writeText(copyMediaUrl) },
      {
        label: 'Picture in picture',
        enabled: canEvaluate && mediaFlags.canShowPictureInPicture !== false,
        click: () => { void runContextPip(contents, frame, details); },
      },
      // Casting needs a platform-specific receiver integration; do not pretend
      // that opening another webview is Cast.
      { label: 'Cast…', enabled: false },
    );
  } else if (linkUrl) {
    template.push(
      { label: 'Open link in new tab', click: () => sendOpenWindow(contents.id, linkUrl, true) },
      { label: 'Copy link address', click: () => clipboard.writeText(linkUrl) },
    );
  }
  if (!template.length) return false;
  const inspectTarget = canFrame && typeof frame.inspectElement === 'function' ? frame : contents;
  if (typeof inspectTarget.inspectElement === 'function' && Number.isFinite(details.x) && Number.isFinite(details.y)) {
    template.push({ type: 'separator' }, { label: 'Inspect', click: () => inspectTarget.inspectElement(details.x, details.y) });
  }
  Menu.buildFromTemplate(template).popup({ window: mainWindow });
  return true;
}

function registerGuestInteractions(contents) {
  if (contextMenuRegistered.has(contents)) return;
  contextMenuRegistered.add(contents);
  contents.on('context-menu', (event, params) => {
    if (showGuestContextMenu(contents, params)) event.preventDefault();
  });
}

ipcMain.handle('webview:reader', async (_event, webContentsId) => {
  const contents = webContents.fromId(webContentsId);
  if (!contents || contents.isDestroyed()) throw new Error('Вкладка уже закрыта');
  const result = await contents.executeJavaScript(`(${extractReaderContent.toString()})()`);
  if (!result || !Array.isArray(result.blocks)) throw new Error('Не удалось прочитать статью');
  return result;
});

ipcMain.handle('webview:picture-in-picture', async (event, webContentsId) => {
  // Only the embedder may ask a registered guest to toggle PiP. In particular,
  // do not execute this script in Neogara's own privileged renderer.
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error('Picture-in-picture доступно только из главного окна Neogara');
  }
  if (typeof webContentsId !== 'number' || !registeredWebviews.has(webContentsId)) {
    throw new Error('Вкладка еще не готова для picture-in-picture');
  }
  const contents = webContents.fromId(webContentsId);
  if (!contents || contents.isDestroyed()) throw new Error('Вкладка уже закрыта');
  return togglePip(contents);
});

function isMainRenderer(event) {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
}

function isRegisteredGuestSender(event) {
  if (!event.sender || (typeof event.sender.isDestroyed === 'function' && event.sender.isDestroyed())) return false;
  return registeredWebviews.has(event.sender.id)
    && typeof event.sender.getType === 'function'
    && event.sender.getType() === 'webview';
}

function isFocusedGuestSender(event) {
  if (!isRegisteredGuestSender(event)) return false;
  // A registered but background webview must not be able to toggle the main
  // window by synthesizing an IPC message. Real keyboard input is focused in
  // exactly one guest WebContents. Prefer the sender's own focus state because
  // some Electron versions report the embedder from the static lookup.
  if (typeof event.sender.isFocused === 'function' && event.sender.isFocused()) return true;
  return typeof webContents.getFocusedWebContents === 'function'
    && webContents.getFocusedWebContents() === event.sender;
}

function toggleMainWindowFullscreen() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.setFullScreen(!mainWindow.isFullScreen());
}

ipcMain.on('neogara:pip-state', (event, payload) => {
  const contentsId = event.sender.id;
  // Guest preloads can send state events, but only registered webview guests
  // may update Neogara's toolbar. Never forward events from the embedder.
  if (!isRegisteredGuestSender(event) || !payload || typeof payload.active !== 'boolean') return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('neogara:pip-state', { webContentsId: contentsId, active: payload.active });
});

ipcMain.on('neogara:zoom-wheel', (event, payload) => {
  if (!isRegisteredGuestSender(event) || !payload || !Number.isFinite(payload.deltaY)) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('neogara:zoom-wheel', { webContentsId: event.sender.id, deltaY: payload.deltaY });
});

ipcMain.on('neogara:open-link', (event, payload) => {
  if (!isRegisteredGuestSender(event) || !payload) return;
  sendOpenWindow(event.sender.id, payload.url, true);
});

ipcMain.on('neogara:fullscreen', (event) => {
  if (isFocusedGuestSender(event)) toggleMainWindowFullscreen();
});

ipcMain.handle('webview:register', (event, webContentsId) => {
  if (!isMainRenderer(event)) return;
  const contents = webContents.fromId(webContentsId);
  if (!contents || contents.isDestroyed()) return;
  registeredWebviews.add(webContentsId);
  registerGuestInteractions(contents);
  contents.setZoomMode('isolated');
  contents.setZoomFactor(pageZoom);
  contents.once('destroyed', () => {
    registeredWebviews.delete(webContentsId);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('neogara:pip-state', { webContentsId, active: false });
    }
  });

  // A webview guest has its own webContents. Intercept window.open there and
  // ask the embedder to create a Neogara tab instead of a separate OS window.
  contents.setWindowOpenHandler(({ url }) => {
    sendOpenWindow(webContentsId, url);
    return { action: 'deny' };
  });
});

// Probes for idle-tab suspension. Main-renderer only; failures fail safe
// (audio/form checks report "busy" so the tab is never suspended blindly).
ipcMain.handle('webview:audio-playing', (event, webContentsId) => {
  if (!isMainRenderer(event)) return false;
  try {
    const contents = webContents.fromId(Number(webContentsId));
    return Boolean(contents && !contents.isDestroyed() && contents.isAudioPlaying?.());
  } catch {
    return false;
  }
});

ipcMain.handle('webview:has-form-input', async (event, webContentsId) => {
  if (!isMainRenderer(event)) return false;
  let contents;
  try {
    contents = webContents.fromId(Number(webContentsId));
  } catch {
    return false;
  }
  if (!contents || contents.isDestroyed()) return false;
  try {
    return Boolean(await contents.executeJavaScript(`(() => {
      const fields = document.querySelectorAll('input, textarea, select, [contenteditable="true"]');
      for (const field of fields) {
        if (field.type === 'hidden' || field.disabled || field.readOnly) continue;
        const value = 'value' in field ? field.value : field.textContent;
        if (value && String(value).trim()) return true;
      }
      return false;
    })()`, true));
  } catch {
    return true;
  }
});

ipcMain.handle('webview:scroll-position', async (event, webContentsId) => {
  if (!isMainRenderer(event)) return null;
  let contents;
  try {
    contents = webContents.fromId(Number(webContentsId));
  } catch {
    return null;
  }
  if (!contents || contents.isDestroyed()) return null;
  try {
    const position = await contents.executeJavaScript('({ x: window.scrollX, y: window.scrollY })', true);
    return position && Number.isFinite(position.x) && Number.isFinite(position.y)
      ? { x: position.x, y: position.y }
      : null;
  } catch {
    return null;
  }
});

ipcMain.handle('window:minimize', () => mainWindow?.minimize());
ipcMain.handle('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.handle('window:toggle-fullscreen', (event) => {
  if (isMainRenderer(event)) toggleMainWindowFullscreen();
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

ipcMain.handle('page-zoom:set', (_event, value) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.5 || value > 3) {
    throw new Error('Масштаб должен быть от 50% до 300%');
  }
  pageZoom = value;
  for (const id of registeredWebviews) {
    const contents = webContents.fromId(id);
    if (!contents || contents.isDestroyed()) {
      registeredWebviews.delete(id);
      continue;
    }
    contents.setZoomMode('isolated');
    contents.setZoomFactor(value);
  }
});

ipcMain.handle('downloads:set-folder', (_event, value) => {
  if (value === '') {
    downloadFolder = '';
    return downloadsDirectory();
  }
  if (typeof value !== 'string' || !value.trim()) throw new Error('Некорректная папка загрузок');
  const directory = path.resolve(value);
  const stat = fs.statSync(directory);
  if (!stat.isDirectory()) throw new Error('Выбранный путь не является папкой');
  downloadFolder = directory;
  return downloadFolder;
});

ipcMain.handle('downloads:choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    defaultPath: downloadsDirectory(),
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled || !result.filePaths[0] ? null : result.filePaths[0];
});

ipcMain.handle('browsing-data:clear', async () => {
  if (!browserSession) return;
  await Promise.all([
    browserSession.clearStorageData({
      storages: ['cookies', 'filesystem', 'indexdb', 'localstorage', 'shadercache', 'serviceworkers', 'cachestorage'],
    }),
    browserSession.clearCache(),
    browserSession.clearAuthCache(),
  ]);
});

ipcMain.handle('downloads:open-folder', async () => {
  fs.mkdirSync(downloadsDirectory(), { recursive: true });
  const result = await shell.openPath(downloadsDirectory());
  if (result) throw new Error(result);
});
