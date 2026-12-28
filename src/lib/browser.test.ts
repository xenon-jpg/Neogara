import { describe, expect, it } from 'vitest';
import { displayAddress, displayUrl, formatBytes, isWebUrl, resolveAddress } from './browser';

describe('resolveAddress', () => {
  it('keeps complete web URLs', () => {
    expect(resolveAddress('https://example.com/docs')).toBe('https://example.com/docs');
  });

  it('adds HTTPS to domains', () => {
    expect(resolveAddress('github.com')).toBe('https://github.com/');
    expect(resolveAddress('localhost:3000')).toBe('http://localhost:3000/');
  });

  it('keeps valid chrome-extension pages and rejects malformed ones', () => {
    const id = 'abcdefghijklmnopabcdefghijklmnop';
    expect(resolveAddress(`chrome-extension://${id}/options.html`)).toBe(`chrome-extension://${id}/options.html`);
    expect(resolveAddress('chrome-extension://not-an-id/options.html')).toBeNull();
    expect(resolveAddress('chrome://extensions')).toBeNull();
  });

  it('turns phrases into searches with the selected engine', () => {
    expect(resolveAddress('как работает rust', 'google')).toBe(`https://www.google.com/search?q=${encodeURIComponent('как работает rust')}`);
  });

  it('uses Brave Search when no engine is selected', () => {
    expect(resolveAddress('как работает rust')).toBe(`https://search.brave.com/search?q=${encodeURIComponent('как работает rust')}`);
  });

  it('supports local IP addresses and ordinary colon-containing searches', () => {
    expect(resolveAddress('127.0.0.1:8080')).toBe('https://127.0.0.1:8080/');
    expect(resolveAddress('what: is Rust?', 'yandex')).toBe(`https://yandex.ru/search/?text=${encodeURIComponent('what: is Rust?')}`);
  });

  it('rejects empty and unsupported protocol input', () => {
    expect(resolveAddress('   ')).toBeNull();
    expect(resolveAddress('file:///etc/passwd')).toBeNull();
    expect(resolveAddress('javascript:alert(1)')).toBeNull();
  });
});

describe('displayAddress', () => {
  it('shows the original query instead of a Brave search redirect', () => {
    const query = 'как работает rust';
    const searchUrl = resolveAddress(query)!;
    expect(displayAddress(searchUrl)).toBe(query);
    expect(displayAddress(`${searchUrl}&conversation=09f8202db941c9c8a8589ae199726c3faf43`)).toBe(query);
  });

  it('decodes search parameters without changing ordinary URLs', () => {
    expect(displayAddress('https://www.google.com/search?q=neogara+test')).toBe('neogara test');
    expect(displayAddress('https://example.com/?q=neogara')).toBe('https://example.com/?q=neogara');
  });
});

describe('browser helpers', () => {
  it('only accepts HTTP and HTTPS as web URLs', () => {
    expect(isWebUrl('https://example.com')).toBe(true);
    expect(isWebUrl('file:///tmp/test')).toBe(false);
  });

  it('formats addresses for the toolbar', () => {
    expect(displayUrl('https://example.com/path?q=1')).toBe('example.com/path?q=1');
  });

  it('formats byte counts in Russian', () => {
    expect(formatBytes(1024)).toBe('1.0 КБ');
    expect(formatBytes(0)).toBe('—');
  });
});
