import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bookmark as BookmarkIcon,
  Check,
  Download,
  ExternalLink,
  EyeOff,
  Globe2,
  History,
  Home,
  Lock,
  Minus,
  MoreHorizontal,
  Pin,
  PictureInPicture2,
  Plus,
  Puzzle,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Square,
  Star,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import packageJson from '../package.json';
import StartPage from './components/StartPage';
import { BookmarksPanel, DownloadsPanel, HistoryPanel, SettingsPanel } from './components/Panels';
import PermissionsPanel from './components/PermissionsPanel';
import ExtensionsPanel, { ExtensionsPopup } from './components/ExtensionsPanel';
import ReaderView from './components/ReaderView';
import TabContextMenu from './components/TabContextMenu';
import TabSearch from './components/TabSearch';
import {
  mergeBookmarkImport,
  normalizeBookmarkFolders,
  normalizeBookmarks,
  parseBookmarkImport,
  serializeBookmarks,
  serializeBookmarksHtml,
} from './lib/bookmarks';
import { mergePasswordImport, normalizePasswords, parsePasswordCsv, serializePasswordsCsv, type PasswordDraft } from './lib/passwords';
import {
  displayAddress,
  hostname,
  isWebUrl,
  makeId,
  resolveAddress,
} from './lib/browser';
import {
  EXTENSIONS_PAGE_URL,
  internalPageFromUrl,
  internalPageToUrl,
  isInternalPageUrl,
  SETTINGS_PAGE_URL,
} from './lib/internalPages';
import {
  SITE_PERMISSION_KEYS,
  normalizeSitePermissions,
  permissionPromptLabel,
} from './lib/permissions';
import { createDefaultSettings, normalizeHomePageUrl, normalizeSettings } from './lib/settings';
import { themeCssVariables } from './lib/theme';
import { SHORTCUT_ACTIONS, matchesShortcut, shortcutLabel } from './lib/shortcuts';
import { mergeTabPatch, normalizeTabGroups, orderTabs } from './lib/tabs';
import { TauriWebviewHandle } from './lib/tauriWebview';
import type {
  Bookmark,
  BookmarkFolder,
  DownloadEntry,
  HistoryEntry,
  NativeWebviewBounds,
  NeogaraDownloadEvent,
  NeogaraOpenWindowEvent,
  NeogaraPictureInPictureEvent,
  NeogaraTabEvent,
  NeogaraViewId,
  Panel,
  PermissionChoice,
  ReaderContent,
  Settings,
  SitePermissionKey,
  SitePermissionMap,
  Tab,
  UpdateCheckLogEntry,
  UpdateHistoryEntry,
  UpdateState,
  TabGroup,
} from './types';
import type { PasswordEntry } from './types';

const WebViewTag = 'webview' as unknown as React.ElementType;

type NativeWebviewKind = 'electron' | 'tauri';

function nativeWebviewKind(): NativeWebviewKind | null {
  if (typeof window === 'undefined') return null;
  const bridge = window.neogara;
  if (!bridge || bridge.nativeWebviews === false) return null;
  if (bridge.kind === 'tauri') return 'tauri';
  // Older Electron preloads did not have a kind field; retain compatibility.
  return 'electron';
}

function isDesktop(): boolean {
  return nativeWebviewKind() !== null;
}

const LAST_SEEN_VERSION_KEY = 'neogara:lastSeenVersion';
const UPDATE_HISTORY_KEY = 'neogara:updateHistory';
const UPDATE_CHECK_LOG_KEY = 'neogara:updateCheckLog';
const UPDATE_SNOOZE_KEY = 'neogara:updateSnooze';

interface UpdateSnooze {
  version: string;
  until: number;
}

function loadUpdateHistory(): UpdateHistoryEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(UPDATE_HISTORY_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is UpdateHistoryEntry => Boolean(entry) && typeof (entry as UpdateHistoryEntry).version === 'string' && typeof (entry as UpdateHistoryEntry).at === 'number')
      .slice(0, 20);
  } catch {
    // Storage can be unavailable (private mode); history is best-effort.
    return [];
  }
}

function saveUpdateHistory(entries: UpdateHistoryEntry[]): void {
  try {
    localStorage.setItem(UPDATE_HISTORY_KEY, JSON.stringify(entries));
  } catch {
    // Best-effort persistence, see loadUpdateHistory.
  }
}

function loadUpdateCheckLog(): UpdateCheckLogEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(UPDATE_CHECK_LOG_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is UpdateCheckLogEntry => {
        if (!entry || typeof entry !== 'object') return false;
        const candidate = entry as UpdateCheckLogEntry;
        return typeof candidate.at === 'number' && ['uptodate', 'available', 'downloaded', 'error'].includes(candidate.result);
      })
      .slice(0, 10);
  } catch {
    // Storage can be unavailable (private mode); the journal is best-effort.
    return [];
  }
}

function saveUpdateCheckLog(entries: UpdateCheckLogEntry[]): void {
  try {
    localStorage.setItem(UPDATE_CHECK_LOG_KEY, JSON.stringify(entries));
  } catch {
    // Best-effort persistence, see loadUpdateCheckLog.
  }
}

function loadUpdateSnooze(): UpdateSnooze | null {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(UPDATE_SNOOZE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as UpdateSnooze;
    return typeof candidate.version === 'string' && typeof candidate.until === 'number' ? candidate : null;
  } catch {
    // Storage can be unavailable (private mode); snooze is best-effort.
    return null;
  }
}

function saveUpdateSnooze(snooze: UpdateSnooze): void {
  try {
    localStorage.setItem(UPDATE_SNOOZE_KEY, JSON.stringify(snooze));
  } catch {
    // Best-effort persistence, see loadUpdateSnooze.
  }
}

function isSettingsTab(tab: Tab | undefined): boolean {
  return Boolean(tab && (tab.internalPage === 'settings' || internalPageFromUrl(tab.url) === 'settings'));
}

function isExtensionsTab(tab: Tab | undefined): boolean {
  return Boolean(tab && (tab.internalPage === 'extensions' || internalPageFromUrl(tab.url) === 'extensions'));
}

function isInternalTab(tab: Tab | undefined): boolean {
  return isSettingsTab(tab) || isExtensionsTab(tab);
}

function internalTabTitle(page: 'settings' | 'extensions'): string {
  return page === 'extensions' ? 'Расширения' : 'Настройки';
}

interface BrowserView {
  getURL: () => string;
  getTitle: () => string;
  getWebContentsId: () => NeogaraViewId;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  /** Electron-only probes for idle-tab suspension; absent on other shells. */
  isAudioPlaying?: () => Promise<boolean>;
  hasFormInput?: () => Promise<boolean>;
  getScrollPosition?: () => Promise<{ x: number; y: number } | null>;
}

interface WebViewElement extends HTMLElement, BrowserView {
  src: string;
  getWebContentsId: () => number;
  stop: () => void;
  executeJavaScript?: (code: string) => Promise<unknown>;
}

interface WebViewEvent extends Event {
  url?: string;
  favicons?: string[];
  errorCode?: number;
  errorDescription?: string;
  validatedURL?: string;
  isMainFrame?: boolean;
}

export function createTab(url: string | null = null, incognito = false, options: { pinned?: boolean; groupId?: string } = {}): Tab {
  const internalPage = internalPageFromUrl(url);
  const pageUrl = internalPage ? internalPageToUrl(internalPage) : url;
  return {
    id: makeId(),
    title: internalPage ? internalTabTitle(internalPage) : pageUrl ? hostname(pageUrl) : '',
    url: pageUrl,
    ...(internalPage ? { internalPage } : {}),
    ...(incognito ? { incognito: true } : {}),
    ...(options.pinned ? { pinned: true } : {}),
    ...(options.groupId ? { groupId: options.groupId } : {}),
    loading: Boolean(pageUrl && !internalPage),
    canGoBack: false,
    canGoForward: false,
    reloadToken: 0,
  };
}

/**
 * Validates restored history entries before they enter state: a
 * malformed record (non-object, missing id/url, non-finite or
 * non-positive visitedAt) is dropped instead of being re-persisted
 * on the next write and breaking date rendering.
 */
export function normalizeHistory(value: unknown): HistoryEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: HistoryEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.id !== 'string' || !entry.id) continue;
    if (typeof entry.url !== 'string' || !entry.url) continue;
    if (typeof entry.visitedAt !== 'number' || !Number.isFinite(entry.visitedAt) || entry.visitedAt <= 0) continue;
    entries.push({
      id: entry.id,
      title: typeof entry.title === 'string' ? entry.title : '',
      url: entry.url,
      visitedAt: entry.visitedAt,
    });
  }
  return entries;
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

const lastSerializedStorage = new Map<string, string>();

function writeStorage(key: string, value: unknown): void {
  try {
    const serialized = JSON.stringify(value);
    if (lastSerializedStorage.get(key) === serialized) return;
    localStorage.setItem(key, serialized);
    lastSerializedStorage.set(key, serialized);
  } catch {
    // The browser can still be used when storage is unavailable (private mode).
  }
}

function removeStorage(key: string): void {
  lastSerializedStorage.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing else is required when storage is unavailable.
  }
}

export function loadTabs(restore = true): Tab[] {
  if (!restore) return [createTab()];
  const saved = readStorage<Tab[]>('neogara.tabs', []);
  if (!Array.isArray(saved) || saved.length === 0) return [createTab()];
  const restored = saved
    .filter((tab) => tab && typeof tab.id === 'string' && !tab.incognito && (tab.url === null || isWebUrl(tab.url) || isInternalPageUrl(tab.url)))
    .map((tab) => {
      const internalPage = internalPageFromUrl(tab.url);
      return {
        ...createTab(tab.url),
        ...tab,
        // Keep the persisted alias only long enough to recognize it, then
        // canonicalize the in-memory tab (and the next storage write).
        url: internalPage ? internalPageToUrl(internalPage) : tab.url,
        internalPage,
        title: internalPage ? internalTabTitle(internalPage) : tab.url ? (typeof tab.title === 'string' && tab.title ? tab.title : tab.url) : '',
        loading: Boolean(tab.url && !internalPage),
        error: undefined,
        reloadToken: 0,
        readingMode: false,
      };
    });
  return restored.length ? restored : [createTab()];
}

export function loadSettings(): Settings {
  const stored = readStorage<unknown>('neogara.settings', {});
  const storedSettings = stored && typeof stored === 'object' && !Array.isArray(stored)
    ? stored as Record<string, unknown>
    : {};
  const settings = normalizeSettings(storedSettings);
  // Settings saved before the ad blocker was introduced may still contain the
  // old Yandex default. Migrate that legacy value once; later choices persist.
  if (!Object.prototype.hasOwnProperty.call(storedSettings, 'adBlocker') && storedSettings.searchEngine === 'yandex') {
    settings.searchEngine = 'brave';
  }
  return settings;
}

function IconButton({
  label,
  onClick,
  children,
  active = false,
  disabled = false,
  className = '',
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button className={`icon-button ${active ? 'active' : ''} ${className}`} onClick={onClick} disabled={disabled} title={label} aria-label={label}>
      {children}
    </button>
  );
}

function Favicon({ tab }: { tab: Tab }) {
  if (tab.favicon) return <img className="tab-favicon" src={tab.favicon} alt="" />;
  return (
    <span className="tab-favicon tab-favicon-fallback" aria-hidden="true">
      <svg viewBox="0 0 20 20" fill="none">
        <path d="M2 10s3-5 8-5 8 5 8 5-3 5-8 5-8-5-8-5Z" stroke="#f5f5f7" strokeWidth="1.4" />
        <circle cx="10" cy="10" r="2.8" fill="#aaaab3" />
        <circle cx="10" cy="10" r="1.5" fill="#ff3535" />
      </svg>
    </span>
  );
}

interface WebviewTabProps {
  tab: Tab;
  active: boolean;
  register: (id: string, element: BrowserView | null) => void;
  onUpdate: (id: string, patch: Partial<Tab>) => void;
  onVisit: (url: string, title?: string, incognito?: boolean) => void;
  onNewTab: (url: string, incognito?: boolean) => void;
  onNavigate: (url: string, id: string) => void;
  openInNewTab: boolean;
  onReady?: (id: string) => void;
  onMediaState?: (id: string, playing: boolean) => void;
}

/**
 * Attaches idle-suspension probes to an Electron <webview> element. Each
 * probe fails safe: audio/form checks report "busy" (do not suspend) when
 * the guest cannot be reached, scroll reports null.
 */
function attachElectronProbes(element: WebViewElement): void {
  if (element.isAudioPlaying) return;
  let contentsId: number;
  try {
    contentsId = element.getWebContentsId();
  } catch {
    return; // Not attached yet; the dom-ready sync retries.
  }
  if (typeof contentsId !== 'number') return;
  element.isAudioPlaying = async () => {
    try {
      return Boolean(await window.neogara?.webviewAudioPlaying?.(contentsId));
    } catch {
      return true;
    }
  };
  element.hasFormInput = async () => {
    try {
      return Boolean(await window.neogara?.webviewHasFormInput?.(contentsId));
    } catch {
      return true;
    }
  };
  element.getScrollPosition = async () => {
    try {
      return (await window.neogara?.webviewScrollPosition?.(contentsId)) ?? null;
    } catch {
      return null;
    }
  };
}

function WebviewTab({ tab, active, register, onUpdate, onVisit, onNewTab, onNavigate, openInNewTab, onReady, onMediaState }: WebviewTabProps) {
  const ref = useRef<WebViewElement | null>(null);
  const handlers = useRef({ onUpdate, onVisit, onNewTab, onNavigate, openInNewTab, onReady, onMediaState });
  handlers.current = { onUpdate, onVisit, onNewTab, onNavigate, openInNewTab, onReady, onMediaState };

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    register(tab.id, element);
    attachElectronProbes(element);
    let registeredContentsId: number | null = null;

    const registerWindowHandler = () => {
      const bridge = window.neogara;
      if (!bridge?.registerWebview) return;
      try {
        const contentsId = element.getWebContentsId();
        if (registeredContentsId === contentsId) return;
        registeredContentsId = contentsId;
        void bridge.registerWebview(contentsId).catch(() => {
          registeredContentsId = null;
        });
      } catch {
        // The guest may not be attached yet; dom-ready will retry.
      }
    };

    const openWindow = (url: string, forceNewTab = false) => {
      if (!isWebUrl(url)) return;
      if (forceNewTab || handlers.current.openInNewTab) handlers.current.onNewTab(url, Boolean(tab.incognito));
      else handlers.current.onNavigate(url, tab.id);
    };
    const openWindowEvent = (event: NeogaraOpenWindowEvent) => {
      try {
        if (event.webContentsId === element.getWebContentsId()) openWindow(event.url, event.forceNewTab);
      } catch {
        // Ignore events from a guest that has already been destroyed.
      }
    };
    const removeOpenWindowListener = window.neogara?.onOpenWindow?.(openWindowEvent);

    const sync = () => {
      attachElectronProbes(element);
      registerWindowHandler();
      const url = element.getURL();
      const title = element.getTitle();
      const webUrl = isWebUrl(url);
      handlers.current.onUpdate(tab.id, {
        ...(webUrl ? { url } : {}),
        ...(title ? { title } : webUrl ? { title: hostname(url) } : {}),
        loading: false,
        canGoBack: element.canGoBack(),
        canGoForward: element.canGoForward(),
      });
      if (webUrl) handlers.current.onVisit(url, title || hostname(url), tab.incognito);
      handlers.current.onReady?.(tab.id);
    };
    const started = () => handlers.current.onUpdate(tab.id, { loading: true, error: undefined });
    const stopped = () => {
      handlers.current.onUpdate(tab.id, {
        loading: false,
        canGoBack: element.canGoBack(),
        canGoForward: element.canGoForward(),
      });
    };
    const navigated = (event: Event) => {
      const url = (event as WebViewEvent).url || element.getURL();
      if (!isWebUrl(url)) return;
      handlers.current.onUpdate(tab.id, { url, title: hostname(url), loading: true, error: undefined, readingMode: false });
      handlers.current.onVisit(url, hostname(url), tab.incognito);
    };
    const inPageNavigated = (event: Event) => {
      const url = (event as WebViewEvent).url || element.getURL();
      if (isWebUrl(url)) handlers.current.onUpdate(tab.id, { url });
    };
    const failed = (event: Event) => {
      const failure = event as WebViewEvent;
      if (failure.isMainFrame === false || failure.errorCode === -3) return;
      handlers.current.onUpdate(tab.id, {
        loading: false,
        error: failure.errorDescription || 'Не удалось загрузить страницу',
      });
    };
    const favicon = (event: Event) => {
      const url = (event as WebViewEvent).favicons?.[0];
      if (url) handlers.current.onUpdate(tab.id, { favicon: url });
    };
    const mediaPlaying = () => handlers.current.onMediaState?.(tab.id, true);
    const mediaPaused = () => handlers.current.onMediaState?.(tab.id, false);

    element.addEventListener('dom-ready', sync);
    element.addEventListener('did-start-loading', started);
    element.addEventListener('did-stop-loading', stopped);
    element.addEventListener('did-navigate', navigated);
    element.addEventListener('did-navigate-in-page', inPageNavigated);
    element.addEventListener('did-fail-load', failed);
    element.addEventListener('page-favicon-updated', favicon);
    element.addEventListener('media-playing', mediaPlaying);
    element.addEventListener('media-paused', mediaPaused);

    return () => {
      removeOpenWindowListener?.();
      element.removeEventListener('media-playing', mediaPlaying);
      element.removeEventListener('media-paused', mediaPaused);
      element.removeEventListener('dom-ready', sync);
      element.removeEventListener('did-start-loading', started);
      element.removeEventListener('did-stop-loading', stopped);
      element.removeEventListener('did-navigate', navigated);
      element.removeEventListener('did-navigate-in-page', inPageNavigated);
      element.removeEventListener('did-fail-load', failed);
      element.removeEventListener('page-favicon-updated', favicon);
      register(tab.id, null);
    };
  }, [tab.id, tab.incognito, register]);

  return (
    <WebViewTag
      ref={ref}
      className={`page-frame webview-frame ${active ? 'is-active' : ''}`}
      src={tab.url}
      partition={tab.incognito ? 'neogara-incognito' : 'persist:neogara'}
      webpreferences="contextIsolation=yes, sandbox=yes, javascript=yes"
      aria-label={tab.title}
    />
  );
}

function TauriWebviewTab({ tab, active, register, onUpdate, onVisit, onNewTab, onNavigate, openInNewTab }: WebviewTabProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<TauriWebviewHandle | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const handlers = useRef({ onUpdate, onVisit, onNewTab, onNavigate, openInNewTab });
  handlers.current = { onUpdate, onVisit, onNewTab, onNavigate, openInNewTab };

  if (!handleRef.current) {
    handleRef.current = new TauriWebviewHandle(
      tab.id,
      tab.url || '',
      tab.title,
      () => window.neogara,
    );
  }
  const handle = handleRef.current;

  useEffect(() => {
    let disposed = false;
    const element = containerRef.current;
    const bridge = window.neogara;
    if (!bridge?.createWebview || !element) return;

    const removeTabListener = bridge.onTabEvent?.((event: NeogaraTabEvent) => {
      if (disposed || event.webContentsId !== tab.id) return;
      handle.applyEvent(event);
      const patch: Partial<Tab> = {
        canGoBack: handle.canGoBack(),
        canGoForward: handle.canGoForward(),
      };
      switch (event.type) {
        case 'started':
          patch.loading = true;
          patch.error = undefined;
          break;
        case 'navigated':
          if (event.url) patch.url = event.url;
          patch.title = event.title || (event.url ? hostname(event.url) : handle.getTitle());
          patch.loading = true;
          patch.error = undefined;
          patch.readingMode = false;
          break;
        case 'loaded':
          if (event.url) patch.url = event.url;
          patch.title = event.title || handle.getTitle() || (event.url ? hostname(event.url) : '');
          patch.loading = false;
          patch.error = undefined;
          break;
        case 'title':
          patch.title = event.title || handle.getTitle();
          break;
        case 'error':
          patch.loading = false;
          patch.error = event.error || 'Не удалось загрузить страницу';
          break;
      }
      handlers.current.onUpdate(tab.id, patch);
      if ((event.type === 'navigated' || event.type === 'loaded') && event.url && isWebUrl(event.url)) {
        handlers.current.onVisit(event.url, event.title || handle.getTitle() || hostname(event.url), tab.incognito);
      }
    });
    const removeOpenWindowListener = bridge.onOpenWindow?.((event) => {
      if (disposed || event.webContentsId !== tab.id || !isWebUrl(event.url)) return;
      if (event.forceNewTab || handlers.current.openInNewTab) handlers.current.onNewTab(event.url, Boolean(tab.incognito));
      else handlers.current.onNavigate(event.url, tab.id);
    });

    let boundsFrame: number | null = null;
    let lastSentBounds: NativeWebviewBounds | null = null;
    const applyBounds = () => {
      if (disposed) return;
      const current = containerRef.current;
      const currentBridge = window.neogara;
      if (!current || !currentBridge?.setWebviewBounds) return;
      const rect = current.getBoundingClientRect();
      const bounds: NativeWebviewBounds = {
        x: rect.left,
        y: rect.top,
        width: Math.max(0, rect.width),
        height: Math.max(0, rect.height),
      };
      // ResizeObserver can report the same geometry repeatedly; skip the
      // native round-trip when nothing actually moved.
      if (
        lastSentBounds
        && lastSentBounds.x === bounds.x
        && lastSentBounds.y === bounds.y
        && lastSentBounds.width === bounds.width
        && lastSentBounds.height === bounds.height
      ) return;
      lastSentBounds = bounds;
      void currentBridge.setWebviewBounds(tab.id, bounds).catch(() => {});
    };
    const syncBounds = () => {
      if (disposed) return;
      // ResizeObserver and window resize can fire together. Coalesce them so
      // a resize does not flood the serial native command queue.
      if (typeof requestAnimationFrame !== 'function') {
        applyBounds();
        return;
      }
      if (boundsFrame !== null) return;
      boundsFrame = requestAnimationFrame(() => {
        boundsFrame = null;
        applyBounds();
      });
    };

    const create = async () => {
      const rect = element.getBoundingClientRect();
      try {
        await bridge.createWebview?.({
          label: tab.id,
          url: tab.url || '',
          x: rect.left,
          y: rect.top,
          width: Math.max(0, rect.width),
          height: Math.max(0, rect.height),
          incognito: Boolean(tab.incognito),
          active: activeRef.current,
        });
        if (disposed) return;
        // createWebview already placed the native view at rect; remember it so
        // the first post-create sync does not repeat identical bounds.
        lastSentBounds = {
          x: rect.left,
          y: rect.top,
          width: Math.max(0, rect.width),
          height: Math.max(0, rect.height),
        };
        register(tab.id, handle);
        if (bridge.setWebviewActive) {
          await bridge.setWebviewActive(tab.id, activeRef.current).catch(() => {});
        }
        if (disposed) return;
        syncBounds();
      } catch (error) {
        if (!disposed) {
          handlers.current.onUpdate(tab.id, {
            loading: false,
            error: error instanceof Error ? error.message : 'Не удалось создать native webview',
          });
        }
      }
    };
    void create();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncBounds);
      observer.observe(element);
    }
    window.addEventListener('resize', syncBounds);

    return () => {
      disposed = true;
      if (boundsFrame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(boundsFrame);
      }
      boundsFrame = null;
      removeTabListener?.();
      removeOpenWindowListener?.();
      observer?.disconnect();
      window.removeEventListener('resize', syncBounds);
      register(tab.id, null);
      if (window.neogara?.destroyWebview) void window.neogara.destroyWebview(tab.id).catch(() => {});
    };
  }, [tab.id, tab.incognito, register]);

  useEffect(() => {
    if (!window.neogara?.setWebviewActive) return;
    void window.neogara.setWebviewActive(tab.id, active).catch(() => {});
  }, [active, tab.id]);

  useEffect(() => {
    if (!tab.url || handle.getURL() === tab.url) return;
    handle.setURL(tab.url);
    if (window.neogara?.navigateWebview) {
      void window.neogara.navigateWebview(tab.id, tab.url).catch(() => {
        handlers.current.onUpdate(tab.id, { loading: false, error: 'Не удалось открыть страницу' });
      });
    }
  }, [tab.id, tab.url]);

  return (
    <div
      ref={containerRef}
      className={`page-frame tauri-frame ${active ? 'is-active' : ''}`}
      aria-label={tab.title}
      data-tauri-drag-region={false}
    />
  );
}

function IframeTab({ tab, active, onUpdate, onVisit }: {
  tab: Tab;
  active: boolean;
  onUpdate: (id: string, patch: Partial<Tab>) => void;
  onVisit: (url: string, title?: string) => void;
}) {
  const loadedStateRef = useRef<{ url: string; reloadToken: number } | null>(null);
  return (
    <iframe
      key={`${tab.id}-${tab.reloadToken}`}
      className={`page-frame iframe-frame ${active ? 'is-active' : ''}`}
      src={tab.url || 'about:blank'}
      title={tab.title}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      referrerPolicy="no-referrer"
      onLoad={() => {
        onUpdate(tab.id, { loading: false });
        const url = tab.url;
        // An iframe can navigate internally without changing the parent tab's
        // URL. Only record a newly explicit URL, not every iframe load event.
        const previous = loadedStateRef.current;
        if (url && (previous?.url !== url || previous?.reloadToken !== tab.reloadToken)) {
          loadedStateRef.current = { url, reloadToken: tab.reloadToken };
          onVisit(url, tab.title);
        }
      }}
    />
  );
}

// Keep native guest components stable while unrelated chrome state changes.
// Callbacks below use refs to the latest App handlers, so memoization does not
// freeze navigation or history behavior.
const MemoizedWebviewTab = memo(WebviewTab);
const MemoizedTauriWebviewTab = memo(TauriWebviewTab);
const MemoizedIframeTab = memo(IframeTab);
const MemoizedStartPage = memo(StartPage);

interface BrowserTabProps {
  tab: Tab;
  group?: TabGroup;
  active: boolean;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onOpenMenu: (id: string, x: number, y: number) => void;
}

// Identical markup/handlers to the inline tab strip item; memoization only
// prevents unrelated chrome renders (e.g. address typing) from rebuilding
// every tab button.
function BrowserTab({ tab, group, active, onSelect, onClose, onOpenMenu }: BrowserTabProps) {
  return (
    <div
      className={`browser-tab ${active ? 'active' : ''} ${tab.incognito ? 'incognito' : ''} ${tab.pinned ? 'pinned' : ''}`}
      role="tab"
      aria-selected={active}
      data-tab-id={tab.id}
      title={tab.title || undefined}
      onClick={() => onSelect(tab.id)}
      onMouseDown={(event) => {
        // Middle-click closes the tab (like Ctrl+W). preventDefault stops
        // Chromium autoscroll; auxclick below kept as a fallback.
        if (event.button === 1) {
          event.preventDefault();
          onClose(tab.id);
        }
      }}
      onAuxClick={(event) => { if (event.button === 1) onClose(tab.id); }}
      onContextMenu={(event) => { event.preventDefault(); onOpenMenu(tab.id, event.clientX, event.clientY); }}
    >
      <Favicon tab={tab} />
      {tab.pinned && <Pin className="tab-pin-icon" size={11} />}
      {group && <span className="tab-group-indicator" style={{ background: group.color }} title={group.name} />}
      {tab.incognito && <span className="tab-incognito-icon" title="Инкогнито"><EyeOff size={12} /></span>}
      <span className="tab-title">{tab.title}</span>
      {tab.loading && <span className="tab-loading" />}
      <button className="tab-close" onClick={(event) => { event.stopPropagation(); onClose(tab.id); }} title="Закрыть вкладку" aria-label="Закрыть вкладку"><X size={13} /></button>
    </div>
  );
}

const MemoizedBrowserTab = memo(BrowserTab);

/** Background Electron tabs idle this long are suspended (webview removed). */
const SUSPEND_IDLE_MS = 30 * 60 * 1000;

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [tabs, setTabs] = useState<Tab[]>(() => loadTabs(settings.restoreTabs));
  const [activeTabId, setActiveTabId] = useState(() => orderTabs(tabs)[0]?.id || '');
  // Restored tabs stay unloaded until first opened; idle Electron tabs are
  // suspended (webview removed) after 30 minutes in the background.
  const [materializedTabIds, setMaterializedTabIds] = useState<ReadonlySet<string>>(() => new Set());
  const [suspendedTabIds, setSuspendedTabIds] = useState<ReadonlySet<string>>(() => new Set());
  const lastTabActiveAtRef = useRef(new Map<string, number>());
  const suspendedScrollRef = useRef(new Map<string, { x: number; y: number }>());
  const [address, setAddress] = useState('');
  const [addressFocused, setAddressFocused] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>(() => normalizeHistory(readStorage('neogara.history', [])));
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => normalizeBookmarks(readStorage('neogara.bookmarks', [])));
  const [passwords, setPasswords] = useState<PasswordEntry[]>(() => normalizePasswords(readStorage('neogara.passwords', [])));
  const [bookmarkFolders, setBookmarkFolders] = useState<BookmarkFolder[]>(() => normalizeBookmarkFolders(readStorage('neogara.bookmarkFolders', [])));
  const [tabGroups, setTabGroups] = useState<TabGroup[]>(() => normalizeTabGroups(readStorage('neogara.tabGroups', [])));
  const [sitePermissions, setSitePermissions] = useState<SitePermissionMap>(() => normalizeSitePermissions(readStorage('neogara.permissions', {})));
  const [supportedPermissions, setSupportedPermissions] = useState<SitePermissionKey[]>([]);
  const [downloads, setDownloads] = useState<DownloadEntry[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [tabSearchOpen, setTabSearchOpen] = useState(false);
  const [tabMenu, setTabMenu] = useState<{ tabId: string; x: number; y: number } | null>(null);
  const [groupFilter, setGroupFilter] = useState<string | null>(null);
  const [readerContent, setReaderContent] = useState<ReaderContent | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuView, setMenuView] = useState<'main' | 'extensions'>('main');
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [updateHistory, setUpdateHistory] = useState<UpdateHistoryEntry[]>(loadUpdateHistory);
  const [updateCheckLog, setUpdateCheckLog] = useState<UpdateCheckLogEntry[]>(loadUpdateCheckLog);
  const [updateSnooze, setUpdateSnooze] = useState<UpdateSnooze | null>(loadUpdateSnooze);
  const lastLoggedUpdateRef = useRef('');
  const announcedVersionRef = useRef(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeBrowserMenu = useCallback(() => {
    setMenuOpen(false);
    setMenuView('main');
  }, []);
  const toggleBrowserMenu = useCallback(() => {
    setMenuView('main');
    setMenuOpen((open) => !open);
  }, []);
  const handleMenuKeyDown = (event: { key: string; preventDefault: () => void }) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeBrowserMenu();
    menuButtonRef.current?.focus();
  };

  useEffect(() => {
    if (!menuOpen) return;
    const first = menuButtonRef.current
      ?.closest('.browser-menu-wrap')
      ?.querySelector<HTMLElement>('.browser-menu-item:not(:disabled), .browser-menu-back');
    first?.focus();
  }, [menuOpen, menuView]);

  // Desktop updater state machine (both shells): checking -> available ->
  // downloading -> downloaded, or uptodate/error. The UI stays quiet: a dot
  // on the menu button, a menu item, and a snoozable banner (Firefox-style).
  const recordUpdateCheck = useCallback((state: UpdateState) => {
    if (state.status !== 'uptodate' && state.status !== 'available' && state.status !== 'downloaded' && state.status !== 'error') return;
    const entry: UpdateCheckLogEntry = {
      at: Date.now(),
      result: state.status,
      ...((state.status === 'available' || state.status === 'downloaded') ? { version: state.version } : {}),
    };
    setUpdateCheckLog((current) => {
      const next = [entry, ...current].slice(0, 10);
      saveUpdateCheckLog(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const bridge = window.neogara;
    const subscribe = bridge?.onUpdateState ?? bridge?.onUpdateAvailable;
    if (!subscribe) return;
    return subscribe((state) => {
      if (!state) return;
      setUpdateState(state);
      if (state.status === 'checking') {
        lastLoggedUpdateRef.current = '';
        return;
      }
      if (state.status === 'uptodate' || state.status === 'available' || state.status === 'downloaded' || state.status === 'error') {
        const version = state.status === 'available' || state.status === 'downloaded' ? state.version : '';
        const key = `${state.status}:${version}`;
        if (lastLoggedUpdateRef.current !== key) {
          lastLoggedUpdateRef.current = key;
          recordUpdateCheck(state);
        }
      }
    });
  }, [recordUpdateCheck]);

  // Keep the native updater policy (auto/ask/manual) in sync with the
  // setting; running on mount also pushes the persisted policy before the
  // first scheduled native check.
  useEffect(() => {
    void window.neogara?.setUpdatePolicy?.(settings.updatePolicy).catch(() => undefined);
  }, [settings.updatePolicy]);

  const applyReadyUpdate = useCallback(() => {
    void window.neogara?.applyUpdate?.().catch(() => undefined);
  }, []);
  const checkForUpdatesNow = useCallback(() => {
    void window.neogara?.checkForUpdatesNow?.().catch(() => undefined);
  }, []);
  const downloadReadyUpdate = useCallback(() => {
    void window.neogara?.downloadUpdate?.().catch(() => undefined);
  }, []);
  const snoozeUpdate = useCallback((version: string) => {
    const snooze: UpdateSnooze = { version, until: Date.now() + 24 * 60 * 60 * 1000 };
    setUpdateSnooze(snooze);
    saveUpdateSnooze(snooze);
  }, []);

  const downloadedUpdateVersion = updateState?.status === 'downloaded' ? updateState.version : null;
  const availableUpdateVersion = updateState?.status === 'available' ? updateState.version : null;
  const downloadingUpdate = updateState?.status === 'downloading' ? updateState : null;
  const updateBannerVersion = downloadedUpdateVersion ?? availableUpdateVersion ?? downloadingUpdate?.version ?? null;
  const updateBannerSnoozed = Boolean(
    updateBannerVersion && updateSnooze && updateSnooze.version === updateBannerVersion && updateSnooze.until > Date.now(),
  );
  const [readerLoading, setReaderLoading] = useState(false);
  const [readerError, setReaderError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pipTabIds, setPipTabIds] = useState<string[]>([]);
  const webviewRefs = useRef(new Map<string, BrowserView>());
  const playingMediaRef = useRef(new Set<string>());
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  const materializedRef = useRef(materializedTabIds);
  const suspendedRef = useRef(suspendedTabIds);
  const pipTabIdsRef = useRef(pipTabIds);
  const addressRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVisitRef = useRef(new Map<string, number>());
  const readerRequestRef = useRef(0);
  const promptedPermissionsRef = useRef(new Set<string>());
  const downloadPendingRef = useRef(new Map<string, DownloadEntry>());

  const activeTab = useMemo(
    () => tabs.find((tab) => tab.id === activeTabId) || tabs[0],
    [activeTabId, tabs],
  );
  const orderedTabs = useMemo(() => orderTabs(tabs), [tabs]);
  const visibleTabs = useMemo(
    () => groupFilter ? orderedTabs.filter((tab) => tab.groupId === groupFilter) : orderedTabs,
    [groupFilter, orderedTabs],
  );
  const tabMenuTab = useMemo(
    () => tabMenu ? tabs.find((tab) => tab.id === tabMenu.tabId) : undefined,
    [tabMenu, tabs],
  );
  const bookmarkUrls = useMemo(() => new Set(bookmarks.map((bookmark) => bookmark.url)), [bookmarks]);
  const tabGroupsById = useMemo(() => new Map(tabGroups.map((group) => [group.id, group])), [tabGroups]);
  const isBookmarked = Boolean(
    activeTab?.url && isWebUrl(activeTab.url) && bookmarkUrls.has(activeTab.url),
  );
  const nativeKind = nativeWebviewKind();
  // Native child webviews are separate OS widgets. Hide them whenever a React
  // overlay would otherwise be covered by the widget, not just by CSS z-index.
  const nativeOverlay = Boolean(
    panel || tabSearchOpen || tabMenu || menuOpen || isInternalTab(activeTab) || activeTab?.error || (activeTab?.readingMode && activeTab.url),
  );

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const changePageZoom = useCallback((direction: 1 | -1) => {
    setSettings((current) => {
      const next = Math.round(Math.min(3, Math.max(0.5, current.pageZoom + direction * 0.1)) * 100) / 100;
      return next === current.pageZoom ? current : { ...current, pageZoom: next };
    });
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (window.neogara?.toggleFullscreen) {
        await window.neogara.toggleFullscreen();
        return;
      }
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (typeof document.documentElement.requestFullscreen === 'function') {
        await document.documentElement.requestFullscreen();
      } else {
        notify('Полноэкранный режим недоступен в этом контексте');
      }
    } catch {
      notify('Не удалось переключить полноэкранный режим');
    }
  }, [notify]);

  useEffect(() => {
    if (nativeKind !== 'electron' && nativeKind !== 'tauri') return;
    return window.neogara?.onPictureInPicture?.((event: NeogaraPictureInPictureEvent) => {
      if (event.error) {
        notify(event.error);
        return;
      }
      let tabId: string | null = null;
      for (const [id, view] of webviewRefs.current) {
        try {
          if (view.getWebContentsId() === event.webContentsId) {
            tabId = id;
            break;
          }
        } catch {
          // The guest may already have been destroyed.
        }
      }
      if (!tabId) return;
      setPipTabIds((current) => event.active
        ? (current.includes(tabId) ? current : [...current, tabId])
        : current.filter((item) => item !== tabId));
    });
  }, [nativeKind, notify]);

  useEffect(() => {
    if (!window.neogara?.onZoomWheel) return;
    return window.neogara.onZoomWheel((event) => {
      if (!event.deltaY) return;
      const view = webviewRefs.current.get(activeTabId);
      try {
        if (view?.getWebContentsId() !== event.webContentsId) return;
      } catch {
        return;
      }
      changePageZoom(event.deltaY < 0 ? 1 : -1);
    });
  }, [activeTabId, changePageZoom]);

  const updateTab = useCallback((id: string, patch: Partial<Tab>) => {
    setTabs((current) => {
      const index = current.findIndex((tab) => tab.id === id);
      if (index < 0) return current;
      const tab = current[index];
      // A native guest can emit one last event while React is replacing its
      // tab with the internal settings page. Such an event must not turn the
      // settings tab back into a web tab. Explicit navigation patches (Home)
      // include internalPage and are allowed through.
      if (isInternalTab(tab) && !Object.prototype.hasOwnProperty.call(patch, 'internalPage')) return current;
      // Native events often repeat the current loading/title/history state.
      // Keep the existing references in that case so unrelated consumers do
      // not rerender and persistence effects do not rewrite storage.
      const updated = mergeTabPatch(tab, patch);
      if (updated === tab) return current;
      const next = current.slice();
      next[index] = updated;
      return next;
    });
  }, []);

  const registerWebview = useCallback((id: string, element: BrowserView | null) => {
    if (element) webviewRefs.current.set(id, element);
    else webviewRefs.current.delete(id);
  }, []);

  const togglePictureInPicture = useCallback(async () => {
    const targetId = activeTabId;
    const bridge = window.neogara;
    if ((nativeKind !== 'electron' && nativeKind !== 'tauri') || !bridge?.togglePictureInPicture) {
      notify('Picture-in-picture доступно в desktop-версии');
      return;
    }
    const view = webviewRefs.current.get(targetId);
    let contentsId: NeogaraViewId | undefined;
    try {
      contentsId = view?.getWebContentsId();
    } catch {
      // The guest may have been destroyed while the toolbar was rendered.
    }
    if (contentsId === undefined
      || (nativeKind === 'electron' && typeof contentsId !== 'number')
      || (nativeKind === 'tauri' && typeof contentsId !== 'string')) {
      notify('Вкладка еще не готова для picture-in-picture');
      return;
    }
    try {
      const result = await bridge.togglePictureInPicture(contentsId);
      setPipTabIds((current) => result.active
        ? (current.includes(targetId) ? current : [...current, targetId])
        : current.filter((item) => item !== targetId));
      notify(result.active ? 'Видео открыто в picture-in-picture' : 'Видео возвращено в вкладку');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Не удалось изменить picture-in-picture');
    }
  }, [activeTabId, nativeKind, notify]);

  const recordVisit = useCallback((url: string, title?: string, incognito = false) => {
    if (incognito || !settings.saveHistory || !isWebUrl(url)) return;
    const now = Date.now();
    const previous = lastVisitRef.current.get(url) || 0;
    if (now - previous < 1800) return;
    lastVisitRef.current.set(url, now);
    setHistory((current) => {
      const entry: HistoryEntry = { id: makeId(), title: title || hostname(url), url, visitedAt: now };
      return [entry, ...current.filter((item) => item.url !== url)].slice(0, 200);
    });
  }, [settings.saveHistory]);

  const openNewTab = useCallback((url: string | null = null, incognito = activeTab?.incognito ?? false, options: { pinned?: boolean; groupId?: string } = {}) => {
    const tab = createTab(url, incognito, { ...options, ...(!incognito && groupFilter ? { groupId: groupFilter } : {}) });
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
    setAddress(displayAddress(url));
    setPanel(null);
    setTabSearchOpen(false);
    setTabMenu(null);
    readerRequestRef.current += 1;
    setReaderContent(null);
    setReaderError(null);
    setReaderLoading(false);
    if (url) recordVisit(url, hostname(url), incognito);
  }, [activeTab?.incognito, groupFilter, recordVisit]);

  // First launch of a new version (Firefox-style "What's New"): record the
  // installed version in the update history and open its release notes once.
  // A fresh install only establishes the baseline, and non-desktop builds
  // never pop a tab open.
  useEffect(() => {
    if (announcedVersionRef.current) return;
    announcedVersionRef.current = true;
    const current = packageJson.version;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    } catch {
      // Storage unavailable: skip the announcement entirely.
      return;
    }
    if (!seen || seen === current) {
      try {
        localStorage.setItem(LAST_SEEN_VERSION_KEY, current);
      } catch {
        // Best-effort; the baseline is simply re-established next launch.
      }
      return;
    }
    try {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, current);
    } catch {
      // Best-effort; the announcement may repeat on the next launch.
    }
    const entry: UpdateHistoryEntry = { version: current, at: Date.now() };
    setUpdateHistory((previous) => {
      const next = [entry, ...previous.filter((item) => item.version !== current)].slice(0, 20);
      saveUpdateHistory(next);
      return next;
    });
    if (window.neogara) {
      openNewTab(`https://github.com/xenon-jpg/Neogara/releases/tag/v${current}`);
    }
  }, [openNewTab]);

  const openSettings = useCallback(() => {
    const existing = tabs.find((tab) => isSettingsTab(tab) && !tab.incognito);
    if (existing) {
      setActiveTabId(existing.id);
      setPanel(null);
      setTabSearchOpen(false);
      setTabMenu(null);
      setAddress(SETTINGS_PAGE_URL);
      return;
    }
    openNewTab(SETTINGS_PAGE_URL, false);
  }, [openNewTab, tabs]);

  const openExtensions = useCallback(() => {
    const existing = tabs.find((tab) => isExtensionsTab(tab) && !tab.incognito);
    if (existing) {
      setActiveTabId(existing.id);
      setPanel(null);
      setTabSearchOpen(false);
      setTabMenu(null);
      setAddress(EXTENSIONS_PAGE_URL);
      return;
    }
    openNewTab(EXTENSIONS_PAGE_URL, false);
  }, [openNewTab, tabs]);

  const openIncognitoTab = useCallback(() => {
    if (!isDesktop()) {
      notify('Инкогнито доступно в desktop-версии');
      return;
    }
    openNewTab(null, true);
  }, [notify, openNewTab]);

  const changeGroupFilter = useCallback((value: string) => {
    const next = value || null;
    setGroupFilter(next);
    if (next) {
      const first = orderTabs(tabs).find((tab) => tab.groupId === next);
      if (first) setActiveTabId(first.id);
    }
  }, [tabs]);

  const togglePinTab = useCallback((id: string) => {
    const tab = tabs.find((item) => item.id === id);
    if (tab?.incognito) {
      notify('Закрепление недоступно в инкогнито');
      return;
    }
    setTabs((current) => current.map((item) => item.id === id ? { ...item, pinned: !item.pinned } : item));
  }, [notify, tabs]);

  const assignTabGroup = useCallback((id: string, groupId?: string) => {
    const tab = tabs.find((item) => item.id === id);
    if (tab?.incognito) {
      notify('Группы недоступны в инкогнито');
      return;
    }
    if (groupId && !tabGroups.some((group) => group.id === groupId)) return;
    setTabs((current) => {
      let changed = false;
      const next = current.map((item) => {
        if (item.id !== id || item.groupId === groupId) return item;
        changed = true;
        return { ...item, groupId };
      });
      return changed ? next : current;
    });
    setGroupFilter(null);
  }, [notify, tabGroups, tabs]);

  const createTabGroup = useCallback((name: string, color: string) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    const group: TabGroup = { id: makeId(), name: cleanName, color };
    const tabId = tabMenu?.tabId || activeTabId;
    setTabGroups((current) => [...current, group]);
    setTabs((current) => current.map((tab) => tab.id === tabId ? { ...tab, groupId: group.id } : tab));
    setGroupFilter(null);
    notify(`Группа «${cleanName}» создана`);
  }, [activeTabId, notify, tabMenu?.tabId]);

  const renameTabGroup = useCallback((id: string, name: string) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    setTabGroups((current) => current.map((group) => group.id === id ? { ...group, name: cleanName } : group));
  }, []);

  const deleteTabGroup = useCallback((id: string) => {
    const group = tabGroups.find((item) => item.id === id);
    if (!group || !window.confirm(`Удалить группу «${group.name}»? Вкладки останутся без группы.`)) return;
    setTabGroups((current) => current.filter((item) => item.id !== id));
    setTabs((current) => current.map((tab) => tab.groupId === id ? { ...tab, groupId: undefined } : tab));
    if (groupFilter === id) setGroupFilter(null);
    notify('Группа удалена');
  }, [groupFilter, notify, tabGroups]);

  const navigate = useCallback((value: string, targetId?: string) => {
    const id = targetId || activeTabId;
    const targetTab = tabs.find((tab) => tab.id === id);
    const resolved = resolveAddress(value, settings.searchEngine);
    if (!resolved) {
      if (value.trim()) notify('Не удалось распознать адрес. Попробуй другой формат.');
      return;
    }
    const internalPage = internalPageFromUrl(resolved);
    setTabs((current) => current.map((tab) => tab.id === id ? {
      ...tab,
      url: resolved,
      internalPage,
      title: internalPage ? internalTabTitle(internalPage) : hostname(resolved),
      loading: Boolean(!internalPage),
      error: undefined,
      canGoBack: false,
      canGoForward: false,
      reloadToken: tab.reloadToken + 1,
      readingMode: false,
    } : tab));
    setActiveTabId(id);
    setAddress(displayAddress(resolved));
    setPanel(null);
    readerRequestRef.current += 1;
    setReaderContent(null);
    setReaderError(null);
    setReaderLoading(false);
    recordVisit(resolved, hostname(resolved), targetTab?.incognito);
  }, [activeTabId, notify, recordVisit, settings.searchEngine, tabs]);

  // Stable event callbacks let memoized guest components ignore unrelated
  // chrome renders while still calling the latest App handlers.
  const navigateRef = useRef(navigate);
  const openNewTabRef = useRef(openNewTab);
  const recordVisitRef = useRef(recordVisit);
  navigateRef.current = navigate;
  openNewTabRef.current = openNewTab;
  recordVisitRef.current = recordVisit;
  const stableNavigate = useCallback<typeof navigate>((value, targetId) => {
    navigateRef.current(value, targetId);
  }, []);
  const stableOpenNewTab = useCallback<typeof openNewTab>((url, incognito, options) => {
    openNewTabRef.current(url, incognito, options);
  }, []);
  const stableRecordVisit = useCallback<typeof recordVisit>((url, title, incognito) => {
    recordVisitRef.current(url, title, incognito);
  }, []);
  const stableSelectTab = useCallback((id: string) => {
    setActiveTabId(id);
  }, []);
  const stableOpenTabMenu = useCallback((id: string, x: number, y: number) => {
    setTabMenu({ tabId: id, x, y });
  }, []);
  const stableSelectTabFromSearch = useCallback((id: string) => {
    setActiveTabId(id);
    setTabSearchOpen(false);
  }, []);
  const stableCloseTabSearch = useCallback(() => {
    setTabSearchOpen(false);
  }, []);

  const stableMediaState = useCallback((id: string, playing: boolean) => {
    if (playing) playingMediaRef.current.add(id);
    else playingMediaRef.current.delete(id);
  }, []);

  const stableWebviewReady = useCallback((id: string) => {
    const saved = suspendedScrollRef.current.get(id);
    if (!saved) return;
    suspendedScrollRef.current.delete(id);
    const element = webviewRefs.current.get(id) as WebViewElement | undefined;
    void element?.executeJavaScript?.(
      `window.scrollTo(${Math.max(0, Math.round(saved.x))}, ${Math.max(0, Math.round(saved.y))})`,
    ).catch(() => {});
  }, []);

  // Materialize a tab the first time it becomes active (lazy restore), and
  // wake suspended tabs on activation (their webview remounts and reloads).
  useEffect(() => {
    if (!activeTabId) return;
    lastTabActiveAtRef.current.set(activeTabId, Date.now());
    setMaterializedTabIds((current) => {
      if (current.has(activeTabId)) return current;
      const next = new Set(current);
      next.add(activeTabId);
      return next;
    });
    setSuspendedTabIds((current) => {
      if (!current.has(activeTabId)) return current;
      const next = new Set(current);
      next.delete(activeTabId);
      return next;
    });
  }, [activeTabId]);

  useEffect(() => {
    tabsRef.current = tabs;
    activeTabIdRef.current = activeTabId;
    materializedRef.current = materializedTabIds;
    suspendedRef.current = suspendedTabIds;
    pipTabIdsRef.current = pipTabIds;
  }, [activeTabId, materializedTabIds, pipTabIds, suspendedTabIds, tabs]);

  // Suspend background Electron tabs idle for 30 minutes: pinned, incognito,
  // PiP, audio-playing and form-filled tabs are never suspended. Other
  // shells expose no probes, so their tabs are left running (fail-safe).
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      for (const tab of tabsRef.current) {
        if (tab.id === activeTabIdRef.current || tab.pinned || tab.incognito || !tab.url) continue;
        if (isInternalTab(tab)) continue;
        if (!materializedRef.current.has(tab.id) || suspendedRef.current.has(tab.id)) continue;
        if (pipTabIdsRef.current.includes(tab.id) || playingMediaRef.current.has(tab.id)) continue;
        const lastActive = lastTabActiveAtRef.current.get(tab.id);
        if (lastActive === undefined || now - lastActive < SUSPEND_IDLE_MS) continue;
        const view = webviewRefs.current.get(tab.id);
        if (!view?.isAudioPlaying || !view.hasFormInput) continue;
        void (async () => {
          if (await view.isAudioPlaying!().catch(() => true)) return;
          if (await view.hasFormInput!().catch(() => true)) return;
          if (activeTabIdRef.current === tab.id || suspendedRef.current.has(tab.id)) return;
          if (view.getScrollPosition) {
            const position = await view.getScrollPosition().catch(() => null);
            if (position) suspendedScrollRef.current.set(tab.id, position);
          }
          setSuspendedTabIds((current) => {
            if (current.has(tab.id)) return current;
            const next = new Set(current);
            next.add(tab.id);
            return next;
          });
        })();
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const closeTab = useCallback((id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const closedTab = tabs.find((tab) => tab.id === id);
    const remaining = tabs.filter((tab) => tab.id !== id);
    const hadIncognito = closedTab?.incognito === true;
    const hasIncognito = remaining.some((tab) => tab.incognito);
    if (groupFilter && !remaining.some((tab) => tab.groupId === groupFilter)) setGroupFilter(null);
    if (remaining.length === 0) {
      const tab = createTab();
      setTabs([tab]);
      setActiveTabId(tab.id);
    } else {
      setTabs(remaining);
      if (id === activeTabId) setActiveTabId(remaining[Math.max(0, index - 1)].id);
    }
    webviewRefs.current.delete(id);
    playingMediaRef.current.delete(id);
    lastTabActiveAtRef.current.delete(id);
    suspendedScrollRef.current.delete(id);
    setMaterializedTabIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setSuspendedTabIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    setPipTabIds((current) => current.filter((item) => item !== id));
    setTabMenu((current) => current?.tabId === id ? null : current);
    if (id === activeTabId) {
      readerRequestRef.current += 1;
      setReaderContent(null);
      setReaderError(null);
      setReaderLoading(false);
    }
    if (hadIncognito && !hasIncognito && window.neogara?.clearIncognito) {
      void window.neogara.clearIncognito().catch(() => {});
    }
  }, [activeTabId, groupFilter, tabs]);

  const closeTabRef = useRef(closeTab);
  closeTabRef.current = closeTab;
  const stableCloseTab = useCallback((id: string) => {
    closeTabRef.current(id);
  }, []);

  const goBack = useCallback(() => {
    const view = webviewRefs.current.get(activeTabId);
    if (view?.canGoBack()) view.goBack();
    else if (!isDesktop()) window.history.back();
  }, [activeTabId]);

  const goForward = useCallback(() => {
    const view = webviewRefs.current.get(activeTabId);
    if (view?.canGoForward()) view.goForward();
    else if (!isDesktop()) window.history.forward();
  }, [activeTabId]);

  const reload = useCallback(() => {
    if (!activeTab?.url || isInternalTab(activeTab)) return;
    const view = webviewRefs.current.get(activeTabId);
    if (view) view.reload();
    else updateTab(activeTabId, { reloadToken: activeTab.reloadToken + 1, loading: true, error: undefined });
  }, [activeTab, activeTabId, updateTab]);

  const openHome = useCallback(() => {
    const configured = settings.homePageUrl.trim();
    if (!configured) {
      updateTab(activeTabId, { url: null, internalPage: undefined, title: '', loading: false, error: undefined, canGoBack: false, canGoForward: false, favicon: undefined, readingMode: false });
      setAddress('');
      setPanel(null);
      readerRequestRef.current += 1;
      setReaderContent(null);
      setReaderError(null);
      setReaderLoading(false);
      return;
    }
    const home = normalizeHomePageUrl(configured);
    if (!home) {
      notify('Укажите корректный HTTP(S) адрес домашней страницы');
      return;
    }
    navigate(home);
  }, [activeTabId, navigate, notify, settings.homePageUrl, updateTab]);

  const toggleBookmark = useCallback(() => {
    if (activeTab?.incognito) {
      notify('В инкогнито закладки не сохраняются');
      return;
    }
    if (!activeTab?.url || !isWebUrl(activeTab.url)) {
      notify('Сначала открой страницу, которую хочешь сохранить');
      return;
    }
    const existing = bookmarks.find((bookmark) => bookmark.url === activeTab.url);
    if (existing) {
      setBookmarks((current) => current.filter((bookmark) => bookmark.id !== existing.id));
      notify('Закладка удалена');
    } else {
      setBookmarks((current) => [{ id: makeId(), title: activeTab.title || hostname(activeTab.url), url: activeTab.url!, createdAt: Date.now() }, ...current]);
      notify('Страница добавлена в закладки');
    }
  }, [activeTab, bookmarks, notify]);

  const importBookmarks = useCallback(async (file: File) => {
    try {
      const imported = parseBookmarkImport(await file.text());
      const result = mergeBookmarkImport(bookmarks, bookmarkFolders, imported);
      setBookmarks(result.bookmarks);
      setBookmarkFolders(result.folders);
      notify(result.added ? `Импортировано закладок: ${result.added}` : 'Новых закладок не найдено');
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Не удалось импортировать закладки');
    }
  }, [bookmarkFolders, bookmarks, notify]);

  const exportBookmarks = useCallback(async (format: 'json' | 'html') => {
    const content = format === 'json' ? serializeBookmarks(bookmarks, bookmarkFolders) : serializeBookmarksHtml(bookmarks, bookmarkFolders);
    const filename = `neogara-bookmarks.${format}`;
    try {
      if (window.neogara?.saveTextFile) {
        const saved = await window.neogara.saveTextFile(filename, content);
        if (!saved) return;
      } else {
        const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/html' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      notify('Закладки экспортированы');
    } catch {
      notify('Не удалось экспортировать закладки');
    }
  }, [bookmarkFolders, bookmarks, notify]);

  const importPasswords = useCallback(async (file: File) => {
    try {
      const imported = parsePasswordCsv(await file.text());
      const result = mergePasswordImport(passwords, imported);
      setPasswords(result.passwords);
      if (result.added || result.updated) {
        notify(`Импортировано паролей: ${result.added}, обновлено: ${result.updated}${result.skipped ? `, пропущено: ${result.skipped}` : ''}`);
      } else {
        notify('Новых паролей не найдено');
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : 'Не удалось импортировать пароли');
    }
  }, [passwords, notify]);

  const exportPasswords = useCallback(async () => {
    if (!passwords.length) {
      notify('Нет сохранённых паролей для экспорта');
      return;
    }
    const content = serializePasswordsCsv(passwords);
    const filename = `neogara-passwords-${new Date().toISOString().slice(0, 10)}.csv`;
    try {
      if (window.neogara?.saveTextFile) {
        const saved = await window.neogara.saveTextFile(filename, content);
        if (!saved) return;
      } else {
        const blob = new Blob([content], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      notify('Пароли экспортированы в CSV (без шифрования)');
    } catch {
      notify('Не удалось экспортировать пароли');
    }
  }, [passwords, notify]);

  const addPassword = useCallback((draft: PasswordDraft) => {
    const url = draft.url.trim();
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`;
    setPasswords((current) => mergePasswordImport(current, [{ ...draft, url: withScheme }]).passwords);
  }, []);

  const removePassword = useCallback((id: string) => {
    setPasswords((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const createBookmarkFolder = useCallback((name: string) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    setBookmarkFolders((current) => [...current, { id: makeId(), name: cleanName, createdAt: Date.now() }]);
    notify(`Папка «${cleanName}» создана`);
  }, [notify]);

  const updateBookmarkFolder = useCallback((id: string, name: string) => {
    const cleanName = name.trim();
    if (!cleanName) return;
    setBookmarkFolders((current) => current.map((folder) => folder.id === id ? { ...folder, name: cleanName } : folder));
  }, []);

  const deleteBookmarkFolder = useCallback((id: string) => {
    const folder = bookmarkFolders.find((item) => item.id === id);
    if (!folder || !window.confirm(`Удалить папку «${folder.name}»? Закладки останутся без папки.`)) return;
    setBookmarkFolders((current) => current.filter((item) => item.id !== id));
    setBookmarks((current) => current.map((bookmark) => {
      if (bookmark.folderId !== id) return bookmark;
      const next = { ...bookmark };
      delete next.folderId;
      return next;
    }));
    notify('Папка удалена');
  }, [bookmarkFolders, notify]);

  const moveBookmark = useCallback((id: string, folderId?: string) => {
    setBookmarks((current) => current.map((bookmark) => bookmark.id === id ? { ...bookmark, folderId } : bookmark));
  }, []);

  const controlDownload = useCallback((id: string, action: 'pause' | 'resume' | 'cancel') => {
    if (!isDesktop() || !window.neogara?.controlDownload) {
      notify('Пауза и отмена загрузок доступны в Electron; Tauri использует native download webview');
      return;
    }
    void window.neogara.controlDownload(id, action).then((handled) => {
      if (!handled) notify('Загрузка уже завершена или недоступна');
    }).catch(() => notify('Не удалось изменить загрузку'));
  }, [notify]);

  const removeDownload = useCallback((id: string) => {
    downloadPendingRef.current.delete(id);
    setDownloads((current) => current.filter((download) => download.id !== id));
  }, []);

  const updateSitePermission = useCallback((site: string, key: SitePermissionKey, choice: PermissionChoice | 'inherit') => {
    setSitePermissions((current) => {
      const existingRule = current[site]?.[key];
      if (choice === 'inherit' ? existingRule === undefined : existingRule === choice) return current;
      const rules = { ...current[site] };
      if (choice === 'inherit') delete rules[key];
      else rules[key] = choice;
      const next = { ...current };
      if (Object.keys(rules).length) next[site] = rules;
      else delete next[site];
      return next;
    });
  }, []);

  const updateDefaultPermission = useCallback((key: SitePermissionKey, choice: PermissionChoice) => {
    setSettings((current) => ({
      ...current,
      defaultPermissions: { ...current.defaultPermissions, [key]: choice },
    }));
  }, []);

  const removeSitePermissions = useCallback((site: string) => {
    setSitePermissions((current) => {
      if (!Object.prototype.hasOwnProperty.call(current, site)) return current;
      const next = { ...current };
      delete next[site];
      return next;
    });
  }, []);

  const openPermissions = useCallback(() => setPanel('permissions'), []);

  const loadReader = useCallback(async () => {
    const view = webviewRefs.current.get(activeTabId);
    if (!isDesktop() || !activeTab?.url || !view || !window.neogara?.getReaderContent) {
      notify('Режим чтения доступен в desktop-версии');
      return;
    }
    const request = ++readerRequestRef.current;
    setReaderContent(null);
    setReaderError(null);
    setReaderLoading(true);
    updateTab(activeTabId, { readingMode: true });
    try {
      const content = await window.neogara.getReaderContent(view.getWebContentsId());
      if (request === readerRequestRef.current) setReaderContent(content);
    } catch (error) {
      if (request === readerRequestRef.current) setReaderError(error instanceof Error ? error.message : 'Не удалось прочитать статью');
    } finally {
      if (request === readerRequestRef.current) setReaderLoading(false);
    }
  }, [activeTab, activeTabId, notify, updateTab]);

  const toggleReader = useCallback(() => {
    if (activeTab?.readingMode) {
      readerRequestRef.current += 1;
      updateTab(activeTabId, { readingMode: false });
      setReaderContent(null);
      setReaderError(null);
      setReaderLoading(false);
      return;
    }
    void loadReader();
  }, [activeTab?.readingMode, activeTabId, loadReader, updateTab]);

  const openExternal = useCallback(async (url: string) => {
    if (!isWebUrl(url)) return;
    if (window.neogara) await window.neogara.openExternal(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  // Stable wrappers keep the memoized ReaderView from rerendering its article
  // blocks for unrelated chrome state changes.
  const loadReaderRef = useRef(loadReader);
  const openExternalRef = useRef(openExternal);
  loadReaderRef.current = loadReader;
  openExternalRef.current = openExternal;
  const stableLoadReader = useCallback(() => {
    void loadReaderRef.current();
  }, []);
  const stableOpenExternal = useCallback((url: string) => {
    void openExternalRef.current(url);
  }, []);

  // Stable panel callbacks keep memoized panels from rerendering on unrelated
  // tab/chrome updates while still invoking the latest App handlers.
  const toggleBookmarkRef = useRef(toggleBookmark);
  const importBookmarksRef = useRef(importBookmarks);
  const exportBookmarksRef = useRef(exportBookmarks);
  toggleBookmarkRef.current = toggleBookmark;
  importBookmarksRef.current = importBookmarks;
  exportBookmarksRef.current = exportBookmarks;
  const stableToggleBookmark = useCallback(() => {
    toggleBookmarkRef.current();
  }, []);
  const stableImportBookmarks = useCallback((file: File) => {
    void importBookmarksRef.current(file);
  }, []);
  const stableExportBookmarks = useCallback((format: 'json' | 'html') => {
    void exportBookmarksRef.current(format);
  }, []);
  const removeBookmark = useCallback((id: string) => {
    setBookmarks((current) => current.filter((bookmark) => bookmark.id !== id));
  }, []);

  const openDownloadsFolder = useCallback(async () => {
    if (window.neogara) {
      try {
        await window.neogara.openDownloadsFolder();
      } catch {
        notify('Не удалось открыть папку загрузок');
      }
    } else notify('Папку загрузок можно открыть в desktop-версии Neogara');
  }, [notify]);

  const chooseDownloadFolder = useCallback(async () => {
    if (!window.neogara?.chooseDownloadFolder) {
      notify('Выбор папки загрузок доступен в desktop-версии');
      return;
    }
    try {
      const selected = await window.neogara.chooseDownloadFolder();
      if (selected) setSettings((current) => ({ ...current, downloadFolder: selected }));
    } catch {
      notify('Не удалось выбрать папку загрузок');
    }
  }, [notify]);

  const resetDownloadFolder = useCallback(() => {
    setSettings((current) => ({ ...current, downloadFolder: '' }));
  }, []);

  const clearHistory = useCallback(() => {
    if (!window.confirm('Очистить всю историю? Это действие нельзя отменить.')) return;
    setHistory([]);
    lastVisitRef.current.clear();
    removeStorage('neogara.history');
    notify('История очищена');
  }, [notify]);

  const removeHistoryEntry = useCallback((id: string) => {
    setHistory((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const removeHistoryEntries = useCallback((ids: string[]) => {
    const removed = new Set(ids);
    setHistory((current) => current.filter((entry) => !removed.has(entry.id)));
  }, []);

  const toggleBookmarkForEntry = useCallback((entry: HistoryEntry) => {
    const existing = bookmarks.find((bookmark) => bookmark.url === entry.url);
    if (existing) {
      setBookmarks((current) => current.filter((bookmark) => bookmark.id !== existing.id));
      notify('Закладка удалена');
    } else {
      setBookmarks((current) => [{ id: makeId(), title: entry.title || hostname(entry.url), url: entry.url, createdAt: Date.now() }, ...current]);
      notify('Страница добавлена в закладки');
    }
  }, [bookmarks, notify]);

  const openHistoryInNewTab = useCallback((url: string) => {
    openNewTabRef.current(url, false);
  }, []);

  const clearData = useCallback(() => {
    if (!window.confirm('Очистить историю и все закладки? Это действие нельзя отменить.')) return;
    setHistory([]);
    setBookmarks([]);
    setBookmarkFolders([]);
    lastVisitRef.current.clear();
    removeStorage('neogara.history');
    removeStorage('neogara.bookmarks');
    removeStorage('neogara.bookmarkFolders');
    notify('История, закладки и папки очищены');
  }, [notify]);

  const clearSiteData = useCallback(async () => {
    if (!window.neogara?.clearBrowsingData) {
      notify('Очистка native-данных доступна в desktop-версии');
      return;
    }
    if (!window.confirm('Очистить cookies, кэш и данные сайтов во всех обычных вкладках? Закладки и настройки останутся.')) return;
    try {
      await window.neogara.clearBrowsingData();
      notify('Данные сайтов и кэш очищены');
    } catch {
      notify('Не удалось очистить данные сайтов');
    }
  }, [notify]);

  const resetSettings = useCallback(() => {
    if (!window.confirm('Сбросить все настройки Neogara? Личные данные останутся без изменений.')) return;
    setSettings(createDefaultSettings());
    notify('Настройки сброшены');
  }, [notify]);

  useEffect(() => {
    if (settings.restoreTabs) writeStorage('neogara.tabs', tabs.filter((tab) => !tab.incognito));
  }, [tabs, settings.restoreTabs]);
  useEffect(() => writeStorage('neogara.history', history), [history]);
  useEffect(() => writeStorage('neogara.bookmarks', bookmarks), [bookmarks]);
  useEffect(() => writeStorage('neogara.passwords', passwords), [passwords]);
  useEffect(() => writeStorage('neogara.bookmarkFolders', bookmarkFolders), [bookmarkFolders]);
  useEffect(() => writeStorage('neogara.tabGroups', tabGroups), [tabGroups]);
  useEffect(() => {
    writeStorage('neogara.permissions', sitePermissions);
    if (!window.neogara?.setSitePermissions) return;
    void window.neogara.setSitePermissions(sitePermissions).catch(() => {
      notify('Не удалось сохранить разрешения сайтов');
    });
  }, [notify, sitePermissions]);
  useEffect(() => {
    if (!window.neogara?.setDefaultPermissions) return;
    void window.neogara.setDefaultPermissions(settings.defaultPermissions).catch(() => {
      notify('Не удалось сохранить разрешения по умолчанию');
    });
  }, [notify, settings.defaultPermissions]);
  useEffect(() => {
    if (!window.neogara?.setPageZoom) return;
    void window.neogara.setPageZoom(settings.pageZoom).catch(() => {
      notify('Не удалось изменить масштаб страниц');
    });
  }, [notify, settings.pageZoom]);
  useEffect(() => {
    if (!window.neogara?.setDownloadFolder) return;
    void window.neogara.setDownloadFolder(settings.downloadFolder).catch(() => {
      notify('Не удалось сохранить папку загрузок');
    });
  }, [notify, settings.downloadFolder]);
  useEffect(() => {
    let mounted = true;
    const bridge = window.neogara;
    if (!bridge || !isDesktop()) {
      setSupportedPermissions([]);
      return () => { mounted = false; };
    }
    // Electron can answer immediately; Tauri asks Rust which PermissionKind
    // variants its platform backend actually supports.
    setSupportedPermissions(nativeKind === 'electron' ? SITE_PERMISSION_KEYS : []);
    if (bridge.getPermissionCapabilities) {
      void bridge.getPermissionCapabilities().then((keys) => {
        if (mounted) setSupportedPermissions(keys);
      }).catch(() => {
        if (mounted) setSupportedPermissions([]);
      });
    }
    return () => { mounted = false; };
  }, [nativeKind]);
  useEffect(() => {
    writeStorage('neogara.settings', settings);
  }, [settings]);
  useEffect(() => {
    const media = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
    let appliedKeys: string[] = [];
    const removeCustomVars = () => {
      for (const key of appliedKeys) document.documentElement.style.removeProperty(key);
      appliedKeys = [];
    };
    const applyTheme = () => {
      const theme = settings.theme === 'system'
        ? (media?.matches ? 'dark' : 'light')
        : settings.theme;
      const root = document.documentElement;
      root.dataset.theme = theme;
      removeCustomVars();
      const vars = themeCssVariables(settings, theme);
      appliedKeys = Object.keys(vars);
      for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
    };
    applyTheme();
    if (settings.theme !== 'system' || !media) return removeCustomVars;
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', applyTheme);
      return () => {
        media.removeEventListener('change', applyTheme);
        removeCustomVars();
      };
    }
    media.addListener(applyTheme);
    return () => {
      media.removeListener(applyTheme);
      removeCustomVars();
    };
  }, [settings.accentColor, settings.surfaceColor, settings.theme]);
  useEffect(() => {
    if (!window.neogara?.setAdBlocker) return;
    void window.neogara.setAdBlocker(settings.adBlocker).catch(() => {
      notify('Не удалось изменить блокировщик рекламы');
    });
  }, [notify, settings.adBlocker]);
  useEffect(() => {
    if (!window.neogara?.setAdBlockExceptions) return;
    void window.neogara.setAdBlockExceptions(settings.adBlockExceptions).catch(() => {
      notify('Не удалось сохранить исключения блокировщика');
    });
  }, [notify, settings.adBlockExceptions]);
  useEffect(() => {
    if (groupFilter && !tabGroups.some((group) => group.id === groupFilter)) setGroupFilter(null);
  }, [groupFilter, tabGroups]);
  useEffect(() => {
    setAddress(displayAddress(activeTab?.url || null));
    setAddressFocused(false);
  }, [activeTabId, activeTab?.url]);
  // Keep the active tab visible when the strip overflows at extreme counts.
  useEffect(() => {
    if (!activeTabId) return;
    try {
      const selectorId = CSS.escape(activeTabId);
      document.querySelector(`[data-tab-id="${selectorId}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } catch {
      // scrollIntoView/CSS.escape unavailable (e.g. jsdom tests) — cosmetic only.
    }
  }, [activeTabId, tabs.length]);
  useEffect(() => {
    closeBrowserMenu();
  }, [activeTabId, closeBrowserMenu]);

  // Updates are silent: the desktop updater downloads in the background
  // and installs on quit; there is no banner to dismiss or confirm.

  useEffect(() => {
    if (!window.neogara?.onDownload) return;
    const pending = downloadPendingRef.current;
    let frame: number | null = null;
    const flush = () => {
      frame = null;
      if (!pending.size) return;
      const batch = [...pending.values()];
      pending.clear();
      setDownloads((current) => {
        let next = current;
        for (const entry of batch) {
          const index = next.findIndex((item) => item.id === entry.id);
          if (index < 0) {
            next = [entry, ...next];
            continue;
          }
          const existing = next[index];
          const keys = Object.keys(entry) as Array<keyof DownloadEntry>;
          const unchanged = keys.length === Object.keys(existing).length
            && keys.every((key) => Object.is(existing[key], entry[key]));
          if (unchanged) continue;
          if (next === current) next = next.slice();
          next[index] = entry;
        }
        return next;
      });
    };
    const schedule = () => {
      if (frame !== null) return;
      if (typeof requestAnimationFrame !== 'function') {
        flush();
        return;
      }
      frame = requestAnimationFrame(flush);
    };
    const removeListener = window.neogara.onDownload((event: NeogaraDownloadEvent) => {
      const { type: _type, incognito, ...entry } = event;
      if (incognito) return;
      pending.set(entry.id, entry);
      schedule();
    });
    return () => {
      if (frame !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frame);
      }
      frame = null;
      pending.clear();
      removeListener?.();
    };
  }, []);
  useEffect(() => {
    if (!window.neogara?.onPermissionRequest) return;
    const removeListener = window.neogara.onPermissionRequest((event) => {
      if (promptedPermissionsRef.current.has(event.id)) return;
      promptedPermissionsRef.current.add(event.id);
      const label = event.permission === 'media' ? 'камеру и микрофон' : permissionPromptLabel(event.permission);
      const allowed = window.confirm(`Разрешить ${label} для ${event.origin}?`);
      const response = window.neogara?.respondToPermission?.(event.id, allowed);
      void Promise.resolve(response).catch(() => notify('Не удалось ответить на запрос разрешения')).finally(() => promptedPermissionsRef.current.delete(event.id));
    });
    if (window.neogara.permissionsReady) void window.neogara.permissionsReady().catch(() => {});
    return removeListener;
  }, [notify]);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.dataset?.shortcutCapture === 'true') return;
      if (event.key.toLowerCase() === 'f11') {
        event.preventDefault();
        void toggleFullscreen();
        return;
      }
      const shortcuts = settings.shortcuts;
      for (const action of SHORTCUT_ACTIONS) {
        if (!matchesShortcut(event, action, shortcuts)) continue;
        event.preventDefault();
        switch (action) {
          case 'address':
          case 'search':
            addressRef.current?.focus();
            addressRef.current?.select();
            break;
          case 'newTab': openNewTab(); break;
          case 'incognito': openIncognitoTab(); break;
          case 'closeTab': if (activeTabId) closeTab(activeTabId); break;
          case 'bookmark': toggleBookmark(); break;
          case 'history': setPanel('history'); break;
          case 'settings': openSettings(); break;
          case 'tabSearch':
            setTabSearchOpen(true);
            setPanel(null);
            setTabMenu(null);
            break;
          case 'nextTab':
          case 'previousTab': {
            const navigationTabs = orderTabs(tabs);
            if (!navigationTabs.length) break;
            const index = navigationTabs.findIndex((tab) => tab.id === activeTabId);
            const direction = action === 'nextTab' ? 1 : -1;
            const next = (index + direction + navigationTabs.length) % navigationTabs.length;
            setActiveTabId(navigationTabs[next].id);
            break;
          }
          case 'reload': reload(); break;
          case 'back': goBack(); break;
          case 'forward': goForward(); break;
        }
        return;
      }
      if (event.key === 'Escape') {
        setPanel(null);
        setTabSearchOpen(false);
        setTabMenu(null);
        setAddressFocused(false);
        addressRef.current?.blur();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTabId, closeTab, goBack, goForward, openIncognitoTab, openNewTab, openSettings, reload, settings.shortcuts, tabs, toggleBookmark, toggleFullscreen]);

  useEffect(() => {
    const onWheel = (event: WheelEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      changePageZoom(event.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [changePageZoom]);

  return (
    <div className="browser-shell">
      <header className="chrome">
          <div className="tabstrip" data-tauri-drag-region="deep">
            <div className="tabs" role="tablist" aria-label="Вкладки" data-tauri-drag-region={false}>
            {visibleTabs.map((tab) => (
              <MemoizedBrowserTab
                key={tab.id}
                tab={tab}
                group={tab.groupId ? tabGroupsById.get(tab.groupId) : undefined}
                active={tab.id === activeTabId}
                onSelect={stableSelectTab}
                onClose={stableCloseTab}
                onOpenMenu={stableOpenTabMenu}
              />
            ))}
          </div>
          {tabGroups.length > 0 && <select className="tab-group-filter no-drag" data-tauri-drag-region={false} value={groupFilter || 'all'} onChange={(event) => changeGroupFilter(event.target.value)} aria-label="Фильтр групп вкладок"><option value="all">Все группы</option>{tabGroups.map((group) => <option value={group.id} key={group.id}>{group.name}</option>)}</select>}
          <button className="new-tab-button no-drag" data-tauri-drag-region={false} onClick={() => openNewTab()} title={`Новая вкладка (${shortcutLabel(settings.shortcuts.newTab)})`} aria-label="Новая вкладка"><Plus size={17} /></button>
          <button className="new-tab-button no-drag" data-tauri-drag-region={false} onClick={() => { setTabSearchOpen(true); setPanel(null); }} title={`Поиск по вкладкам (${shortcutLabel(settings.shortcuts.tabSearch)})`} aria-label="Поиск по вкладкам"><Search size={16} /></button>
          <button
            className={`new-tab-button incognito-button no-drag ${activeTab?.incognito ? 'active' : ''}`}
            data-tauri-drag-region={false}
            onClick={openIncognitoTab}
            disabled={!isDesktop()}
            title={isDesktop() ? `Новая инкогнито-вкладка (${shortcutLabel(settings.shortcuts.incognito)})` : 'Инкогнито доступно в desktop-версии'}
            aria-label="Новая инкогнито-вкладка"
          ><EyeOff size={16} /></button>
          <div className="window-controls no-drag" data-tauri-drag-region={false}>
            <button onClick={() => window.neogara?.minimize()} title="Свернуть" aria-label="Свернуть"><Minus size={15} /></button>
            <button onClick={() => window.neogara?.maximize()} title="Развернуть" aria-label="Развернуть"><Square size={12} /></button>
            <button className="window-close" onClick={() => window.neogara?.close()} title="Закрыть" aria-label="Закрыть"><X size={16} /></button>
          </div>
        </div>

        <div className="toolbar">
          <div className="toolbar-nav">
            {settings.showHomeButton && <IconButton label="Домашняя страница" onClick={openHome}><Home size={17} /></IconButton>}
            <IconButton label={`Назад (${shortcutLabel(settings.shortcuts.back)})`} onClick={goBack} disabled={!activeTab?.canGoBack && isDesktop()}><ArrowLeft size={18} /></IconButton>
            <IconButton label={`Вперёд (${shortcutLabel(settings.shortcuts.forward)})`} onClick={goForward} disabled={!activeTab?.canGoForward && isDesktop()}><ArrowRight size={18} /></IconButton>
            <IconButton label={`Обновить (${shortcutLabel(settings.shortcuts.reload)})`} onClick={reload} disabled={!activeTab?.url || isInternalTab(activeTab)}><RotateCw size={17} className={activeTab?.loading ? 'spinning' : ''} /></IconButton>
          </div>
          <form
            className={`address-bar ${addressFocused ? 'focused' : ''}`}
            onSubmit={(event) => { event.preventDefault(); navigate(address); }}
          >
            <span className="address-security">{activeTab?.url?.startsWith('https:') ? <Lock size={15} /> : <Globe2 size={15} />}</span>
            <input
              ref={addressRef}
              value={address}
              onChange={(event) => setAddress(event.target.value)}
              onFocus={() => setAddressFocused(true)}
              onBlur={() => setTimeout(() => setAddressFocused(false), 120)}
              aria-label="Адресная строка"
              spellCheck={false}
              autoCapitalize="none"
            />
            {address && <button type="button" className="address-clear" onClick={() => { setAddress(''); addressRef.current?.focus(); }} aria-label="Очистить адрес"><X size={14} /></button>}
            <button type="submit" className="address-go" aria-label="Перейти"><ArrowRight size={16} /></button>
          </form>
          <div className="toolbar-actions">
            <IconButton
              label={activeTab?.incognito ? 'Закладки недоступны в инкогнито' : isBookmarked ? `Удалить закладку (${shortcutLabel(settings.shortcuts.bookmark)})` : `Добавить в закладки (${shortcutLabel(settings.shortcuts.bookmark)})`}
              onClick={toggleBookmark}
              active={isBookmarked}
              disabled={activeTab?.incognito}
              className="bookmark-button"
            ><Star size={18} fill={isBookmarked ? 'currentColor' : 'none'} /></IconButton>
            <span className="browser-menu-wrap">
              <button
                type="button"
                ref={menuButtonRef}
                className={`icon-button browser-menu-button${menuOpen ? ' active' : ''}${downloadedUpdateVersion !== null || availableUpdateVersion !== null ? ' has-update' : ''}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={downloadedUpdateVersion !== null ? 'Меню (обновление готово)' : availableUpdateVersion !== null ? 'Меню (доступно обновление)' : downloadingUpdate ? 'Меню (загружается обновление)' : 'Меню'}
                title="Меню"
                onClick={toggleBrowserMenu}
              >
                <MoreHorizontal size={18} />
              </button>
              {menuOpen && (
                <>
                  <div className="menu-scrim" onClick={closeBrowserMenu} />
                  <div className="browser-menu" role="menu" aria-label="Меню браузера" onKeyDown={handleMenuKeyDown}>
                    {menuView === 'extensions' ? (
                      <>
                        <button type="button" className="browser-menu-back" onClick={() => setMenuView('main')}>
                          <ArrowLeft size={14} /> Назад
                        </button>
                        <ExtensionsPopup
                          onManage={() => {
                            closeBrowserMenu();
                            openExtensions();
                          }}
                          onOpenOptions={(id) => {
                            closeBrowserMenu();
                            void window.neogara?.openExtensionOptions?.(id);
                          }}
                        />
                      </>
                    ) : (
                      <>
                        {(downloadedUpdateVersion !== null || availableUpdateVersion !== null || downloadingUpdate) && (
                          <>
                            {downloadedUpdateVersion !== null && (
                              <button
                                type="button"
                                role="menuitem"
                                className="browser-menu-item browser-menu-update"
                                onClick={() => { applyReadyUpdate(); closeBrowserMenu(); }}
                              >
                                <RotateCw size={16} />Перезапустить для обновления<span className="menu-item-hint">{downloadedUpdateVersion}</span>
                              </button>
                            )}
                            {availableUpdateVersion !== null && (
                              <button
                                type="button"
                                role="menuitem"
                                className="browser-menu-item browser-menu-update"
                                onClick={() => { downloadReadyUpdate(); closeBrowserMenu(); }}
                              >
                                <RotateCw size={16} />{`Обновление ${availableUpdateVersion} доступно`}<span className="menu-item-hint">загрузить</span>
                              </button>
                            )}
                            {downloadingUpdate && (
                              <button
                                type="button"
                                role="menuitem"
                                className="browser-menu-item browser-menu-update"
                                disabled
                              >
                                <RotateCw size={16} />{`Загрузка обновления… ${downloadingUpdate.percent}%`}
                              </button>
                            )}
                            <div className="browser-menu-divider" role="separator" />
                          </>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${activeTab?.readingMode ? ' active' : ''}`}
                          disabled={!activeTab?.url || !isWebUrl(activeTab.url)}
                          onClick={() => { toggleReader(); closeBrowserMenu(); }}
                        >
                          <BookOpen size={16} />{activeTab?.readingMode ? 'Выйти из режима чтения' : 'Режим чтения'}
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${activeTab && pipTabIds.includes(activeTab.id) ? ' active' : ''}`}
                          disabled={!isDesktop() || !activeTab?.url || !isWebUrl(activeTab.url)}
                          onClick={() => { void togglePictureInPicture(); closeBrowserMenu(); }}
                        >
                          <PictureInPicture2 size={16} />{activeTab && pipTabIds.includes(activeTab.id) ? 'Вернуть видео в вкладку' : 'Открыть видео в picture-in-picture'}
                        </button>
                        <div className="browser-menu-divider" role="separator" />
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${panel === 'permissions' ? ' active' : ''}`}
                          onClick={() => { openPermissions(); closeBrowserMenu(); }}
                        >
                          <ShieldCheck size={16} />Разрешения сайтов
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${panel === 'history' ? ' active' : ''}`}
                          onClick={() => { setPanel(panel === 'history' ? null : 'history'); closeBrowserMenu(); }}
                        >
                          <History size={16} />История<span className="menu-item-hint">{shortcutLabel(settings.shortcuts.history)}</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${panel === 'bookmarks' ? ' active' : ''}`}
                          onClick={() => { setPanel(panel === 'bookmarks' ? null : 'bookmarks'); closeBrowserMenu(); }}
                        >
                          <BookmarkIcon size={16} />Закладки
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${panel === 'downloads' ? ' active' : ''}`}
                          onClick={() => { setPanel(panel === 'downloads' ? null : 'downloads'); closeBrowserMenu(); }}
                        >
                          <Download size={16} />Загрузки
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          className="browser-menu-item"
                          onClick={() => setMenuView('extensions')}
                        >
                          <Puzzle size={16} />Расширения
                        </button>
                        <div className="browser-menu-divider" role="separator" />
                        <button
                          type="button"
                          role="menuitem"
                          className={`browser-menu-item${activeTab && isSettingsTab(activeTab) ? ' active' : ''}`}
                          onClick={() => { openSettings(); closeBrowserMenu(); }}
                        >
                          <SettingsIcon size={16} />Настройки<span className="menu-item-hint">{shortcutLabel(settings.shortcuts.settings)}</span>
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </span>
          </div>
        </div>
        <div className={`loading-line ${activeTab?.loading ? 'visible' : ''}`}><span /></div>
        {settings.showBookmarksBar && activeTab?.url && isWebUrl(activeTab.url) && (
          <div className="bookmarks-bar">
            {bookmarks.length ? bookmarks.slice(0, 8).map((bookmark) => <button key={bookmark.id} onClick={() => navigate(bookmark.url)}><BookmarkIcon size={12} /><span>{bookmark.title || hostname(bookmark.url)}</span></button>) : <span className="bookmarks-empty">Сохраняй важные страницы звёздочкой</span>}
          </div>
        )}
      </header>
      {updateBannerVersion && !updateBannerSnoozed && (
        <div className="update-banner" role="region" aria-label="Обновление Neogara">
          <RotateCw size={16} aria-hidden="true" />
          <span className="update-banner-text">
            {downloadedUpdateVersion
              ? `Обновление ${downloadedUpdateVersion} готово к установке`
              : downloadingUpdate
                ? `Загрузка обновления ${downloadingUpdate.version}… ${downloadingUpdate.percent}%`
                : `Доступно обновление ${availableUpdateVersion}`}
          </span>
          {downloadingUpdate && (
            <span className="update-banner-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={downloadingUpdate.percent} aria-label="Прогресс загрузки обновления">
              <span style={{ width: `${downloadingUpdate.percent}%` }} />
            </span>
          )}
          {downloadedUpdateVersion && (
            <button type="button" className="update-banner-button" onClick={applyReadyUpdate}>Перезапустить</button>
          )}
          {!downloadedUpdateVersion && !downloadingUpdate && availableUpdateVersion && (
            <button type="button" className="update-banner-button" onClick={downloadReadyUpdate}>Загрузить</button>
          )}
          <button type="button" className="update-banner-later" onClick={() => snoozeUpdate(updateBannerVersion)}>Позже</button>
        </div>
      )}


      <div className="browser-content">
        {tabs.map((tab) => {
          if (!tab.url || isInternalTab(tab)) return null;
          // Restored tabs get a webview only after their first activation;
          // suspended tabs render a placeholder until clicked again.
          if (!materializedTabIds.has(tab.id)) return null;
          if (suspendedTabIds.has(tab.id)) {
            return (
              <div
                key={tab.id}
                className={`tab-suspended-placeholder${tab.id === activeTabId ? ' is-active' : ''}`}
                role="status"
              >
                <Zap size={28} />
                <p>Вкладка приостановлена, чтобы освободить память</p>
                <span>Нажмите на вкладку выше, чтобы открыть её снова</span>
              </div>
            );
          }
          if (nativeKind === 'tauri') {
            return (
              <MemoizedTauriWebviewTab
                key={tab.id}
                tab={tab}
                active={tab.id === activeTabId && !nativeOverlay}
                register={registerWebview}
                onUpdate={updateTab}
                onVisit={stableRecordVisit}
                onNewTab={stableOpenNewTab}
                onNavigate={stableNavigate}
                openInNewTab={settings.openLinksInNewTab}
              />
            );
          }
          if (nativeKind === 'electron') {
            return (
              <MemoizedWebviewTab
                key={tab.id}
                tab={tab}
                active={tab.id === activeTabId && !nativeOverlay}
                register={registerWebview}
                onUpdate={updateTab}
                onVisit={stableRecordVisit}
                onNewTab={stableOpenNewTab}
                onNavigate={stableNavigate}
                openInNewTab={settings.openLinksInNewTab}
                onReady={stableWebviewReady}
                onMediaState={stableMediaState}
              />
            );
          }
          return <MemoizedIframeTab key={tab.id} tab={tab} active={tab.id === activeTabId && !nativeOverlay} onUpdate={updateTab} onVisit={stableRecordVisit} />;
        })}

        {activeTab && isSettingsTab(activeTab) && (
          <section className="settings-tab-page" aria-label="Настройки">
            <button type="button" className="panel-close icon-button settings-tab-close" onClick={() => closeTab(activeTab.id)} aria-label="Закрыть настройки"><X size={18} /></button>
            <SettingsPanel
              settings={settings}
              onChange={setSettings}
              onClearData={clearData}
              onClearHistory={clearHistory}
              onClearSiteData={clearSiteData}
              onResetSettings={resetSettings}
              onChooseDownloadFolder={chooseDownloadFolder}
              onResetDownloadFolder={resetDownloadFolder}
              onOpenDownloadsFolder={openDownloadsFolder}
              onOpenIncognito={openIncognitoTab}
              onOpenPermissions={openPermissions}
              onOpenExtensions={openExtensions}
              currentUrl={null}
              desktop={isDesktop()}
              nativeKind={nativeKind}
              adBlockerSupported={nativeKind === 'electron'}
              updateState={updateState}
              updateHistory={updateHistory}
              updateCheckLog={updateCheckLog}
              onCheckForUpdates={checkForUpdatesNow}
              onDownloadUpdate={downloadReadyUpdate}
              onApplyUpdate={applyReadyUpdate}
              passwords={passwords}
              onImportPasswords={importPasswords}
              onExportPasswords={exportPasswords}
              onAddPassword={addPassword}
              onRemovePassword={removePassword}
            />
          </section>
        )}

        {activeTab && isExtensionsTab(activeTab) && (
          <section className="settings-tab-page" aria-label="Расширения">
            <button type="button" className="panel-close icon-button settings-tab-close" onClick={() => closeTab(activeTab.id)} aria-label="Закрыть расширения"><X size={18} /></button>
            <ExtensionsPanel onOpenExternal={stableOpenNewTab} />
          </section>
        )}

        {activeTab?.readingMode && activeTab.url && <ReaderView tab={activeTab} content={readerContent} loading={readerLoading} error={readerError} onClose={toggleReader} onRetry={stableLoadReader} onOpenExternal={stableOpenExternal} />}
        {activeTab && !activeTab.url && <MemoizedStartPage key={activeTab.id} onNavigate={stableNavigate} />}
        {activeTab?.error && (
          <div className="error-page">
            <div className="error-card"><span className="error-icon"><XCircle size={28} /></span><span className="section-eyebrow">НЕ ПОЛУЧИЛОСЬ</span><h2>Страница не загрузилась</h2><p>{activeTab.error}</p><div className="error-actions"><button className="primary-button" onClick={reload}><RotateCw size={16} /> Попробовать снова</button><button className="secondary-button" onClick={() => activeTab.url && openExternal(activeTab.url)}><ExternalLink size={16} /> Открыть в системе</button></div></div>
          </div>
        )}
        {!isDesktop() && activeTab?.url && !isInternalTab(activeTab) && !activeTab.error && !activeTab.readingMode && <div className="web-preview-note"><span><Zap size={13} /> Веб-превью</span><p>Некоторые сайты блокируют встраивание. Для полной версии запусти desktop.</p><button onClick={() => activeTab.url && openExternal(activeTab.url)}>Открыть в новой вкладке <ExternalLink size={13} /></button></div>}
      </div>

      {panel && panel !== 'settings' && (
        <div className="panel-scrim" onClick={() => setPanel(null)}>
          <aside className={`side-panel ${panel === 'history' ? 'history-side-panel' : ''}`} onClick={(event) => event.stopPropagation()}>
            <button className="panel-close icon-button" onClick={() => setPanel(null)} aria-label="Закрыть панель"><X size={18} /></button>
            {panel === 'history' && <HistoryPanel entries={history} bookmarkedUrls={bookmarkUrls} onNavigate={stableNavigate} onOpenInNewTab={openHistoryInNewTab} onRemove={removeHistoryEntry} onRemoveMany={removeHistoryEntries} onToggleBookmark={toggleBookmarkForEntry} onClear={clearHistory} historyShortcut={shortcutLabel(settings.shortcuts.history)} />}
            {panel === 'bookmarks' && <BookmarksPanel
              bookmarks={bookmarks}
              folders={bookmarkFolders}
              currentUrl={activeTab?.incognito ? null : (activeTab?.url || null)}
              onNavigate={stableNavigate}
              onRemove={removeBookmark}
              onAdd={stableToggleBookmark}
              onImport={stableImportBookmarks}
              onExport={stableExportBookmarks}
              onCreateFolder={createBookmarkFolder}
              onUpdateFolder={updateBookmarkFolder}
              onDeleteFolder={deleteBookmarkFolder}
              onMoveBookmark={moveBookmark}
            />}
            {panel === 'downloads' && <DownloadsPanel downloads={downloads} onOpenFolder={openDownloadsFolder} onControl={controlDownload} onRemove={removeDownload} desktop={isDesktop() && Boolean(window.neogara?.controlDownload)} />}
            {panel === 'permissions' && <PermissionsPanel currentUrl={activeTab?.url || null} permissions={sitePermissions} defaultPermissions={settings.defaultPermissions} supportedPermissions={supportedPermissions} desktop={isDesktop()} nativeKind={nativeKind} onChange={updateSitePermission} onDefaultChange={updateDefaultPermission} onRemove={removeSitePermissions} />}
          </aside>
        </div>
      )}

      {tabSearchOpen && <TabSearch tabs={orderedTabs} groups={tabGroups} activeTabId={activeTabId} onSelect={stableSelectTabFromSearch} onCloseTab={stableCloseTab} onClose={stableCloseTabSearch} />}
      {tabMenu && tabMenuTab && <TabContextMenu
        tab={tabMenuTab}
        groups={tabGroups}
        x={tabMenu.x}
        y={tabMenu.y}
        onClose={() => setTabMenu(null)}
        onCloseTab={closeTab}
        onTogglePin={togglePinTab}
        onAssignGroup={assignTabGroup}
        onCreateGroup={createTabGroup}
        onRenameGroup={renameTabGroup}
        onDeleteGroup={deleteTabGroup}
      />}
      {toast && <div className="toast"><span><Check size={15} /></span>{toast}</div>}
    </div>
  );
}
