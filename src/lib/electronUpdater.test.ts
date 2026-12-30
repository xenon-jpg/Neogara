import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  allowedCrossOriginHeaders,
  configureAutoUpdater,
  fnv1aBucket,
  getGithubToken,
  githubFeedOptions,
  passesRollout,
  redactToken,
  rolloutPercentFor,
  startElectronAutoUpdate,
} = require('../../electron/updater.cjs');

describe('Electron automatic updates', () => {
  const NOW = Date.parse('2026-12-29T12:00:00.000Z');
  const DAY = 86_400_000;

  const makeUpdater = (onCheck?: (listeners: Map<string, (payload?: any) => void>) => void) => {
    const listeners = new Map<string, (payload?: any) => void>();
    const updater: Record<string, any> = {
      on: vi.fn((event: string, callback: (payload?: any) => void) => listeners.set(event, callback)),
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn(async () => {
        onCheck?.(listeners);
        return null;
      }),
      downloadUpdate: vi.fn(async () => null),
      quitAndInstall: vi.fn(),
    };
    return { listeners, updater };
  };

  const startWith = async (updater: Record<string, any>, extra: Record<string, unknown> = {}) => {
    const onState = vi.fn();
    const controller = await startElectronAutoUpdate({
      app: { isPackaged: true, getPath: () => '/nonexistent-neogara-userdata' },
      platform: 'win32',
      env: {},
      logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
      autoUpdater: updater,
      onState,
      installId: 'install-test',
      nowFn: () => NOW,
      setTimeoutFn: () => 1,
      setIntervalFn: () => 2,
      clearTimeoutFn: vi.fn(),
      clearIntervalFn: vi.fn(),
      ...extra,
    });
    return { controller, onState };
  };

  const installIdInBucket = (min: number, max: number) => {
    for (let index = 0; index < 1000; index += 1) {
      const candidate = `rollout-install-${index}`;
      const bucket = fnv1aBucket(candidate);
      if (bucket >= min && bucket < max) return candidate;
    }
    throw new Error('no install id in bucket range');
  };

  it('uses the application token first and ignores blank values', () => {
    expect(getGithubToken({
      NEOGARA_GITHUB_TOKEN: ' app-token ',
      GH_TOKEN: 'github-token',
      GITHUB_TOKEN: 'fallback-token',
    })).toBe('app-token');
    expect(getGithubToken({ NEOGARA_GITHUB_TOKEN: ' ', GH_TOKEN: ' github-token ' })).toBe('github-token');
    expect(getGithubToken({})).toBeNull();
  });

  it('never forwards authorization to a non-GitHub origin', () => {
    const headers = ['Authorization', 'Accept'];
    expect(allowedCrossOriginHeaders(headers, { to: { origin: 'https://api.github.com' } })).toEqual(['Authorization']);
    expect(allowedCrossOriginHeaders(headers, { to: { origin: 'https://release-assets.githubusercontent.com' } })).toEqual([]);
    expect(allowedCrossOriginHeaders(headers, { to: { origin: 'https://example.com' } })).toEqual([]);
  });

  it('redacts credentials from diagnostics', () => {
    expect(redactToken(new Error('failed with secret-token'), 'secret-token')).toBe('failed with [redacted]');
  });

  it('redacts the updater logger as well as its own error listener', () => {
    const updater: Record<string, any> = { on: vi.fn() };
    const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() };
    configureAutoUpdater(updater, logger, 'secret-token');

    // AppUpdater's built-in error listener uses this logger before our listener.
    updater.logger.error('request failed with secret-token');
    expect(logger.error).toHaveBeenCalledWith('request failed with [redacted]');
    expect(updater.disableDifferentialDownload).toBe(true);
  });

  it('uses the real private provider API asset URLs and token headers', async () => {
    const providerModuleUrl = new URL(
      '../../node_modules/electron-updater/dist/providers/PrivateGitHubProvider.js',
      import.meta.url,
    ).href;
    const { PrivateGitHubProvider } = await import(providerModuleUrl);
    const release = {
      tag_name: 'v0.2.0',
      html_url: 'https://github.com/xenon-jpg/Neogara/releases/tag/v0.2.0',
      assets: [
        { name: 'latest.yml', url: 'https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/100' },
        { name: 'Neogara-Setup-0.2.0-x64.exe', url: 'https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/101' },
      ],
    };
    const manifest = `version: 0.2.0\nfiles:\n  - url: Neogara-Setup-0.2.0-x64.exe\n    sha512: abc\n    size: 29\npath: Neogara-Setup-0.2.0-x64.exe\nsha512: abc\n`;
    const requests: { url: string; authorization?: string }[] = [];
    const executor = {
      request: async (options: { protocol: string; hostname: string; path: string; headers?: Record<string, string> }) => {
        const url = `${options.protocol}//${options.hostname}${options.path}`;
        requests.push({ url, authorization: options.headers?.authorization });
        if (options.path.endsWith('/releases/latest')) return JSON.stringify(release);
        if (options.path.endsWith('/100')) return manifest;
        throw new Error(`Unexpected request: ${url}`);
      },
    };
    const provider = new PrivateGitHubProvider(
      { provider: 'github', owner: 'xenon-jpg', repo: 'Neogara', private: true },
      { allowPrerelease: false, channel: null },
      'test-token',
      { executor, crossOriginHeaderPolicy: allowedCrossOriginHeaders, platform: 'win32' },
    );

    const info = await provider.getLatestVersion();
    const [file] = provider.resolveFiles(info);
    expect(info.version).toBe('0.2.0');
    expect(file.url.href).toBe('https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/101');
    expect(requests.map((request) => request.url)).toEqual([
      'https://api.github.com/repos/xenon-jpg/Neogara/releases/latest',
      'https://api.github.com/repos/xenon-jpg/Neogara/releases/assets/100',
    ]);
    expect(requests.every((request) => request.authorization === 'token test-token')).toBe(true);
  });

  it('selects the private feed only when a token is present', () => {
    expect(githubFeedOptions('test-token')).toEqual({
      provider: 'github',
      owner: 'xenon-jpg',
      repo: 'Neogara',
      private: true,
      token: 'test-token',
    });
    expect(githubFeedOptions(null)).toEqual({
      provider: 'github',
      owner: 'xenon-jpg',
      repo: 'Neogara',
      private: false,
    });
  });

  it('does not start in development, but does start without a runtime token (public feed)', async () => {
    const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
    await expect(startElectronAutoUpdate({ app: { isPackaged: false }, logger })).resolves.toMatchObject({ started: false, reason: 'development' });

    const updater = {
      on: vi.fn(),
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn().mockResolvedValue(null),
    };
    const controller = await startElectronAutoUpdate({
      app: { isPackaged: true },
      platform: 'win32',
      env: {},
      logger,
      autoUpdater: updater,
      setTimeoutFn: () => 1,
      setIntervalFn: () => 2,
      clearTimeoutFn: vi.fn(),
      clearIntervalFn: vi.fn(),
    });
    expect(controller).toMatchObject({ started: true, authenticated: false });
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: 'xenon-jpg',
      repo: 'Neogara',
      private: false,
    });
    expect(logger.warn).not.toHaveBeenCalled();
    controller.stop();
  });

  it('installs on quit without overlapping checks and reports the downloaded state', async () => {
    const listeners = new Map<string, (payload?: unknown) => void>();
    const updater = {
      on: vi.fn((event: string, callback: (payload?: unknown) => void) => listeners.set(event, callback)),
      setFeedURL: vi.fn(),
      checkForUpdates: vi.fn().mockResolvedValue(null),
    };
    let scheduled: (() => void) | undefined;
    const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
    const onState = vi.fn();
    const controller = await startElectronAutoUpdate({
      app: { isPackaged: true },
      platform: 'win32',
      env: { NEOGARA_GITHUB_TOKEN: 'test-token' },
      logger,
      onState,
      autoUpdater: updater,
      setTimeoutFn: (callback: () => void) => {
        scheduled = callback;
        return 1;
      },
      setIntervalFn: () => 2,
      clearTimeoutFn: vi.fn(),
      clearIntervalFn: vi.fn(),
    });

    expect(controller.started).toBe(true);
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      provider: 'github',
      owner: 'xenon-jpg',
      repo: 'Neogara',
      private: true,
      token: 'test-token',
    });
    expect(updater).toMatchObject({ autoDownload: false, autoInstallEvent: 'onQuit', allowDowngrade: false, disableDifferentialDownload: true });
    expect(listeners.has('error')).toBe(true);
    await controller.check();
    scheduled?.();
    await Promise.resolve();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    listeners.get('update-downloaded')?.({ version: '9.9.9' });
    expect(onState).toHaveBeenCalledWith({ status: 'downloaded', version: '9.9.9', downloaded: true });
    controller.stop();
  });

  it('stages rollouts by release age with a deterministic bucket', () => {
    expect(rolloutPercentFor(undefined, NOW)).toBe(100);
    expect(rolloutPercentFor('not-a-date', NOW)).toBe(100);
    expect(rolloutPercentFor(new Date(NOW).toISOString(), NOW)).toBe(20);
    expect(rolloutPercentFor(new Date(NOW - 13 * 3_600_000).toISOString(), NOW)).toBe(50);
    expect(rolloutPercentFor(new Date(NOW - 30 * 3_600_000).toISOString(), NOW)).toBe(75);
    expect(rolloutPercentFor(new Date(NOW - 3 * DAY).toISOString(), NOW)).toBe(100);
    const bucket = fnv1aBucket('some-install');
    expect(bucket).toBe(fnv1aBucket('some-install'));
    expect(bucket).toBeLessThan(100);
    expect(passesRollout('some-install', undefined, NOW)).toBe(true);
    expect(passesRollout('some-install', new Date(NOW).toISOString(), NOW)).toBe(bucket < 20);
  });

  it('asks before downloading in ask policy, then downloads and applies on request', async () => {
    const { listeners, updater } = makeUpdater((current) =>
      current.get('update-available')?.({ version: '1.2.3', releaseDate: new Date(NOW - 3 * DAY).toISOString() }),
    );
    const { controller, onState } = await startWith(updater);
    controller.setPolicy('ask');
    await controller.check();
    expect(onState).toHaveBeenCalledWith({ status: 'available', version: '1.2.3', downloaded: false });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();

    expect(controller.downloadUpdate()).toBe(true);
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    listeners.get('download-progress')?.({ percent: 42.4 });
    expect(onState).toHaveBeenCalledWith({ status: 'downloading', version: '1.2.3', percent: 42 });
    listeners.get('update-downloaded')?.({ version: '1.2.3' });
    expect(onState).toHaveBeenCalledWith({ status: 'downloaded', version: '1.2.3', downloaded: true });
    expect(controller.applyUpdate()).toBe(true);
    expect(updater.quitAndInstall).toHaveBeenCalledWith(false, true);
    controller.stop();
  });

  it('downloads automatically in auto policy when the rollout bucket passes', async () => {
    const { updater } = makeUpdater((current) =>
      current.get('update-available')?.({ version: '1.2.3', releaseDate: new Date(NOW).toISOString() }),
    );
    const { controller } = await startWith(updater, { installId: installIdInBucket(0, 20) });
    await controller.check();
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('defers fresh releases outside the rollout bucket, but manual checks bypass it', async () => {
    const { updater } = makeUpdater((current) =>
      current.get('update-available')?.({ version: '1.2.3', releaseDate: new Date(NOW).toISOString() }),
    );
    const { controller, onState } = await startWith(updater, { installId: installIdInBucket(20, 100) });
    await controller.check();
    expect(onState).toHaveBeenCalledWith({ status: 'uptodate' });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();

    await controller.checkNow();
    expect(onState).toHaveBeenCalledWith({ status: 'available', version: '1.2.3', downloaded: false });
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
    controller.stop();
  });

  it('skips scheduled checks in manual policy but allows manual ones', async () => {
    const { updater } = makeUpdater();
    const { controller } = await startWith(updater);
    controller.setPolicy('manual');
    await expect(controller.check()).resolves.toBe(false);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    await controller.checkNow();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    controller.stop();
  });

  it('enables differential downloads only on the public feed', async () => {
    const { updater } = makeUpdater();
    const { controller } = await startWith(updater);
    expect(updater.disableDifferentialDownload).toBe(false);
    controller.stop();
  });

  it('broadcasts redacted errors to the renderer state', async () => {
    const { listeners, updater } = makeUpdater();
    const { controller, onState } = await startWith(updater, { env: { NEOGARA_GITHUB_TOKEN: 'secret-token' } });
    listeners.get('error')?.(new Error('boom secret-token'));
    expect(onState).toHaveBeenCalledWith({ status: 'error', message: 'boom [redacted]' });
    controller.stop();
  });
});
