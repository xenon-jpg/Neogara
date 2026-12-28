const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;
const STORE_UPDATE_URL = 'https://clients2.google.com/service/update2/crx';
/** Chromium version of the running Electron build (falls back outside it). */
function chromeVersion() {
  return process.versions?.chrome || '124.0.6367.60';
}

function storeUserAgent() {
  const major = chromeVersion().split('.')[0] || '124';
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

const STORE_USER_AGENT = storeUserAgent();

/** Extracts a Chrome extension ID from a raw ID or a Chrome Web Store URL. */
function parseExtensionId(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (EXTENSION_ID_PATTERN.test(value)) return value;
  try {
    const url = new URL(value);
    for (const segment of url.pathname.split('/')) {
      if (EXTENSION_ID_PATTERN.test(segment)) return segment;
    }
    const fromQuery = url.searchParams.get('id');
    if (fromQuery && EXTENSION_ID_PATTERN.test(fromQuery)) return fromQuery;
  } catch {
    // Not a URL: fall through to the regex scan below.
  }
  const match = value.match(/[a-p]{32}/);
  return match ? match[0] : null;
}

function crxDownloadUrl(id) {
  const x = encodeURIComponent(`id=${id}&install&uc`);
  return `${STORE_UPDATE_URL}?response=redirect&prodversion=${chromeVersion()}&x=${x}&acceptformat=crx3,crx2&nack_enabled=false`;
}

/** Returns the ZIP payload of a CRX2/CRX3 package, without its signed header. */
function crxZipPayload(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'Cr24') {
    throw new Error('Загруженный файл не является пакетом CRX');
  }
  const version = buffer.readUInt32LE(4);
  let offset;
  if (version === 3) {
    offset = 12 + buffer.readUInt32LE(8);
  } else if (version === 2) {
    offset = 16 + buffer.readUInt32LE(8) + buffer.readUInt32LE(12);
  } else {
    throw new Error(`Неподдерживаемая версия CRX: ${version}`);
  }
  if (offset >= buffer.length) throw new Error('Повреждённый пакет CRX');
  return buffer.subarray(offset);
}

/**
 * Minimal ZIP extractor for extension packages (stored/deflate entries).
 * Electron's loadExtension accepts only unpacked directories, so the CRX
 * payload must be expanded before loading.
 */
function unzipToDirectory(zip, destination) {
  const resolvedDestination = path.resolve(destination);
  let eocd = -1;
  const minPos = Math.max(0, zip.length - 22 - 0xffff);
  for (let i = zip.length - 22; i >= minPos; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Загруженный пакет не является ZIP-архивом');
  const count = zip.readUInt16LE(eocd + 10);
  let cursor = zip.readUInt32LE(eocd + 16);
  let files = 0;
  for (let entry = 0; entry < count; entry++) {
    if (zip.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Повреждённая структура ZIP');
    const method = zip.readUInt16LE(cursor + 10);
    const compressedSize = zip.readUInt32LE(cursor + 20);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const extraLength = zip.readUInt16LE(cursor + 30);
    const commentLength = zip.readUInt16LE(cursor + 32);
    const localOffset = zip.readUInt32LE(cursor + 42);
    const name = zip.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    if (compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new Error('ZIP64-архивы расширений не поддерживаются');
    }
    const target = path.resolve(resolvedDestination, name);
    if (target !== resolvedDestination && !target.startsWith(resolvedDestination + path.sep)) {
      throw new Error('Пакет расширения содержит небезопасный путь');
    }
    if (zip.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Повреждённая структура ZIP');
    const localNameLength = zip.readUInt16LE(localOffset + 26);
    const localExtraLength = zip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = zip.subarray(dataStart, dataStart + compressedSize);
    if (name.endsWith('/')) {
      fs.mkdirSync(target, { recursive: true });
    } else {
      let content;
      if (method === 0) content = Buffer.from(data);
      else if (method === 8) content = zlib.inflateRawSync(data);
      else throw new Error(`Неподдерживаемый метод сжатия ZIP: ${method}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, content);
      files++;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function extensionsApi(session) {
  if (!session) return null;
  return session.extensions ?? session;
}

function apiGet(api, id) {
  try {
    return api?.getExtension?.(id) ?? api?.getExtensionById?.(id) ?? null;
  } catch {
    return null;
  }
}

function readManifest(directory) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
    return manifest && typeof manifest === 'object' ? manifest : {};
  } catch {
    return {};
  }
}

function localizedName(directory, manifest, fallback) {
  const name = typeof manifest.name === 'string' ? manifest.name : '';
  const match = /^__MSG_(.+)__$/.exec(name);
  if (!match) return name || fallback;
  const locales = [manifest.default_locale, 'en'].filter(Boolean);
  for (const locale of locales) {
    try {
      const messages = JSON.parse(
        fs.readFileSync(path.join(directory, '_locales', locale, 'messages.json'), 'utf8'),
      );
      const message = messages?.[match[1]]?.message;
      if (typeof message === 'string' && message) return message;
    } catch {
      // Try the next locale.
    }
  }
  return fallback;
}

function iconDataUrl(directory, manifest) {
  const icons = manifest?.icons && typeof manifest.icons === 'object' ? manifest.icons : null;
  if (!icons) return undefined;
  const sizes = Object.keys(icons)
    .map((key) => Number(key))
    .filter((value) => Number.isFinite(value) && value > 0)
    .sort((a, b) => a - b);
  const chosen = sizes.filter((size) => size <= 128).pop() ?? sizes[0];
  if (!chosen) return undefined;
  const relative = icons[String(chosen)];
  if (typeof relative !== 'string') return undefined;
  const resolvedDir = path.resolve(directory);
  const file = path.resolve(resolvedDir, relative);
  if (!file.startsWith(resolvedDir + path.sep)) return undefined;
  try {
    const buffer = fs.readFileSync(file);
    if (buffer.length === 0 || buffer.length > 256 * 1024) return undefined;
    const ext = path.extname(relative).toLowerCase();
    const mime =
      ext === '.jpg' || ext === '.jpeg'
        ? 'image/jpeg'
        : ext === '.gif'
          ? 'image/gif'
          : ext === '.svg'
            ? 'image/svg+xml'
            : 'image/png';
    return `data:${mime};base64,${buffer.toString('base64')}`;
  } catch {
    return undefined;
  }
}

/** chrome-extension:// URL of the manifest options page (MV2/MV3), if any. */
function extensionOptionsUrl(id, manifest) {
  let relative = null;
  if (typeof manifest?.options_page === 'string') {
    relative = manifest.options_page;
  } else if (typeof manifest?.options_ui?.page === 'string') {
    relative = manifest.options_ui.page;
  }
  if (!relative) return undefined;
  const clean = relative.replace(/^\/+/, '');
  if (!clean) return undefined;
  try {
    const encoded = clean.split('/').map((segment) => encodeURIComponent(decodeURIComponent(segment))).join('/');
    return `chrome-extension://${id}/${encoded}`;
  } catch {
    return undefined;
  }
}

/** Human-readable permission strings from a manifest, for confirm dialogs. */
function manifestPermissions(manifest) {
  const result = [];
  if (Array.isArray(manifest?.permissions)) {
    for (const permission of manifest.permissions) {
      if (typeof permission === 'string' && permission) result.push(permission);
    }
  }
  if (Array.isArray(manifest?.host_permissions)) {
    for (const pattern of manifest.host_permissions) {
      if (typeof pattern === 'string' && pattern) result.push(`Доступ к сайтам: ${pattern}`);
    }
  }
  return result;
}

function createExtensionManager({ extensionsDir, sessions = [], fetchImpl, logger = console, onChange = null } = {}) {
  const statePath = path.join(extensionsDir, 'state.json');

  function readState() {
    try {
      const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeState(state) {
    fs.mkdirSync(extensionsDir, { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
  }

  function notifyChanged() {
    try {
      onChange?.();
    } catch {
      // A broken listener must not fail the extension operation itself.
    }
  }

  function extensionDir(id) {
    return path.join(extensionsDir, id);
  }

  function describe(id, state) {
    const dir = extensionDir(id);
    const manifest = readManifest(dir);
    return {
      id,
      name: localizedName(dir, manifest, id),
      version: typeof manifest.version === 'string' ? manifest.version : '',
      enabled: state[id]?.enabled !== false,
      loaded: sessions.some((session) => Boolean(apiGet(extensionsApi(session), id))),
      icon: iconDataUrl(dir, manifest),
      optionsUrl: extensionOptionsUrl(id, manifest),
    };
  }

  function list() {
    if (!fs.existsSync(extensionsDir)) return [];
    const state = readState();
    return fs
      .readdirSync(extensionsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && EXTENSION_ID_PATTERN.test(entry.name))
      .map((entry) => describe(entry.name, state))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async function applyLoad(id) {
    const dir = extensionDir(id);
    let loaded = null;
    let lastError = null;
    for (const session of sessions) {
      const api = extensionsApi(session);
      if (!api || typeof api.loadExtension !== 'function') continue;
      try {
        loaded = apiGet(api, id) ?? (await api.loadExtension(dir));
      } catch (error) {
        lastError = error;
      }
    }
    return { loaded, error: lastError };
  }

  function applyUnload(id) {
    for (const session of sessions) {
      const api = extensionsApi(session);
      try {
        if (typeof api?.removeExtension === 'function') api.removeExtension(id);
        else if (typeof api?.unloadExtension === 'function') api.unloadExtension(id);
      } catch {
        // Already unloaded in this session.
      }
    }
  }

  async function loadEnabledOnStartup() {
    const state = readState();
    for (const item of list()) {
      if (!item.enabled) continue;
      const { loaded, error } = await applyLoad(item.id);
      if (!loaded && error) {
        logger.warn?.(`Neogara: could not load extension ${item.id}`, error);
      }
    }
  }

  async function install(input, options = {}) {
    const enableAfterInstall = options?.enableAfterInstall !== false;
    const id = parseExtensionId(input);
    if (!id) return { ok: false, error: 'Не удалось определить ID расширения по ссылке' };
    const dir = extensionDir(id);
    const state = readState();
    if (fs.existsSync(path.join(dir, 'manifest.json'))) {
      state[id] = { enabled: enableAfterInstall };
      writeState(state);
      if (!enableAfterInstall) {
        applyUnload(id);
        notifyChanged();
        return {
          ok: true,
          extension: describe(id, state),
          permissions: manifestPermissions(readManifest(dir)),
          needsConfirmation: true,
        };
      }
      const { loaded, error } = await applyLoad(id);
      const extension = describe(id, state);
      if (!loaded && sessions.length > 0 && error) {
        state[id] = { enabled: false };
        writeState(state);
        notifyChanged();
        return { ok: false, error: `Не удалось загрузить расширение: ${error.message}`, extension: describe(id, state) };
      }
      notifyChanged();
      return { ok: true, extension };
    }

    const doFetch = fetchImpl ?? globalThis.fetch;
    if (typeof doFetch !== 'function') return { ok: false, error: 'Сеть недоступна в main-процессе' };
    fs.mkdirSync(extensionsDir, { recursive: true });
    let response;
    try {
      response = await doFetch(crxDownloadUrl(id), {
        headers: { 'User-Agent': STORE_USER_AGENT },
        redirect: 'follow',
      });
    } catch (error) {
      return { ok: false, error: `Не удалось скачать расширение: ${error.message}` };
    }
    if (!response.ok) {
      return { ok: false, error: `Chrome Web Store вернул HTTP ${response.status}` };
    }
    const temporaryDir = path.join(extensionsDir, `.install-${id}-${Date.now()}`);
    try {
      const payload = crxZipPayload(Buffer.from(await response.arrayBuffer()));
      fs.mkdirSync(temporaryDir, { recursive: true });
      unzipToDirectory(payload, temporaryDir);
      if (!fs.existsSync(path.join(temporaryDir, 'manifest.json'))) {
        return { ok: false, error: 'В загруженном пакете нет manifest.json' };
      }
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(temporaryDir, dir);
    } catch (error) {
      return { ok: false, error: error.message };
    } finally {
      fs.rmSync(temporaryDir, { recursive: true, force: true });
    }

    state[id] = { enabled: enableAfterInstall };
    writeState(state);
    if (!enableAfterInstall) {
      applyUnload(id);
      notifyChanged();
      return {
        ok: true,
        extension: describe(id, state),
        permissions: manifestPermissions(readManifest(dir)),
        needsConfirmation: true,
      };
    }
    const { loaded, error } = await applyLoad(id);
    if (!loaded && sessions.length > 0 && error) {
      state[id] = { enabled: false };
      writeState(state);
      notifyChanged();
      return { ok: false, error: `Расширение скачано, но не загружено: ${error.message}`, extension: describe(id, state) };
    }
    notifyChanged();
    return { ok: true, extension: describe(id, state) };
  }

  async function setEnabled(id, enabled) {
    if (typeof id !== 'string' || !EXTENSION_ID_PATTERN.test(id)) {
      return { ok: false, error: 'Некорректный ID расширения' };
    }
    const dir = extensionDir(id);
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) {
      return { ok: false, error: 'Расширение не установлено' };
    }
    const state = readState();
    state[id] = { enabled: Boolean(enabled) };
    writeState(state);
    if (enabled) {
      const { loaded, error } = await applyLoad(id);
      if (!loaded && sessions.length > 0 && error) {
        state[id] = { enabled: false };
        writeState(state);
        notifyChanged();
        return { ok: false, error: `Не удалось загрузить расширение: ${error.message}`, extension: describe(id, state) };
      }
    } else {
      applyUnload(id);
    }
    notifyChanged();
    return { ok: true, extension: describe(id, state) };
  }

  function remove(id) {
    if (typeof id !== 'string' || !EXTENSION_ID_PATTERN.test(id)) {
      return { ok: false, error: 'Некорректный ID расширения' };
    }
    applyUnload(id);
    fs.rmSync(extensionDir(id), { recursive: true, force: true });
    const state = readState();
    delete state[id];
    writeState(state);
    notifyChanged();
    return { ok: true };
  }

  return { list, install, setEnabled, remove, loadEnabledOnStartup };
}

module.exports = {
  EXTENSION_ID_PATTERN,
  extensionOptionsUrl,
  STORE_UPDATE_URL,
  createExtensionManager,
  crxDownloadUrl,
  crxZipPayload,
  manifestPermissions,
  parseExtensionId,
  unzipToDirectory,
};
