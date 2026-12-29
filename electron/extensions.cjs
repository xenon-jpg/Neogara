const crypto = require('node:crypto');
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

function readProtoVarint(buffer, offset) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buffer.length) {
    const byte = buffer[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7n;
    if (shift > 63n) throw new Error('Некорректный заголовок CRX (varint)');
  }
  if (pos >= buffer.length && buffer[pos - 1] > 0x7f) throw new Error('Некорректный заголовок CRX (varint)');
  return { value: Number(result), next: pos };
}

function parseProtoFields(buffer) {
  const fields = [];
  let pos = 0;
  while (pos < buffer.length) {
    const tag = readProtoVarint(buffer, pos);
    pos = tag.next;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value % 8;
    if (wire === 0) {
      const parsed = readProtoVarint(buffer, pos);
      pos = parsed.next;
      fields.push({ field, wire, value: parsed.value });
    } else if (wire === 2) {
      const length = readProtoVarint(buffer, pos);
      pos = length.next;
      if (pos + length.value > buffer.length) throw new Error('Некорректный заголовок CRX (длина)');
      fields.push({ field, wire, value: buffer.subarray(pos, pos + length.value) });
      pos += length.value;
    } else if (wire === 1) {
      pos += 8;
      fields.push({ field, wire });
    } else if (wire === 5) {
      pos += 4;
      fields.push({ field, wire });
    } else {
      throw new Error(`Неподдерживаемый тип поля в заголовке CRX: ${wire}`);
    }
  }
  return fields;
}

function crxIdFromPublicKey(publicKeyDer) {
  return crypto.createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);
}

function extensionIdFromCrxId(crxId) {
  return [...crxId].map((byte) => String.fromCharCode(0x61 + (byte >> 4)) + String.fromCharCode(0x61 + (byte & 0x0f))).join('');
}

function assertExpectedExtensionId(crxId, expectedId, format) {
  if (!expectedId) return;
  if (extensionIdFromCrxId(crxId) !== expectedId) {
    throw new Error(`${format}: подпись принадлежит другому расширению`);
  }
}

/** Verifies a CRX3 header and returns the offset where the ZIP payload starts. */
function verifyCrx3(buffer, expectedId) {
  const headerLength = buffer.readUInt32LE(8);
  const headerEnd = 12 + headerLength;
  if (headerEnd > buffer.length) throw new Error('Повреждённый пакет CRX3');
  const fields = parseProtoFields(buffer.subarray(12, headerEnd));
  const proofs = [];
  let signedHeaderData = null;
  for (const field of fields) {
    if (field.field === 2 && field.wire === 2) {
      const inner = parseProtoFields(field.value);
      const publicKey = inner.find((entry) => entry.field === 1 && entry.wire === 2)?.value;
      const signature = inner.find((entry) => entry.field === 2 && entry.wire === 2)?.value;
      if (publicKey && signature) {
        proofs.push({ publicKey: Buffer.from(publicKey), signature: Buffer.from(signature) });
      }
    } else if (field.field === 10000 && field.wire === 2) {
      signedHeaderData = Buffer.from(field.value);
    }
  }
  if (proofs.length === 0 || !signedHeaderData) {
    throw new Error('CRX3: пакет не содержит доказательств подписи');
  }
  const crxId = parseProtoFields(signedHeaderData).find((entry) => entry.field === 1 && entry.wire === 2)?.value;
  if (!crxId || crxId.length !== 16) throw new Error('CRX3: некорректные подписанные данные');
  const expectedCrxId = Buffer.from(crxId);
  assertExpectedExtensionId(expectedCrxId, expectedId, 'CRX3');

  // Chromium signs: magic || version || header_length || signed_header_data.
  const signedBytes = Buffer.concat([buffer.subarray(0, 12), signedHeaderData]);
  for (const proof of proofs) {
    if (!crxIdFromPublicKey(proof.publicKey).equals(expectedCrxId)) continue;
    let key;
    try {
      key = crypto.createPublicKey({ key: proof.publicKey, format: 'der', type: 'spki' });
    } catch {
      continue;
    }
    const candidates = [];
    if (key.asymmetricKeyType === 'ec') {
      candidates.push({ dsaEncoding: 'ieee-p1363' });
    } else if (key.asymmetricKeyType === 'rsa') {
      candidates.push(
        { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 },
        { padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_AUTO },
        { padding: crypto.constants.RSA_PKCS1_PADDING },
      );
    }
    for (const options of candidates) {
      try {
        if (crypto.verify('sha256', signedBytes, { key, ...options }, proof.signature)) {
          return headerEnd;
        }
      } catch {
        // Try the next candidate scheme.
      }
    }
  }
  throw new Error('Подпись CRX3 не прошла проверку');
}

/** Verifies a CRX2 header (RSA/SHA-1 over the ZIP) and returns the ZIP offset. */
function verifyCrx2(buffer, expectedId) {
  const publicKeyLength = buffer.readUInt32LE(8);
  const signatureLength = buffer.readUInt32LE(12);
  const signatureStart = 16 + publicKeyLength;
  const zipStart = signatureStart + signatureLength;
  if (zipStart > buffer.length) throw new Error('Повреждённый пакет CRX2');
  const publicKeyDer = Buffer.from(buffer.subarray(16, signatureStart));
  assertExpectedExtensionId(crxIdFromPublicKey(publicKeyDer), expectedId, 'CRX2');
  const key = crypto.createPublicKey({ key: publicKeyDer, format: 'der', type: 'spki' });
  const signature = buffer.subarray(signatureStart, zipStart);
  const verified = crypto.verify(
    'sha1',
    buffer.subarray(zipStart),
    { key, padding: crypto.constants.RSA_PKCS1_PADDING },
    signature,
  );
  if (!verified) throw new Error('Подпись CRX2 не прошла проверку');
  return zipStart;
}

/**
 * Verifies the publisher signature of a CRX2/CRX3 package (and, when given,
 * that it belongs to the expected extension ID), then returns the ZIP payload.
 * Throws when the signature is missing or invalid — callers must not unpack
 * unverified packages.
 */
function crxZipPayload(buffer, expectedId = null) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'Cr24') {
    throw new Error('Загруженный файл не является пакетом CRX');
  }
  const version = buffer.readUInt32LE(4);
  let offset;
  if (version === 3) {
    offset = verifyCrx3(buffer, expectedId);
  } else if (version === 2) {
    offset = verifyCrx2(buffer, expectedId);
  } else {
    throw new Error(`Неподдерживаемая версия CRX: ${version}`);
  }
  if (offset >= buffer.length) throw new Error('Повреждённый пакет CRX');
  return buffer.subarray(offset);
}

/** Extracts codebase/hash from an Omaha updatecheck response, if present. */
function parseStoreUpdateCheck(xml) {
  if (typeof xml !== 'string') return null;
  const tag = xml.match(/<updatecheck\b[^>]*>/i)?.[0];
  if (!tag) return null;
  const attr = (name) => tag.match(new RegExp(`${name}="([^"]*)"`, 'i'))?.[1] ?? null;
  const status = attr('status');
  const codebase = attr('codebase');
  const hash = attr('hash');
  if (!codebase || !hash || (status && status !== 'ok')) return null;
  return { codebase, hash };
}

/**
 * Downloads a CRX from the store. Preferred path is the Omaha XML API,
 * which pins the SHA-256 of the whole CRX file (CRX3 signatures cover the
 * header, not the payload, so the hash is what binds the ZIP bytes to the
 * store's response). A hash mismatch fails closed. When the XML endpoint
 * is unavailable we fall back to the redirect download, which still gets
 * full publisher-signature verification in crxZipPayload.
 */
async function downloadCrx(id, doFetch, logger = console) {
  try {
    const body =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<gupdate xmlns="" protocol="2.0" version="1.3">` +
      `<app appid="${id}"><version>0</version><updatecheck/></app></gupdate>`;
    const response = await doFetch(STORE_UPDATE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/xml', 'User-Agent': storeUserAgent() },
      body,
      redirect: 'follow',
    });
    if (response.ok) {
      const info = parseStoreUpdateCheck(await response.text());
      if (info) {
        const fileResponse = await doFetch(info.codebase, {
          headers: { 'User-Agent': storeUserAgent() },
          redirect: 'follow',
        });
        if (!fileResponse.ok) throw new Error(`HTTP ${fileResponse.status}`);
        const bytes = Buffer.from(await fileResponse.arrayBuffer());
        const actualHash = crypto.createHash('sha256').update(bytes).digest('hex');
        if (actualHash.toLowerCase() !== info.hash.trim().toLowerCase()) {
          throw new Error('Хэш CRX не совпал с хэшем из ответа магазина');
        }
        return bytes;
      }
      logger.warn?.('Neogara: store XML response has no codebase/hash; falling back to redirect download');
    }
  } catch (error) {
    if (error.message?.startsWith('Хэш CRX')) throw error;
    logger.warn?.(`Neogara: store XML download failed (${error.message}); falling back to redirect download`);
  }
  const response = await doFetch(crxDownloadUrl(id), {
    headers: { 'User-Agent': storeUserAgent() },
    redirect: 'follow',
  });
  if (!response.ok) throw new Error(`Chrome Web Store вернул HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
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
    let crxBytes;
    try {
      crxBytes = await downloadCrx(id, doFetch, logger);
    } catch (error) {
      return {
        ok: false,
        error: error.message?.startsWith('Хэш CRX')
          ? error.message
          : `Не удалось скачать расширение: ${error.message}`,
      };
    }
    const temporaryDir = path.join(extensionsDir, `.install-${id}-${Date.now()}`);
    try {
      const payload = crxZipPayload(crxBytes, id);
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

  function getOptionsUrl(id) {
    if (typeof id !== 'string' || !EXTENSION_ID_PATTERN.test(id)) return null;
    const dir = extensionDir(id);
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) return null;
    const state = readState();
    if (state[id]?.enabled === false) return null;
    const manifest = readManifest(dir);
    return extensionOptionsUrl(id, manifest) || null;
  }

  return { list, install, setEnabled, remove, loadEnabledOnStartup, getOptionsUrl };
}

module.exports = {
  EXTENSION_ID_PATTERN,
  extensionOptionsUrl,
  STORE_UPDATE_URL,
  createExtensionManager,
  crxDownloadUrl,
  crxZipPayload,
  downloadCrx,
  manifestPermissions,
  parseStoreUpdateCheck,
  parseExtensionId,
  unzipToDirectory,
};
