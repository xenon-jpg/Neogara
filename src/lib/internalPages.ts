export const SETTINGS_PAGE_URL = 'neogara:';

export type InternalPage = 'settings';

const SETTINGS_ALIASES = new Set([
  'neogara:',
  'neogara://',
  'neogara://settings',
  'neogara//settings',
  'neogara:/settings',
  'neogara/settings',
]);

/** Recognizes Neogara's internal pages without allowing arbitrary protocols. */
export function internalPageFromUrl(value: unknown): InternalPage | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase().replace(/\/+$/, '');
  if (normalized === 'neogara:' || normalized === 'neogara://') return 'settings';
  return SETTINGS_ALIASES.has(normalized) ? 'settings' : undefined;
}

export function isInternalPageUrl(value: unknown): boolean {
  return internalPageFromUrl(value) !== undefined;
}
