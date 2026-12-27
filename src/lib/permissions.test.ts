import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PERMISSION_DEFAULTS,
  hostnameMatches,
  normalizeAdBlockExceptions,
  normalizePermissionDefaults,
  normalizeSitePermissions,
  siteHostname,
} from './permissions';

describe('site permissions', () => {
  it('normalizes hosts and permission choices', () => {
    expect(normalizeSitePermissions({ 'https://Example.com/path': { camera: 'allow', microphone: 'invalid' } })).toEqual({ 'example.com': { camera: 'allow' } });
    expect(siteHostname('https://example.com/a')).toBe('example.com');
  });

  it('supports global defaults and keeps site rules independent', () => {
    const defaults = normalizePermissionDefaults({ camera: 'allow', clipboardWrite: 'deny', unknown: 'allow' });
    expect(defaults.camera).toBe('allow');
    expect(defaults.clipboardWrite).toBe('deny');
    expect(defaults.microphone).toBe('ask');
    expect(defaults).not.toHaveProperty('unknown');
    expect(normalizeSitePermissions({ 'example.com': { camera: 'inherit', microphone: 'deny' } })).toEqual({
      'example.com': { microphone: 'deny' },
    });
    expect(DEFAULT_PERMISSION_DEFAULTS.camera).toBe('ask');
  });

  it('matches subdomains for blocker exceptions', () => {
    expect(hostnameMatches('docs.example.com', 'example.com')).toBe(true);
    expect(hostnameMatches('notexample.com', 'example.com')).toBe(false);
    expect(normalizeAdBlockExceptions(['https://Example.com/a', 'example.com', 'bad host'])).toEqual(['example.com']);
  });
});
