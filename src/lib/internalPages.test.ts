import { describe, expect, it } from 'vitest';
import { displayAddress, displayUrl, resolveAddress } from './browser';
import { internalPageFromUrl, isInternalPageUrl, SETTINGS_PAGE_URL } from './internalPages';

describe('Neogara internal pages', () => {
  it('uses the selected canonical address and recognizes safe aliases', () => {
    expect(SETTINGS_PAGE_URL).toBe('neogara:');
    for (const value of ['neogara:', 'neogara://', 'neogara://settings', 'neogara//settings', 'neogara:/settings', 'neogara/settings']) {
      expect(internalPageFromUrl(value)).toBe('settings');
      expect(isInternalPageUrl(value)).toBe(true);
      expect(resolveAddress(value)).toBe('neogara:');
      expect(displayAddress(value)).toBe('neogara:');
      expect(displayUrl(value)).toBe('neogara:');
    }
    expect(internalPageFromUrl('neogara://other')).toBeUndefined();
    expect(internalPageFromUrl('https://example.com/neogara://settings')).toBeUndefined();
    expect(resolveAddress('neogara://other')).toBeNull();
  });
});
