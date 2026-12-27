import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const {
  allowedCrossOriginHeaders,
  getGithubToken,
  redactToken,
  startElectronAutoUpdate,
} = require('../../electron/updater.cjs');

describe('Electron automatic updates', () => {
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

  it('does not start in development or without a runtime token', async () => {
    const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
    await expect(startElectronAutoUpdate({ app: { isPackaged: false }, logger })).resolves.toMatchObject({ started: false, reason: 'development' });
    await expect(startElectronAutoUpdate({ app: { isPackaged: true }, platform: 'win32', env: {}, logger })).resolves.toMatchObject({ started: false, reason: 'missing-token' });
    expect(logger.warn).toHaveBeenCalledOnce();
  });

  it('enables automatic download and install on quit without overlapping checks', async () => {
    const listeners = new Map<string, (payload?: unknown) => void>();
    const updater = {
      on: vi.fn((event: string, callback: (payload?: unknown) => void) => listeners.set(event, callback)),
      checkForUpdatesAndNotify: vi.fn().mockResolvedValue(null),
    };
    let scheduled: (() => void) | undefined;
    const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
    const controller = await startElectronAutoUpdate({
      app: { isPackaged: true },
      platform: 'win32',
      env: { NEOGARA_GITHUB_TOKEN: 'test-token' },
      logger,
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
    expect(updater).toMatchObject({ autoDownload: true, autoInstallEvent: 'onQuit', allowDowngrade: false });
    expect(listeners.has('error')).toBe(true);
    await controller.check();
    scheduled?.();
    await Promise.resolve();
    expect(updater.checkForUpdatesAndNotify).toHaveBeenCalledTimes(2);
    controller.stop();
  });
});
