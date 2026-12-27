const TOKEN_VARIABLES = ['NEOGARA_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];
const DEFAULT_INITIAL_DELAY = 10_000;
const DEFAULT_CHECK_INTERVAL = 6 * 60 * 60 * 1000;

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

function configureAutoUpdater(autoUpdater, logger, token = '', onState = null) {
  autoUpdater.autoDownload = true;
  // The downloaded NSIS installer is applied on the normal application exit.
  autoUpdater.autoInstallEvent = 'onQuit';
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowInsecureFeed = false;
  // PrivateGitHubProvider resolves assets by API ID, not by a filename in the
  // URL. Its derived blockmap URL is therefore not a release asset URL. Use a
  // full, checksum-verified download instead of requesting a bogus blockmap.
  autoUpdater.disableDifferentialDownload = true;
  autoUpdater.crossOriginHeaders = allowedCrossOriginHeaders;
  // AppUpdater installs its own error listener before this helper runs. Wrap
  // the logger as well as our listener so that listener cannot print a token
  // contained in an error stack or request diagnostic.
  const safeLogger = createRedactingLogger(logger, token);
  autoUpdater.logger = safeLogger;
  autoUpdater.on('error', (error) => {
    safeLogger.error(`Neogara update error: ${redactToken(error, token)}`);
  });
  // The renderer shows an update banner from these states: the user may
  // restart into the new version right away or dismiss the banner until the
  // next launch (the downloaded update still applies on a normal quit).
  autoUpdater.on('update-available', (info) => {
    onState?.({ version: info?.version || '', downloaded: false, canApplyNow: false });
  });
  autoUpdater.on('update-downloaded', (info) => {
    safeLogger.info(`Neogara update ${info?.version || ''} downloaded; it will be installed on exit`);
    onState?.({ version: info?.version || '', downloaded: true, canApplyNow: true });
  });
}

/**
 * Start updates only in a packaged Windows build. Development and smoke-test
 * launches deliberately do not import electron-updater or access the network.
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

  configureAutoUpdater(autoUpdater, logger, token, onState);
  // Override the feed baked into app-update.yml: authenticated private feed
  // when a token is configured, public feed otherwise.
  autoUpdater.setFeedURL?.(githubFeedOptions(token));
  logger.info?.(
    token
      ? 'Neogara automatic updates enabled (authenticated GitHub feed)'
      : 'Neogara automatic updates enabled (public GitHub feed)',
  );
  let checking = false;
  let stopped = false;
  const check = async () => {
    if (checking || stopped) return;
    checking = true;
    try {
      await autoUpdater.checkForUpdatesAndNotify({
        title: 'Neogara',
        body: 'Обновление версии {version} скачано и установится при закрытии Neogara.',
      });
    } catch {
      // The updater's error event above contains the sanitized diagnostic.
    } finally {
      checking = false;
    }
  };
  const scheduleCheck = () => {
    if (stopped) return;
    void check();
  };
  const initialTimer = setTimeoutFn(scheduleCheck, initialDelay);
  const intervalTimer = setIntervalFn(scheduleCheck, checkInterval);
  initialTimer?.unref?.();
  intervalTimer?.unref?.();

  return {
    started: true,
    authenticated: Boolean(token),
    check,
    applyUpdate: () => {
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
  allowedCrossOriginHeaders,
  configureAutoUpdater,
  createRedactingLogger,
  getGithubToken,
  githubFeedOptions,
  redactToken,
  startElectronAutoUpdate,
};
