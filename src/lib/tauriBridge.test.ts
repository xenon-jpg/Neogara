import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock, listenMock } = vi.hoisted(() => ({ invokeMock: vi.fn(), listenMock: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }));
vi.mock('@tauri-apps/api/event', () => ({ listen: listenMock }));

import { createTauriBridge, installNativeBridge, isTauriRuntime } from './tauriBridge';
import { DEFAULT_PERMISSION_DEFAULTS } from './permissions';

describe('Tauri native bridge', () => {
  beforeEach(() => {
    listenMock.mockResolvedValue(vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    invokeMock.mockReset();
    listenMock.mockReset();
  });

  it('detects Tauri without replacing an existing Electron bridge', () => {
    const existing = { platform: 'electron' };
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, neogara: existing });
    expect(isTauriRuntime()).toBe(true);
    installNativeBridge();
    expect(window.neogara).toBe(existing);
  });

  it('installs a capability-limited bridge in Tauri', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    installNativeBridge();
    expect(window.neogara?.kind).toBe('tauri');
    expect(window.neogara?.nativeWebviews).toBe(true);
    expect(window.neogara?.setAdBlocker).toBeUndefined();
    expect(window.neogara?.togglePictureInPicture).toBeDefined();
    expect(window.neogara?.onPictureInPicture).toBeDefined();
    expect(window.neogara?.clearIncognito).toBeDefined();
  });

  it('uses Rust commands for native window and file operations', async () => {
    invokeMock.mockResolvedValue(true);
    const bridge = createTauriBridge();
    await bridge.minimize();
    await bridge.openExternal('https://example.com/');
    await bridge.saveTextFile('bookmarks.json', '{}');
    expect(invokeMock).toHaveBeenNthCalledWith(1, 'minimize_window');
    expect(invokeMock).toHaveBeenNthCalledWith(2, 'open_external', { url: 'https://example.com/' });
    expect(invokeMock).toHaveBeenNthCalledWith(3, 'save_text_file', { filename: 'bookmarks.json', content: '{}' });
  });

  it('forwards settings, permission capabilities and data cleanup commands', async () => {
    invokeMock.mockResolvedValue(undefined);
    const bridge = createTauriBridge();
    await bridge.setDefaultPermissions?.({ ...DEFAULT_PERMISSION_DEFAULTS });
    await bridge.setPageZoom?.(1.25);
    await bridge.setDownloadFolder?.('/tmp/files');
    await bridge.chooseDownloadFolder?.();
    await bridge.clearBrowsingData?.();
    expect(invokeMock).toHaveBeenCalledWith('set_default_permissions', { permissions: DEFAULT_PERMISSION_DEFAULTS });
    expect(invokeMock).toHaveBeenCalledWith('set_page_zoom', { factor: 1.25 });
    expect(invokeMock).toHaveBeenCalledWith('set_download_folder', { folder: '/tmp/files' });
    expect(invokeMock).toHaveBeenCalledWith('choose_download_folder');
    expect(invokeMock).toHaveBeenCalledWith('clear_browsing_data');
  });

  it('uses the native PiP command and forwards its state events', async () => {
    invokeMock.mockResolvedValue({ active: true });
    const bridge = createTauriBridge();
    const onPip = vi.fn();
    bridge.onPictureInPicture?.(onPip);

    await bridge.togglePictureInPicture?.('tab-1');
    expect(invokeMock).toHaveBeenCalledWith('toggle_browser_picture_in_picture', { label: 'tab-1' });
    const registration = listenMock.mock.calls.find(([name]) => name === 'neogara:pip-state');
    const payload = { webContentsId: 'tab-1', active: true };
    registration?.[1]({ payload });
    expect(onPip).toHaveBeenCalledWith(payload);
  });

  it('creates native child webviews and forwards Rust events', async () => {
    invokeMock.mockResolvedValue(undefined);
    const bridge = createTauriBridge();
    const onTab = vi.fn();
    const removeListener = bridge.onTabEvent?.(onTab);
    const request = {
      label: 'tab-1',
      url: 'https://example.com/',
      x: 0,
      y: 80,
      width: 1200,
      height: 700,
      incognito: false,
      active: true,
    };
    await bridge.createWebview?.(request);
    expect(invokeMock).toHaveBeenCalledWith('create_browser_webview', request);
    const registration = listenMock.mock.calls.find(([name]) => name === 'neogara:tab-event');
    const payload = { webContentsId: 'tab-1', type: 'loaded', url: request.url, canGoBack: true };
    registration?.[1]({ payload });
    expect(onTab).toHaveBeenCalledWith(payload);
    removeListener?.();
  });
});
