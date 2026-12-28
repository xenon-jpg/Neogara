import type { SearchEngine } from '../types';
import { internalPageFromUrl, internalPageToUrl } from './internalPages';

export const SEARCH_ENGINES: Record<SearchEngine, { label: string; shortLabel: string; base: string }> = {
  yandex: { label: 'Яндекс', shortLabel: 'Я', base: 'https://yandex.ru/search/?text=' },
  google: { label: 'Google', shortLabel: 'G', base: 'https://www.google.com/search?q=' },
  duckduckgo: { label: 'DuckDuckGo', shortLabel: 'D', base: 'https://duckduckgo.com/?q=' },
  brave: { label: 'Brave Search', shortLabel: 'B', base: 'https://search.brave.com/search?q=' },
};

export const QUICK_LINKS = [
  { name: 'GitHub', url: 'https://github.com', mark: 'GH', color: '#a8b3cf' },
  { name: 'YouTube', url: 'https://www.youtube.com', mark: '▶', color: '#ff6b6b' },
  { name: 'Gmail', url: 'https://mail.google.com', mark: 'M', color: '#f6c85f' },
  { name: 'Figma', url: 'https://www.figma.com', mark: 'F', color: '#b79cff' },
  { name: 'Notion', url: 'https://www.notion.so', mark: 'N', color: '#e7e9ee' },
  { name: 'Wikipedia', url: 'https://ru.wikipedia.org', mark: 'W', color: '#8ed8c6' },
] as const;

export function makeId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Turns either a search phrase or a URL into a safe web address. */
export function resolveAddress(input: string, engine: SearchEngine = 'brave'): string | null {
  const value = input.trim();
  if (!value) return null;

  const internalPage = internalPageFromUrl(value);
  if (internalPage) return internalPageToUrl(internalPage);

  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return isWebUrl(url.toString()) ? url.toString() : null;
    } catch {
      return null;
    }
  }

  // Extension pages (options screens) loaded in the same session.
  if (/^chrome-extension:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      return /^[a-p]{32}$/.test(url.hostname) ? url.toString() : null;
    } catch {
      return null;
    }
  }

  // Reject dangerous or non-web protocols, but allow ordinary search phrases
  // which merely contain a colon (for example, "what: is Rust?").
  if (/^(about|file|javascript|data|chrome|edge|firefox|view-source|mailto|tel):/i.test(value)) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return null;

  const looksLikeDomain = /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|([a-z0-9-]+\.)+[a-z]{2,})(?::\d+)?(?:[/?#].*)?$/i.test(value);
  if (looksLikeDomain) {
    try {
      const protocol = /^localhost(?::\d+)?/i.test(value) ? 'http' : 'https';
      const url = new URL(`${protocol}://${value}`);
      return isWebUrl(url.toString()) ? url.toString() : null;
    } catch {
      return null;
    }
  }

  return `${SEARCH_ENGINES[engine].base}${encodeURIComponent(value)}`;
}

/** Keeps the entered phrase visible when a search engine redirects to a result URL. */
export function displayAddress(value: string | null): string {
  if (!value) return '';
  const internalPage = internalPageFromUrl(value);
  if (internalPage) return internalPageToUrl(internalPage);
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = url.pathname.replace(/\/+$/, '');

    for (const { base } of Object.values(SEARCH_ENGINES)) {
      const searchUrl = new URL(base);
      const searchHostname = searchUrl.hostname.toLowerCase().replace(/^www\./, '');
      const searchPathname = searchUrl.pathname.replace(/\/+$/, '');
      if (hostname !== searchHostname || pathname !== searchPathname) continue;

      const parameter = Array.from(searchUrl.searchParams.keys())[0];
      const query = parameter ? url.searchParams.get(parameter) : null;
      if (query !== null) return query;
    }
  } catch {
    // Non-URL input is already in the form the user wants to see.
  }
  return value;
}

export function displayUrl(value: string | null): string {
  if (!value) return '';
  const internalPage = internalPageFromUrl(value);
  if (internalPage) return internalPageToUrl(internalPage);
  try {
    const url = new URL(value);
    return `${url.hostname}${url.pathname === '/' ? '' : url.pathname}${url.search}${url.hash}`;
  } catch {
    return value;
  }
}

export function hostname(value: string | null): string {
  if (!value) return 'Новая вкладка';
  try {
    return new URL(value).hostname.replace(/^www\./, '') || value;
  } catch {
    return value;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const amount = bytes / 1024 ** index;
  return `${amount >= 10 || index === 0 ? amount.toFixed(0) : amount.toFixed(1)} ${units[index]}`;
}

export function formatTime(timestamp: number): string {
  const diff = Date.now() - timestamp;
  if (diff < 60_000) return 'только что';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} мин назад`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} ч назад`;
  return new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(timestamp);
}

export function initials(title: string): string {
  return title.trim().slice(0, 1).toUpperCase() || 'N';
}
