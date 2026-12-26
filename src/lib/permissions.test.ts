import { describe, expect, it } from 'vitest';
import { hostnameMatches, normalizeAdBlockExceptions, normalizeSitePermissions, siteHostname } from './permissions';

describe('site permissions', () => {
  it('normalizes hosts and permission choices', () => {
    expect(normalizeSitePermissions({ 'https://Example.com/path': { camera: 'allow', microphone: 'invalid' } })).toEqual({ 'example.com': { camera: 'allow' } });
    expect(siteHostname('https://example.com/a')).toBe('example.com');
  });

  it('matches subdomains for blocker exceptions', () => {
    expect(hostnameMatches('docs.example.com', 'example.com')).toBe(true);
    expect(hostnameMatches('notexample.com', 'example.com')).toBe(false);
    expect(normalizeAdBlockExceptions(['https://Example.com/a', 'example.com', 'bad host'])).toEqual(['example.com']);
  });
});
