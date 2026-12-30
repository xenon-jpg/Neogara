import { SEARCH_ENGINES } from './browser';
import {
  DEFAULT_PERMISSION_DEFAULTS,
  normalizeAdBlockExceptions,
  normalizePermissionDefaults,
} from './permissions';
import { DEFAULT_SHORTCUTS, normalizeShortcutMap } from './shortcuts';
import { normalizeHexColor } from './theme';
import type { Settings, Theme } from '../types';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accentColor: '',
  surfaceColor: '',
  searchEngine: 'brave',
  adBlocker: true,
  adBlockExceptions: [],
  saveHistory: true,
  restoreTabs: true,
  showBookmarksBar: false,
  openLinksInNewTab: true,
  showHomeButton: false,
  homePageUrl: '',
  pageZoom: 1,
  downloadFolder: '',
  defaultPermissions: { ...DEFAULT_PERMISSION_DEFAULTS },
  shortcuts: { ...DEFAULT_SHORTCUTS },
  updatePolicy: 'auto',
};

function updatePolicySetting(value: unknown): Settings['updatePolicy'] {
  return value === 'ask' || value === 'manual' ? value : DEFAULT_SETTINGS.updatePolicy;
}

export function createDefaultSettings(): Settings {
  return {
    ...DEFAULT_SETTINGS,
    adBlockExceptions: [],
    defaultPermissions: { ...DEFAULT_PERMISSION_DEFAULTS },
    shortcuts: { ...DEFAULT_SHORTCUTS },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Accepts only HTTP(S) home pages; an empty value means the start page. */
export function normalizeHomePageUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '';
  try {
    const candidate = value.trim();
    const url = new URL(/^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`);
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) return '';
    return url.toString();
  } catch {
    return '';
  }
}

function pageZoomSetting(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS.pageZoom;
  return Math.round(Math.min(3, Math.max(0.5, value)) * 100) / 100;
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
    accentColor: normalizeHexColor(stored.accentColor) ?? '',
    surfaceColor: normalizeHexColor(stored.surfaceColor) ?? '',
    searchEngine,
    adBlocker: booleanSetting(stored.adBlocker, DEFAULT_SETTINGS.adBlocker),
    adBlockExceptions: normalizeAdBlockExceptions(stored.adBlockExceptions),
    saveHistory: booleanSetting(stored.saveHistory, DEFAULT_SETTINGS.saveHistory),
    restoreTabs: booleanSetting(stored.restoreTabs, DEFAULT_SETTINGS.restoreTabs),
    showBookmarksBar: booleanSetting(stored.showBookmarksBar, DEFAULT_SETTINGS.showBookmarksBar),
    openLinksInNewTab: booleanSetting(stored.openLinksInNewTab, DEFAULT_SETTINGS.openLinksInNewTab),
    showHomeButton: booleanSetting(stored.showHomeButton, DEFAULT_SETTINGS.showHomeButton),
    homePageUrl: normalizeHomePageUrl(stored.homePageUrl),
    pageZoom: pageZoomSetting(stored.pageZoom),
    downloadFolder: typeof stored.downloadFolder === 'string' ? stored.downloadFolder.slice(0, 4096) : '',
    defaultPermissions: normalizePermissionDefaults(stored.defaultPermissions),
    shortcuts: normalizeShortcutMap(stored.shortcuts),
    updatePolicy: updatePolicySetting(stored.updatePolicy),
  };
}
