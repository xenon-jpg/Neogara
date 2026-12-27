import { describe, expect, it } from 'vitest';
import { displayAddress, displayUrl, resolveAddress } from './browser';
import {
  EXTENSIONS_PAGE_URL,
  internalPageFromUrl,
  internalPageToUrl,
  isInternalPageUrl,
  SETTINGS_PAGE_URL,
} from './internalPages';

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

  it('routes the extensions page to its own canonical address', () => {
    expect(EXTENSIONS_PAGE_URL).toBe('neogara:extensions');
    expect(internalPageToUrl('extensions')).toBe('neogara:extensions');
    expect(internalPageToUrl('settings')).toBe('neogara:');
    for (const value of [
      'neogara:extensions',
      'neogara:extension',
      'neogara://extensions',
      'neogara://extension',
      'neogara//extensions',
      'neogara:/extensions',
      'neogara/extensions',
      'neogara/extension',
      'NEOGARA:EXTENSIONS',
      'neogara:extensions/',
    ]) {
      expect(internalPageFromUrl(value)).toBe('extensions');
      expect(isInternalPageUrl(value)).toBe(true);
      expect(resolveAddress(value)).toBe('neogara:extensions');
      expect(displayAddress(value)).toBe('neogara:extensions');
      expect(displayUrl(value)).toBe('neogara:extensions');
    }
    expect(internalPageFromUrl('neogara:extensions-extra')).toBeUndefined();
    expect(internalPageFromUrl('https://example.com/neogara:extensions')).toBeUndefined();
  });
});
