import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App, { createTab, loadSettings, loadTabs, normalizeHistory } from './App';

describe('Neogara renderer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('renders the start page and browser chrome', () => {
    const html = renderToString(<App />);
    expect(html).toContain('crimson-eye');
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

  it('drops malformed history entries instead of restoring them', () => {
    const good = { id: 'a', title: 'Example', url: 'https://example.com', visitedAt: 1700000000000 };
    const result = normalizeHistory([
      good,
      { id: 'b', title: 'Bad date', url: 'https://b.example', visitedAt: 'yesterday' },
      { id: 'c', url: 'https://c.example', visitedAt: 1700000000000 },
      'not-an-object',
      { title: 'No id', url: 'https://d.example', visitedAt: 1700000000000 },
      { id: 'e', title: 'Zero date', url: 'https://e.example', visitedAt: 0 },
    ]);
    expect(result).toEqual([
      good,
      { id: 'c', title: '', url: 'https://c.example', visitedAt: 1700000000000 },
    ]);
    expect(normalizeHistory({ nope: true })).toEqual([]);
    expect(normalizeHistory(null)).toEqual([]);
  });

  it('restores a saved tab title as the URL when the stored title is not a string', () => {
    const saved = { id: 'tab-1', title: 42, url: 'https://example.com/article', loading: false };
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'neogara.tabs' ? JSON.stringify([saved]) : null });
    expect(loadTabs()[0].title).toBe('https://example.com/article');
  });
});
