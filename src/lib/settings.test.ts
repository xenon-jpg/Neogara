import { describe, expect, it } from 'vitest';
import { createDefaultSettings, normalizeHomePageUrl, normalizeSettings } from './settings';
import { DEFAULT_SHORTCUTS } from './shortcuts';

describe('settings normalization', () => {
  it('keeps valid choices and falls back for malformed persisted values', () => {
    const settings = normalizeSettings({
      theme: 'light',
      searchEngine: 'google',
      adBlocker: false,
      adBlockExceptions: ['HTTPS://Example.com/path', 'not a url', 42],
      saveHistory: false,
      restoreTabs: false,
      showBookmarksBar: true,
      openLinksInNewTab: false,
      updatePolicy: 'ask',
      shortcuts: { newTab: 'Cmd+Shift+T' },
      unknown: 'discard me',
    });

    expect(settings).toMatchObject({
      theme: 'light',
      searchEngine: 'google',
      adBlocker: false,
      adBlockExceptions: ['example.com'],
      saveHistory: false,
      restoreTabs: false,
      showBookmarksBar: true,
      openLinksInNewTab: false,
      updatePolicy: 'ask',
    });
    expect(settings.shortcuts.newTab).toBe('ctrl+shift+t');
    expect(settings).not.toHaveProperty('unknown');

    const invalid = normalizeSettings({
      theme: 'sepia',
      searchEngine: 'unknown',
      adBlocker: 'false',
      saveHistory: 'false',
      restoreTabs: 0,
      showBookmarksBar: null,
      openLinksInNewTab: 'yes',
    });
    expect(invalid).toEqual(createDefaultSettings());
  });

  it('keeps valid custom theme colors and discards malformed ones', () => {
    const settings = normalizeSettings({ accentColor: '#FF3B47', surfaceColor: '#abc' });
    expect(settings.accentColor).toBe('#ff3b47');
    expect(settings.surfaceColor).toBe('#aabbcc');

    const invalid = normalizeSettings({ accentColor: 'red', surfaceColor: 42 });
    expect(invalid.accentColor).toBe('');
    expect(invalid.surfaceColor).toBe('');
    expect(createDefaultSettings().accentColor).toBe('');
    expect(createDefaultSettings().surfaceColor).toBe('');
  });

  it('normalizes homepage, zoom, download folder and permission defaults', () => {
    const settings = normalizeSettings({
      showHomeButton: true,
      homePageUrl: 'example.com/start',
      pageZoom: 4,
      downloadFolder: '/tmp/neogara-files',
      defaultPermissions: { camera: 'allow', microphone: 'invalid' },
    });

    expect(settings.showHomeButton).toBe(true);
    expect(settings.homePageUrl).toBe('https://example.com/start');
    expect(settings.pageZoom).toBe(3);
    expect(settings.downloadFolder).toBe('/tmp/neogara-files');
    expect(settings.defaultPermissions.camera).toBe('allow');
    expect(settings.defaultPermissions.microphone).toBe('ask');
    expect(normalizeHomePageUrl('javascript:alert(1)')).toBe('');
    expect(normalizeHomePageUrl('')).toBe('');
  });

  it('rejects modifier-only bindings and resolves duplicate stored bindings', () => {
    const settings = normalizeSettings({
      shortcuts: {
        address: 'ctrl+t',
        newTab: 'ctrl+t',
        search: 'ctrl',
        closeTab: '',
      },
    });

    expect(settings.shortcuts.address).toBe('ctrl+t');
    // The second action cannot keep a duplicate binding. Its default is also
    // occupied, so it is explicitly disabled rather than silently dead.
    expect(settings.shortcuts.newTab).toBe('');
    expect(settings.shortcuts.search).toBe(DEFAULT_SHORTCUTS.search);
    expect(settings.shortcuts.closeTab).toBe('');
  });
});
