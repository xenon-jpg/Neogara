const TOKEN_VARIABLES = ['NEOGARA_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];
const DEFAULT_INITIAL_DELAY = 10_000;
const DEFAULT_CHECK_INTERVAL = 6 * 60 * 60 * 1000;

/** How automatic updates behave; mirrors Settings.updatePolicy in the UI. */
const UPDATE_POLICIES = ['auto', 'ask', 'manual'];

const GITHUB_OWNER = 'xenon-jpg';
const GITHUB_REPO = 'Neogara';

function getGithubToken(env = process.env) {
  for (const name of TOKEN_VARIABLES) {
    const value = env?.[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/**
 * Feed selection at runtime:
 * - token present  -> private GitHub provider (API asset URLs, authenticated);
 * - no token       -> public GitHub provider (works when the repo is public).
 * The token is passed only in memory to setFeedURL; it is never written to
 * app-update.yml or any other file inside the packaged app.
 */
function githubFeedOptions(token) {
  const base = { provider: 'github', owner: GITHUB_OWNER, repo: GITHUB_REPO };
  return token ? { ...base, private: true, token } : { ...base, private: false };
}

/**
 * electron-updater 7 requires an explicit policy for cross-origin requests.
 * The private GitHub provider uses api.github.com for both the release API and
 * asset API URLs. Never forward the token to a CDN or any other origin.
 */
function allowedCrossOriginHeaders(headerNames, hop) {
  if (hop?.to?.origin !== 'https://api.github.com') return [];
  return headerNames.filter((name) => String(name).toLowerCase() === 'authorization');
}

function redactToken(value, token) {
  const message = value instanceof Error ? value.message : String(value);
  return token ? message.split(token).join('[redacted]') : message;
}

function redactLogValue(value, token) {
  if (value instanceof Error) {
    const copy = new Error(redactToken(value.message, token));
    if (value.stack) copy.stack = redactToken(value.stack, token);
    return copy;
  }
  if (typeof value === 'string') return redactToken(value, token);
  if (value != null && typeof value === 'object') {
    try {
      return JSON.parse(redactToken(JSON.stringify(value), token));
    } catch {
      // Circular values and values without a useful JSON representation must
      // not bypass redaction when a logger prints them.
      return redactToken(String(value), token);
    }
  }
  return value;
}

function createRedactingLogger(logger, token) {
  const wrap = (method) => (...args) => {
    logger[method]?.(...args.map((value) => redactLogValue(value, token)));
  };
  const result = {
    info: wrap('info'),
    warn: wrap('warn'),
    error: wrap('error'),
  };
  if (typeof logger.debug === 'function') result.debug = wrap('debug');
  // Preserve the shape expected by loggers such as electron-log. The
  // transports object is not a message and is never logged by us.
  if (logger.transports != null) result.transports = logger.transports;
  return result;
}

/**
 * Deterministic 0-99 bucket for an install id (FNV-1a). The Tauri updater
 * uses the same hash so both shells stage a release identically.
 */
function fnv1aBucket(value) {
  let hash = 0x811c9dc5;
  const text = String(value ?? '');
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % 100;
}

/**
 * Staged rollout schedule shared with the Tauri updater: a fresh release
 * reaches a deterministic slice of installs first and everyone after 48h.
 * Unknown release dates never block an update.
 */
function rolloutPercentFor(releaseTime, now = Date.now()) {
  const released = typeof releaseTime === 'string' ? Date.parse(releaseTime) : releaseTime;
  if (typeof released !== 'number' || !Number.isFinite(released)) return 100;
  const ageHours = (now - released) / 3_600_000;
  if (ageHours < 12) return 20;
  if (ageHours < 24) return 50;
  if (ageHours < 48) return 75;
  return 100;
}

function passesRollout(installId, releaseDate, now = Date.now()) {
  return fnv1aBucket(installId) < rolloutPercentFor(releaseDate, now);
}

/**
 * A stable per-install id used only for the rollout bucket. It is generated
 * once in userData and never leaves the machine. If storage is unavailable,
 * every such install shares one bucket instead of breaking updates.
 */
function resolveInstallId(app, provided) {
  if (provided) return String(provided);
  try {
    const fs = require('node:fs');
    const path = require('node:path');
    const { randomUUID } = require('node:crypto');
    const dir = app?.getPath?.('userData');
    if (dir) {
      const file = path.join(dir, 'neogara-install-id');
      try {
        const existing = fs.readFileSync(file, 'utf8').trim();
        if (existing) return existing;
      } catch {
        // First run (or unreadable file): fall through and create the id.
      }
      const id = randomUUID();
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, `${id}\n`);
      } catch {
        // The in-memory id still stages this session consistently.
      }
      return id;
    }
  } catch {
    // Fall through to the shared fallback id below.
  }
  return 'neogara-install';
}

function configureAutoUpdater(autoUpdater, logger, token = '', onEvent = null) {
  // Downloads are managed by startElectronAutoUpdate (update policy plus
  // staged rollout), so electron-updater must not download on its own.
  autoUpdater.autoDownload = false;
  // The downloaded NSIS installer is applied while the app exits, and the new
  // version relaunches — no banner, no prompts from the updater itself.
  autoUpdater.autoInstallEvent = 'onQuit';
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowInsecureFeed = false;
  // Differential (delta) downloads need the .blockmap asset next to the
  // installer on the public release URL. The private GitHub provider resolves
  // assets by API ID, so its derived blockmap URL is bogus; keep verified
  // full downloads whenever a token selects the private feed.
  autoUpdater.disableDifferentialDownload = Boolean(token);
  autoUpdater.crossOriginHeaders = allowedCrossOriginHeaders;
  // AppUpdater installs its own error listener before this helper runs. Wrap
  // the logger as well as our listener so that listener cannot print a token
  // contained in an error stack or request diagnostic.
  const safeLogger = createRedactingLogger(logger, token);
  autoUpdater.logger = safeLogger;
  // A throwing renderer listener must never take the updater down with it.
  const emit = (event) => {
    try {
      onEvent?.(event);
    } catch {
      // The state callback is a narrow UI bridge; ignore its failures here.
    }
  };
  autoUpdater.on('error', (error) => {
    const message = redactToken(error, token).slice(0, 240);
    safeLogger.error(`Neogara update error: ${message}`);
    emit({ type: 'error', message });
  });
  autoUpdater.on('checking-for-update', () => emit({ type: 'checking' }));
  autoUpdater.on('update-available', (info) => emit({ type: 'available', info }));
  autoUpdater.on('update-not-available', (info) => emit({ type: 'not-available', info }));
  autoUpdater.on('download-progress', (progress) => emit({ type: 'progress', progress }));
  autoUpdater.on('update-downloaded', (info) => {
    safeLogger.info(`Neogara update ${info?.version || ''} downloaded; it will be installed on exit`);
    emit({ type: 'downloaded', info });
  });
}

/**
 * Start updates only in a packaged Windows build. Development and smoke-test
 * launches deliberately do not import electron-updater or access the network.
 *
 * The controller mirrors the big-browser model (Chrome/Firefox/Brave):
 * checks run in the background, a policy decides whether an available update
 * downloads automatically ('auto'), waits for the user ('ask') or is only
 * fetched by an explicit manual check ('manual'), and the downloaded
 * installer applies on quit or immediately via applyUpdate().
 */
async function startElectronAutoUpdate({
  app,
  env = process.env,
  platform = process.platform,
  logger = console,
  autoUpdater: providedUpdater,
  initialDelay = DEFAULT_INITIAL_DELAY,
  checkInterval = DEFAULT_CHECK_INTERVAL,
  onState = null,
  installId: providedInstallId,
  nowFn = Date.now,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  if (!app?.isPackaged) return { started: false, reason: 'development' };
  if (platform !== 'win32') return { started: false, reason: 'unsupported-platform' };

  // A token is optional: with one, updates use the authenticated private
  // GitHub provider; without one, they use the public GitHub provider, which
  // requires the release repository to be public.
  const token = getGithubToken(env);

  // PrivateGitHubProvider reads GH_TOKEN/GITHUB_TOKEN when it creates its
  // client. Keep the resolved token in the main process environment only, so
  // NEOGARA_GITHUB_TOKEN keeps priority over a pre-existing GH_TOKEN.
  if (token && env === process.env) process.env.GH_TOKEN = token;

  let autoUpdater = providedUpdater;
  if (!autoUpdater) {
    try {
      ({ autoUpdater } = await import('electron-updater'));
    } catch (error) {
      logger.error(`Neogara updater could not be loaded: ${redactToken(error, token)}`);
      return { started: false, reason: 'load-error' };
    }
  }

  const installId = resolveInstallId(app, providedInstallId);
  let policy = 'auto';
  let checking = false;
  let stopped = false;
  let manualCheck = false;
  let downloading = false;
  let availableVersion = '';
  let downloadedVersion = '';

  const emitState = (state) => {
    try {
      onState?.(state);
    } catch {
      // A broken window listener must not break the update state machine.
    }
  };
  const safeMessage = (error) => redactToken(error, token).slice(0, 240) || 'Ошибка обновления';

  const startDownload = () => {
    if (downloading || downloadedVersion || !availableVersion) return false;
    if (typeof autoUpdater.downloadUpdate !== 'function') {
      emitState({ status: 'error', message: 'Загрузка обновления недоступна' });
      return false;
    }
    downloading = true;
    emitState({ status: 'downloading', version: availableVersion, percent: 0 });
    let result;
    try {
      result = autoUpdater.downloadUpdate();
    } catch (error) {
      downloading = false;
      emitState({ status: 'error', message: safeMessage(error) });
      return false;
    }
    Promise.resolve(result)
      .catch((error) => {
        emitState({ status: 'error', message: safeMessage(error) });
      })
      .finally(() => {
        downloading = false;
      });
    return true;
  };

  const handleEvent = (event) => {
    if (!event) return;
    if (event.type === 'checking') {
      emitState({ status: 'checking' });
      return;
    }
    if (event.type === 'error') {
      emitState({ status: 'error', message: event.message || 'Ошибка обновления' });
      return;
    }
    if (event.type === 'not-available') {
      emitState({ status: 'uptodate' });
      return;
    }
    if (event.type === 'progress') {
      const raw = Number(event.progress?.percent);
      const percent = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 0;
      emitState({ status: 'downloading', version: downloadedVersion || availableVersion, percent });
      return;
    }
    if (event.type === 'downloaded') {
      downloadedVersion = String(event.info?.version || availableVersion || '');
      emitState({ status: 'downloaded', version: downloadedVersion, downloaded: true });
      return;
    }
    if (event.type === 'available') {
      const version = String(event.info?.version || '');
      if (!version) {
        emitState({ status: 'uptodate' });
        return;
      }
      // Staged rollout: background checks only reach this install once its
      // deterministic bucket falls inside the release-age percentage.
      // An explicit manual check always surfaces the update.
      if (!manualCheck && !passesRollout(installId, event.info?.releaseDate, nowFn())) {
        logger.info?.(`Neogara update ${version} staged rollout: this install is deferred`);
        emitState({ status: 'uptodate' });
        return;
      }
      availableVersion = version;
      if (policy === 'auto' && !manualCheck) {
        startDownload();
        return;
      }
      emitState({ status: 'available', version, downloaded: false });
    }
  };

  configureAutoUpdater(autoUpdater, logger, token, handleEvent);
  // Override the feed baked into app-update.yml: authenticated private feed
  // when a token is configured, public feed otherwise.
  autoUpdater.setFeedURL?.(githubFeedOptions(token));
  logger.info?.(
    token
      ? 'Neogara automatic updates enabled (authenticated GitHub feed)'
      : 'Neogara automatic updates enabled (public GitHub feed)',
  );

  const check = async (manual = false) => {
    if (checking || stopped) return false;
    if (policy === 'manual' && !manual) return false;
    checking = true;
    manualCheck = manual;
    try {
      // No AndNotify: downloads stay invisible (no OS toast); the update
      // installs on quit via autoInstallEvent above.
      await autoUpdater.checkForUpdates();
      return true;
    } catch (error) {
      // The 'error' event above usually reports the same failure; reporting
      // it again is harmless because the renderer deduplicates states.
      emitState({ status: 'error', message: safeMessage(error) });
      return false;
    } finally {
      checking = false;
      manualCheck = false;
    }
  };
  const scheduleCheck = () => {
    if (stopped) return;
    void check(false);
  };
  const initialTimer = setTimeoutFn(scheduleCheck, initialDelay);
  const intervalTimer = setIntervalFn(scheduleCheck, checkInterval);
  initialTimer?.unref?.();
  intervalTimer?.unref?.();

  return {
    started: true,
    authenticated: Boolean(token),
    check,
    // Explicit user action (Settings → О программе): bypasses the 'manual'
    // policy pause and the staged rollout gate.
    checkNow: () => check(true),
    setPolicy: (mode) => {
      if (UPDATE_POLICIES.includes(mode)) policy = mode;
      return policy;
    },
    getPolicy: () => policy,
    // Starts downloading an update that is available in 'ask'/'manual'.
    downloadUpdate: startDownload,
    // Optional manual apply from the menu/banner indicator: restart into the
    // downloaded update right now instead of waiting for the next quit.
    applyUpdate: () => {
      if (!downloadedVersion) return false;
      try {
        autoUpdater.quitAndInstall(false, true);
        return true;
      } catch {
        return false;
      }
    },
    stop: () => {
      stopped = true;
      clearTimeoutFn(initialTimer);
      clearIntervalFn(intervalTimer);
    },
  };
}

module.exports = {
  DEFAULT_CHECK_INTERVAL,
  DEFAULT_INITIAL_DELAY,
  GITHUB_OWNER,
  GITHUB_REPO,
  UPDATE_POLICIES,
  allowedCrossOriginHeaders,
  configureAutoUpdater,
  createRedactingLogger,
  fnv1aBucket,
  getGithubToken,
  githubFeedOptions,
  passesRollout,
  redactToken,
  resolveInstallId,
  rolloutPercentFor,
  startElectronAutoUpdate,
};
