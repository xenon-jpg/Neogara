import type { PermissionChoice, SitePermissionKey, SitePermissionMap } from '../types';

export const SITE_PERMISSION_KEYS: SitePermissionKey[] = ['camera', 'microphone', 'notifications', 'geolocation'];

export const SITE_PERMISSION_LABELS: Record<SitePermissionKey, string> = {
  camera: 'Камера',
  microphone: 'Микрофон',
  notifications: 'Уведомления',
  geolocation: 'Геолокация',
};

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

export function normalizeSitePermissions(value: unknown): SitePermissionMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: SitePermissionMap = {};
  for (const [rawSite, rawRules] of Object.entries(value as Record<string, unknown>)) {
    const site = siteHostname(rawSite.includes('://') ? rawSite : `https://${rawSite}`);
    if (!site || !rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) continue;
    const rules: Partial<Record<SitePermissionKey, PermissionChoice>> = {};
    for (const key of SITE_PERMISSION_KEYS) {
      const choice = (rawRules as Record<string, unknown>)[key];
      if (choice === 'ask' || choice === 'allow' || choice === 'deny') rules[key] = choice;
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
