import type { ShortcutAction, ShortcutMap } from '../types';

export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  'address',
  'search',
  'newTab',
  'incognito',
  'closeTab',
  'bookmark',
  'history',
  'settings',
  'tabSearch',
  'nextTab',
  'previousTab',
  'reload',
  'back',
  'forward',
];

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  address: 'Адресная строка',
  search: 'Поиск',
  newTab: 'Новая вкладка',
  incognito: 'Инкогнито',
  closeTab: 'Закрыть вкладку',
  bookmark: 'Добавить закладку',
  history: 'История',
  settings: 'Настройки',
  tabSearch: 'Поиск по вкладкам',
  nextTab: 'Следующая вкладка',
  previousTab: 'Предыдущая вкладка',
  reload: 'Обновить страницу',
  back: 'Назад',
  forward: 'Вперёд',
};

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  address: 'ctrl+l',
  search: 'ctrl+k',
  newTab: 'ctrl+t',
  incognito: 'ctrl+shift+n',
  closeTab: 'ctrl+w',
  bookmark: 'ctrl+d',
  history: 'ctrl+h',
  settings: 'ctrl+,',
  tabSearch: 'ctrl+shift+a',
  nextTab: 'ctrl+tab',
  previousTab: 'ctrl+shift+tab',
  reload: 'f5',
  back: 'alt+arrowleft',
  forward: 'alt+arrowright',
};

export interface ShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}

function normalizeKey(key: string): string {
  const value = key.trim().toLowerCase();
  if (value === ' ' || value === 'spacebar') return 'space';
  if (value === 'esc') return 'escape';
  if (value === 'left') return 'arrowleft';
  if (value === 'right') return 'arrowright';
  if (value === 'up') return 'arrowup';
  if (value === 'down') return 'arrowdown';
  if (value === '+') return 'plus';
  return value;
}

/** Normalizes stored and captured shortcuts to one comparable representation. */
export function normalizeShortcut(value: string): string {
  const parts = value.trim().toLowerCase().split('+').map((part) => part.trim()).filter(Boolean);
  const modifiers = new Set(parts.filter((part) => ['ctrl', 'control', 'cmd', 'command', 'meta', 'alt', 'shift'].includes(part)));
  const result: string[] = [];
  if (modifiers.has('ctrl') || modifiers.has('control') || modifiers.has('cmd') || modifiers.has('command') || modifiers.has('meta')) result.push('ctrl');
  if (modifiers.has('alt')) result.push('alt');
  if (modifiers.has('shift')) result.push('shift');
  const key = parts.find((part) => !['ctrl', 'control', 'cmd', 'command', 'meta', 'alt', 'shift'].includes(part));
  if (key) result.push(normalizeKey(key));
  return result.join('+');
}

export function shortcutFromEvent(event: ShortcutEvent): string | null {
  const key = normalizeKey(event.key);
  if (!key || ['control', 'ctrl', 'meta', 'cmd', 'command', 'alt', 'shift'].includes(key)) return null;
  const command = Boolean(event.ctrlKey || event.metaKey);
  const hasModifier = command || Boolean(event.altKey) || Boolean(event.shiftKey);
  // Plain letter shortcuts make typing in page inputs unpredictable.
  if (!hasModifier && !/^f(?:[1-9]|1[0-2])$/.test(key)) return null;
  return normalizeShortcut([
    ...(command ? ['ctrl'] : []),
    ...(event.altKey ? ['alt'] : []),
    ...(event.shiftKey ? ['shift'] : []),
    key,
  ].join('+'));
}

export function matchesShortcut(event: ShortcutEvent, action: ShortcutAction, shortcuts: ShortcutMap): boolean {
  const expected = normalizeShortcut(shortcuts[action] || DEFAULT_SHORTCUTS[action]);
  return Boolean(expected) && shortcutFromEvent(event) === expected;
}

export function shortcutLabel(value: string): string {
  return normalizeShortcut(value).split('+').map((part) => {
    if (part === 'ctrl') return 'Ctrl / ⌘';
    if (part === 'alt') return 'Alt';
    if (part === 'shift') return 'Shift';
    if (part.startsWith('arrow')) return ({ arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓' } as Record<string, string>)[part] || part;
    if (part === 'space') return 'Space';
    if (part.length === 1) return part.toUpperCase();
    return part.length > 1 && part.startsWith('f') ? part.toUpperCase() : part;
  }).join(' + ');
}

export function normalizeShortcutMap(value: unknown): ShortcutMap {
  const stored = value && typeof value === 'object' ? value as Partial<Record<ShortcutAction, unknown>> : {};
  const result = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) {
    if (typeof stored[action] !== 'string') continue;
    const normalized = normalizeShortcut(stored[action]);
    if (normalized) result[action] = normalized;
  }
  return result;
}
