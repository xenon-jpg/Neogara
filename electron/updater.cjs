const TOKEN_VARIABLES = ['NEOGARA_GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'];
const DEFAULT_INITIAL_DELAY = 10_000;
const DEFAULT_CHECK_INTERVAL = 6 * 60 * 60 * 1000;

function getGithubToken(env = process.env) {
  for (const name of TOKEN_VARIABLES) {
    const value = env?.[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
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

function configureAutoUpdater(autoUpdater, logger, token = '') {
  autoUpdater.autoDownload = true;
  // The downloaded NSIS installer is applied on the normal application exit.
  autoUpdater.autoInstallEvent = 'onQuit';
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowInsecureFeed = false;
  autoUpdater.crossOriginHeaders = allowedCrossOriginHeaders;
  autoUpdater.on('error', (error) => {
    logger.error(`Neogara update error: ${redactToken(error, token)}`);
  });
  autoUpdater.on('update-downloaded', (info) => {
    logger.info(`Neogara update ${info?.version || ''} downloaded; it will be installed on exit`);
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
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
} = {}) {
  if (!app?.isPackaged) return { started: false, reason: 'development' };
  if (platform !== 'win32') return { started: false, reason: 'unsupported-platform' };

  const token = getGithubToken(env);
  if (!token) {
    logger.warn('Neogara automatic updates are disabled: set NEOGARA_GITHUB_TOKEN (or GH_TOKEN/GITHUB_TOKEN) for the desktop process');
    return { started: false, reason: 'missing-token' };
  }

  // PrivateGitHubProvider reads GH_TOKEN/GITHUB_TOKEN when it creates its
  // client. Keep the token in the main process environment only.
  if (env === process.env) process.env.GH_TOKEN = token;

  let autoUpdater = providedUpdater;
  if (!autoUpdater) {
    try {
      ({ autoUpdater } = await import('electron-updater'));
    } catch (error) {
      logger.error(`Neogara updater could not be loaded: ${redactToken(error, token)}`);
      return { started: false, reason: 'load-error' };
    }
  }

  configureAutoUpdater(autoUpdater, logger, token);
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
    check,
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
  allowedCrossOriginHeaders,
  configureAutoUpdater,
  getGithubToken,
  redactToken,
  startElectronAutoUpdate,
};
