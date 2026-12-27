export const SETTINGS_PAGE_URL = 'neogara:';
export const EXTENSIONS_PAGE_URL = 'neogara:extensions';

export type InternalPage = 'settings' | 'extensions';

const SETTINGS_ALIASES = new Set([
  'neogara:',
  'neogara://',
  'neogara://settings',
  'neogara//settings',
  'neogara:/settings',
  'neogara/settings',
]);

const EXTENSIONS_ALIASES = new Set([
  'neogara:extensions',
  'neogara:extension',
  'neogara://extensions',
  'neogara://extension',
  'neogara//extensions',
  'neogara:/extensions',
  'neogara/extensions',
  'neogara/extension',
]);

/** Recognizes Neogara's internal pages without allowing arbitrary protocols. */
export function internalPageFromUrl(value: unknown): InternalPage | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase().replace(/\/+$/, '');
  if (normalized === 'neogara:' || normalized === 'neogara://') return 'settings';
  if (SETTINGS_ALIASES.has(normalized)) return 'settings';
  if (EXTENSIONS_ALIASES.has(normalized)) return 'extensions';
  return undefined;
}

export function internalPageToUrl(page: InternalPage): string {
  return page === 'extensions' ? EXTENSIONS_PAGE_URL : SETTINGS_PAGE_URL;
}

export function isInternalPageUrl(value: unknown): boolean {
  return internalPageFromUrl(value) !== undefined;
}
