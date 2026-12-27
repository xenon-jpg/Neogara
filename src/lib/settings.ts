import { SEARCH_ENGINES } from './browser';
import { normalizeAdBlockExceptions } from './permissions';
import { DEFAULT_SHORTCUTS, normalizeShortcutMap } from './shortcuts';
import type { Settings, Theme } from '../types';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  searchEngine: 'brave',
  adBlocker: true,
  adBlockExceptions: [],
  saveHistory: true,
  restoreTabs: true,
  showBookmarksBar: false,
  openLinksInNewTab: true,
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

export function createDefaultSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    adBlockExceptions: [],
    shortcuts: { ...DEFAULT_SHORTCUTS },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Reads persisted settings defensively. Unknown or malformed values fall back
 * to a safe default instead of being spread into the live settings object.
 */
export function normalizeSettings(value: unknown): Settings {
  const stored = isRecord(value) ? value : {};
  const theme = stored.theme === 'light' || stored.theme === 'dark' || stored.theme === 'system'
    ? stored.theme as Theme
    : DEFAULT_SETTINGS.theme;
  const searchEngine = typeof stored.searchEngine === 'string'
    && Object.prototype.hasOwnProperty.call(SEARCH_ENGINES, stored.searchEngine)
    ? stored.searchEngine as Settings['searchEngine']
    : DEFAULT_SETTINGS.searchEngine;

  return {
    theme,
    searchEngine,
    adBlocker: booleanSetting(stored.adBlocker, DEFAULT_SETTINGS.adBlocker),
    adBlockExceptions: normalizeAdBlockExceptions(stored.adBlockExceptions),
    saveHistory: booleanSetting(stored.saveHistory, DEFAULT_SETTINGS.saveHistory),
    restoreTabs: booleanSetting(stored.restoreTabs, DEFAULT_SETTINGS.restoreTabs),
    showBookmarksBar: booleanSetting(stored.showBookmarksBar, DEFAULT_SETTINGS.showBookmarksBar),
    openLinksInNewTab: booleanSetting(stored.openLinksInNewTab, DEFAULT_SETTINGS.openLinksInNewTab),
    shortcuts: normalizeShortcutMap(stored.shortcuts),
  };
}
