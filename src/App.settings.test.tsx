// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App, { loadTabs } from './App';
import { createDefaultSettings } from './lib/settings';
import type { Tab } from './types';

vi.mock('./components/CrimsonEye', () => ({
  default: () => <div data-testid="crimson-eye" />,
}));

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  window.neogara = undefined;
  window.confirm = vi.fn(() => true);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function savedSettings(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem('neogara.settings') || '{}') as Record<string, unknown>;
}

describe('App settings persistence and effects', () => {
  it('normalizes stored settings and applies the saved theme', async () => {
    localStorage.setItem('neogara.settings', JSON.stringify({
      theme: 'light',
      searchEngine: 'google',
      saveHistory: 'false',
      restoreTabs: false,
      showBookmarksBar: true,
      openLinksInNewTab: false,
      shortcuts: { newTab: 'Cmd+Shift+T' },
    }));
    render(<App />);

    await waitFor(() => {
      expect(savedSettings()).toMatchObject({
        theme: 'light',
        searchEngine: 'google',
        saveHistory: true,
        restoreTabs: false,
        showBookmarksBar: true,
        openLinksInNewTab: false,
      });
    });
    expect(savedSettings().shortcuts).toMatchObject({ newTab: 'ctrl+shift+t' });
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('persists and applies homepage, zoom and permission defaults', async () => {
    localStorage.setItem('neogara.settings', JSON.stringify({
      showHomeButton: true,
      homePageUrl: 'example.com',
      pageZoom: 1.5,
      defaultPermissions: { camera: 'allow' },
    }));
    render(<App />);

    await waitFor(() => {
      expect(savedSettings()).toMatchObject({
        showHomeButton: true,
        homePageUrl: 'https://example.com/',
        pageZoom: 1.5,
        defaultPermissions: { camera: 'allow', microphone: 'ask' },
      });
    });
    fireEvent.click(screen.getByRole('button', { name: 'Домашняя страница' }));
    await waitFor(() => expect(document.querySelector('iframe')?.getAttribute('src')).toBe('https://example.com/'));
  });

  it('persists controls changed in the settings panel', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Светлая' }));
    await waitFor(() => expect(savedSettings().theme).toBe('light'));
    expect(document.documentElement.dataset.theme).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: 'Вкладки' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Панель закладок' }));
    await waitFor(() => expect(savedSettings().showBookmarksBar).toBe(true));
  });

  it('uses the selected search engine for a new start-page query', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    fireEvent.change(screen.getByLabelText('Поисковая система'), { target: { value: 'google' } });
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть настройки' }));

    const input = screen.getByRole('textbox', { name: 'Поиск или адрес' });
    fireEvent.change(input, { target: { value: 'neogara test' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      const src = document.querySelector('iframe')?.getAttribute('src') || '';
      expect(src).toContain('https://www.google.com/search?q=neogara%20test');
    });
    expect((screen.getByRole('textbox', { name: 'Адресная строка' }) as HTMLInputElement).value).toBe('neogara test');
  });

  it('resets settings without deleting personal data', async () => {
    localStorage.setItem('neogara.settings', JSON.stringify({ theme: 'light', searchEngine: 'google' }));
    localStorage.setItem('neogara.bookmarks', JSON.stringify([{ id: 'b1', title: 'Example', url: 'https://example.com/' }]));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Данные' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить настройки' }));

    await waitFor(() => expect(savedSettings()).toEqual(createDefaultSettings()));
    expect(JSON.parse(localStorage.getItem('neogara.bookmarks') || '[]')).toHaveLength(1);
  });

  it('records an explicitly loaded iframe URL only once for an unchanged tab URL', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    const tab: Tab = {
      id: 'tab-1',
      title: 'Example',
      url: 'https://example.com/',
      loading: true,
      canGoBack: false,
      canGoForward: false,
      reloadToken: 0,
    };
    localStorage.setItem('neogara.tabs', JSON.stringify([tab]));
    localStorage.setItem('neogara.settings', JSON.stringify({ saveHistory: true, restoreTabs: true }));
    render(<App />);
    const frame = document.querySelector('iframe');
    expect(frame).not.toBeNull();
    fireEvent.load(frame!);

    await waitFor(() => {
      const history = JSON.parse(localStorage.getItem('neogara.history') || '[]') as Array<{ url: string }>;
      expect(history).toHaveLength(1);
      expect(history[0].url).toBe('https://example.com/');
    });
    const firstVisit = (JSON.parse(localStorage.getItem('neogara.history') || '[]') as Array<{ id: string; visitedAt: number }>)[0];
    now.mockReturnValue(20_000);
    fireEvent.load(frame!);
    await waitFor(() => {
      const history = JSON.parse(localStorage.getItem('neogara.history') || '[]') as Array<{ id: string; visitedAt: number }>;
      expect(history[0]).toMatchObject({ id: firstVisit.id, visitedAt: 10_000 });
    });
  });

  it('clears local data and allows the same visit to be recorded again', async () => {
    const tab: Tab = {
      id: 'tab-1',
      title: 'Example',
      url: 'https://example.com/',
      loading: true,
      canGoBack: false,
      canGoForward: false,
      reloadToken: 0,
    };
    localStorage.setItem('neogara.tabs', JSON.stringify([tab]));
    localStorage.setItem('neogara.bookmarks', JSON.stringify([{ id: 'b1', title: 'Example', url: 'https://example.com/' }]));
    localStorage.setItem('neogara.bookmarkFolders', JSON.stringify([{ id: 'f1', name: 'Work', createdAt: 1 }]));
    render(<App />);
    const frame = document.querySelector('iframe')!;
    fireEvent.load(frame);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('neogara.history') || '[]')).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Данные' }));
    fireEvent.click(screen.getByRole('button', { name: 'Очистить историю и закладки' }));
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem('neogara.history') || '[]')).toHaveLength(0);
      expect(JSON.parse(localStorage.getItem('neogara.bookmarks') || '[]')).toHaveLength(0);
      expect(JSON.parse(localStorage.getItem('neogara.bookmarkFolders') || '[]')).toHaveLength(0);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Закрыть настройки' }));
    fireEvent.click(screen.getByRole('button', { name: /Обновить/ }));
    fireEvent.load(document.querySelector('iframe')!);
    await waitFor(() => expect(JSON.parse(localStorage.getItem('neogara.history') || '[]')).toHaveLength(1));
  });

  it('runs the default new-tab shortcut', async () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 't', ctrlKey: true });
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
  });

  it('opens settings as a full internal tab instead of a modal', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    await waitFor(() => expect(document.querySelector('.settings-tab-page')).not.toBeNull());
    expect(document.querySelector('.modal-scrim')).toBeNull();
    expect((screen.getByRole('textbox', { name: 'Адресная строка' }) as HTMLInputElement).value).toBe('neogara:');
    expect(screen.getAllByRole('tab')).toHaveLength(2);

    fireEvent.keyDown(window, { key: ',', ctrlKey: true });
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
  });

  it('leaves the internal settings tab when Home is blank', async () => {
    localStorage.setItem('neogara.settings', JSON.stringify({ showHomeButton: true, homePageUrl: '' }));
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    await waitFor(() => expect(document.querySelector('.settings-tab-page')).not.toBeNull());

    fireEvent.click(screen.getByRole('button', { name: 'Домашняя страница' }));
    await waitFor(() => expect(document.querySelector('.settings-tab-page')).toBeNull());
    expect((screen.getByRole('textbox', { name: 'Адресная строка' }) as HTMLInputElement).value).toBe('');
  });

  it('canonicalizes and migrates restored settings aliases', () => {
    const tab: Tab = {
      id: 'old-settings-tab',
      title: 'Старые настройки',
      url: 'neogara://settings',
      loading: true,
      canGoBack: false,
      canGoForward: false,
      reloadToken: 0,
    };
    for (const alias of ['neogara:', 'neogara://', 'neogara://settings', 'neogara//settings', 'neogara:/settings', 'neogara/settings']) {
      localStorage.setItem('neogara.tabs', JSON.stringify([{ ...tab, url: alias }]));
      const [restored] = loadTabs();
      expect(restored.url).toBe('neogara:');
      expect(restored.internalPage).toBe('settings');
      expect(restored.title).toBe('Настройки');
      expect(restored.loading).toBe(false);
    }
  });

  it('opens downloads from the overflow menu', async () => {
    render(<App />);
    const menuButton = screen.getByRole('button', { name: 'Меню' });
    expect(menuButton.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(menuButton);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: /Загрузки/ }));
    expect(await screen.findByRole('heading', { name: 'Загрузки' })).toBeTruthy();
  });

  it('supports F11 and Ctrl+wheel page zoom', async () => {
    const toggleFullscreen = vi.fn().mockResolvedValue(undefined);
    window.neogara = { nativeWebviews: false, toggleFullscreen } as unknown as NonNullable<Window['neogara']>;
    render(<App />);

    fireEvent.keyDown(window, { key: 'F11' });
    await waitFor(() => expect(toggleFullscreen).toHaveBeenCalledOnce());
    fireEvent.wheel(window, { ctrlKey: true, deltaY: -120 });
    await waitFor(() => expect(savedSettings().pageZoom).toBe(1.1));
    fireEvent.wheel(window, { ctrlKey: true, deltaY: 120 });
    await waitFor(() => expect(savedSettings().pageZoom).toBe(1));
  });
  it('pushes the update policy to the desktop bridge when changed in settings', async () => {
    const setUpdatePolicy = vi.fn(() => Promise.resolve(true));
    window.neogara = {
      setUpdatePolicy,
      onUpdateState: vi.fn(() => () => undefined),
    } as unknown as Window['neogara'];
    render(<App />);
    await waitFor(() => expect(setUpdatePolicy).toHaveBeenCalledWith('auto'));
    fireEvent.click(screen.getByRole('button', { name: 'Меню' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Настройки/ }));
    fireEvent.click(screen.getByRole('button', { name: 'О браузере' }));
    fireEvent.click(screen.getByRole('radio', { name: /Спрашивать перед загрузкой/ }));
    await waitFor(() => expect(setUpdatePolicy).toHaveBeenCalledWith('ask'));
    expect(savedSettings().updatePolicy).toBe('ask');
  });

  it('shows the update banner and snoozes it', async () => {
    let emitState: ((state: { status: string }) => void) | undefined;
    window.neogara = {
      onUpdateState: vi.fn((callback: (state: { status: string }) => void) => {
        emitState = callback;
        return () => undefined;
      }),
      applyUpdate: vi.fn(() => Promise.resolve(true)),
    } as unknown as Window['neogara'];
    render(<App />);
    expect(emitState).toBeDefined();
    act(() => emitState!({ status: 'downloaded', version: '9.9.9', downloaded: true } as { status: string }));
    expect(screen.getByText(/готово к установке/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Позже' }));
    await waitFor(() => expect(screen.queryByText(/готово к установке/)).toBeNull());
    const snooze = JSON.parse(localStorage.getItem('neogara:updateSnooze') || 'null') as { version: string; until: number };
    expect(snooze.version).toBe('9.9.9');
    expect(snooze.until).toBeGreaterThan(Date.now());
  });

});
