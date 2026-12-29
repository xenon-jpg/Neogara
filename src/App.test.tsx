import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createTab, loadSettings, loadTabs } from './App';

describe('Neogara renderer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders the start page and browser chrome', () => {
    const html = renderToString(<App />);
    expect(html).toContain('start-page-eye');
    expect(html).toContain('start-input-field');
    expect(html).toContain('start-input-icon');
    expect(html).toContain('role="search"');
    expect(html).toContain('placeholder="Поиск или введите адрес"');
    expect(html).toContain('Адресная строка');
    expect(html).not.toContain('Поиск в интернете');
    expect(html).not.toContain('Быстрый доступ');
  });

  it('uses Brave by default and migrates only the legacy Yandex default', () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    const defaults = loadSettings();
    expect(defaults.searchEngine).toBe('brave');
    expect(defaults.adBlocker).toBe(true);
    expect(defaults.adBlockExceptions).toEqual([]);
    expect(defaults.shortcuts.newTab).toBe('ctrl+t');
    expect(defaults.saveHistory).toBe(true);
    expect(defaults.restoreTabs).toBe(true);

    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ searchEngine: 'yandex' }) });
    expect(loadSettings().searchEngine).toBe('brave');

    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ searchEngine: 'yandex', adBlocker: true }) });
    expect(loadSettings().searchEngine).toBe('yandex');
  });

  it('marks incognito tabs and excludes them from persisted tabs', () => {
    const normal = createTab('https://example.com');
    const privateTab = createTab('https://private.example.com', true);
    expect(normal.incognito).toBeUndefined();
    expect(privateTab.incognito).toBe(true);

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === 'neogara.tabs'
        ? JSON.stringify([normal, privateTab])
        : null,
    });
    const restored = loadTabs();
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe(normal.id);
  });

  it('restores pinned tabs and group membership without private tabs', () => {
    const pinned = createTab('https://example.com/', false, { pinned: true, groupId: 'work' });
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'neogara.tabs' ? JSON.stringify([pinned]) : null });
    const restored = loadTabs();
    expect(restored[0]).toMatchObject({ id: pinned.id, pinned: true, groupId: 'work', readingMode: false });
  });
});
