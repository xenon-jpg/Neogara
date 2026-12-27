import { describe, expect, it } from 'vitest';
import { DEFAULT_SHORTCUTS, findShortcutConflict, matchesShortcut, normalizeShortcut, normalizeShortcutMap, shortcutFromEvent, shortcutLabel } from './shortcuts';

describe('shortcuts', () => {
  it('matches existing desktop and macOS command combinations', () => {
    expect(matchesShortcut({ key: 't', ctrlKey: true }, 'newTab', DEFAULT_SHORTCUTS)).toBe(true);
    expect(matchesShortcut({ key: 'n', metaKey: true, shiftKey: true }, 'incognito', DEFAULT_SHORTCUTS)).toBe(true);
    expect(matchesShortcut({ key: 'F5' }, 'reload', DEFAULT_SHORTCUTS)).toBe(true);
    expect(matchesShortcut({ key: 'ArrowLeft', altKey: true }, 'back', DEFAULT_SHORTCUTS)).toBe(true);
  });

  it('normalizes custom shortcuts and ignores plain letters', () => {
    expect(normalizeShortcut('Cmd+Shift+P')).toBe('ctrl+shift+p');
    expect(shortcutFromEvent({ key: 'p', ctrlKey: true })).toBe('ctrl+p');
    expect(shortcutFromEvent({ key: 'p' })).toBeNull();
    expect(normalizeShortcutMap({ newTab: 'ctrl+alt+t' }).newTab).toBe('ctrl+alt+t');
  });

  it('does not create dead modifier-only or duplicate bindings', () => {
    expect(normalizeShortcut('ctrl')).toBe('');
    expect(normalizeShortcut('ctrl+alt')).toBe('');
    expect(normalizeShortcutMap({ newTab: 'ctrl' }).newTab).toBe(DEFAULT_SHORTCUTS.newTab);
    expect(normalizeShortcutMap({ newTab: '' }).newTab).toBe('');
    expect(matchesShortcut({ key: 't', ctrlKey: true }, 'newTab', { ...DEFAULT_SHORTCUTS, newTab: '' })).toBe(false);
    expect(findShortcutConflict(DEFAULT_SHORTCUTS, 'address', 'ctrl+t')).toBe('newTab');
    expect(findShortcutConflict(DEFAULT_SHORTCUTS, 'newTab', 'ctrl+t')).toBeNull();
    expect(shortcutLabel('')).toBe('Не назначена');
  });
});
