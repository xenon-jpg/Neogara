import type { DefaultPermissionMap, PermissionChoice, SitePermissionKey, SitePermissionMap } from '../types';

export const SITE_PERMISSION_KEYS: SitePermissionKey[] = [
  'camera',
  'microphone',
  'notifications',
  'geolocation',
  'clipboardRead',
  'clipboardWrite',
  'displayCapture',
  'midi',
  'midiSysex',
  'sensors',
  'localFonts',
  'windowManagement',
  'pointerLock',
  'fileSystemAccess',
];

export const SITE_PERMISSION_LABELS: Record<SitePermissionKey, string> = {
  camera: 'Камера',
  microphone: 'Микрофон',
  notifications: 'Уведомления',
  geolocation: 'Геолокация',
  clipboardRead: 'Чтение буфера обмена',
  clipboardWrite: 'Запись в буфер обмена',
  displayCapture: 'Захват экрана',
  midi: 'MIDI-устройства',
  midiSysex: 'Системные сообщения MIDI',
  sensors: 'Датчики движения',
  localFonts: 'Локальные шрифты',
  windowManagement: 'Управление окнами',
  pointerLock: 'Захват указателя',
  fileSystemAccess: 'Доступ к файловой системе',
};

export const SITE_PERMISSION_PROMPTS: Record<SitePermissionKey, string> = {
  camera: 'доступ к камере',
  microphone: 'доступ к микрофону',
  notifications: 'уведомления',
  geolocation: 'геолокацию',
  clipboardRead: 'чтение буфера обмена',
  clipboardWrite: 'запись в буфер обмена',
  displayCapture: 'захват экрана',
  midi: 'доступ к MIDI-устройствам',
  midiSysex: 'системные сообщения MIDI',
  sensors: 'доступ к датчикам',
  localFonts: 'доступ к локальным шрифтам',
  windowManagement: 'управление окнами',
  pointerLock: 'захват указателя',
  fileSystemAccess: 'доступ к файловой системе',
};

export const DEFAULT_PERMISSION_DEFAULTS: DefaultPermissionMap = {
  camera: 'ask',
  microphone: 'ask',
  notifications: 'ask',
  geolocation: 'ask',
  clipboardRead: 'ask',
  clipboardWrite: 'ask',
  displayCapture: 'ask',
  midi: 'ask',
  midiSysex: 'ask',
  sensors: 'ask',
  localFonts: 'ask',
  windowManagement: 'ask',
  pointerLock: 'ask',
  fileSystemAccess: 'ask',
};

export function permissionPromptLabel(permission: string): string {
  return SITE_PERMISSION_PROMPTS[permission as SitePermissionKey] || permission;
}

export const PERMISSION_CHOICE_LABELS: Record<PermissionChoice, string> = {
  ask: 'Спрашивать',
  allow: 'Разрешить',
  deny: 'Запретить',
};

export function siteHostname(value: string | null | undefined): string {
  if (!value) return '';
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isPermissionChoice(value: unknown): value is PermissionChoice {
  return value === 'ask' || value === 'allow' || value === 'deny';
}

export function normalizePermissionDefaults(value: unknown): DefaultPermissionMap {
  const stored = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<Record<SitePermissionKey, unknown>>
    : {};
  const result = { ...DEFAULT_PERMISSION_DEFAULTS };
  for (const key of SITE_PERMISSION_KEYS) {
    if (isPermissionChoice(stored[key])) result[key] = stored[key];
  }
  return result;
}

export function normalizeSitePermissions(value: unknown): SitePermissionMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: SitePermissionMap = {};
  for (const [rawSite, rawRules] of Object.entries(value as Record<string, unknown>)) {
    const site = siteHostname(rawSite.includes('://') ? rawSite : `https://${rawSite}`);
    if (!site || !rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) continue;
    const rules: Partial<Record<SitePermissionKey, PermissionChoice>> = {};
    for (const key of SITE_PERMISSION_KEYS) {
      const choice = (rawRules as Record<string, unknown>)[key];
      if (isPermissionChoice(choice)) rules[key] = choice;
    }
    if (Object.keys(rules).length) result[site] = rules;
  }
  return result;
}

export function normalizeAdBlockExceptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const result = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const candidate = item.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate.includes('://') ? candidate : `https://${candidate}`);
      if (url.hostname) result.add(url.hostname.toLowerCase());
    } catch {
      // Ignore malformed exception entries instead of breaking the blocker.
    }
  }
  return [...result];
}

export function hostnameMatches(hostname: string, allowed: string): boolean {
  const site = hostname.toLowerCase().replace(/^www\./, '');
  const exception = allowed.toLowerCase().replace(/^www\./, '');
  return site === exception || site.endsWith(`.${exception}`);
}
