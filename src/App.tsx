import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark as BookmarkIcon,
  Check,
  Download,
  ExternalLink,
  Globe2,
  History,
  Home,
  Lock,
  Minus,
  Plus,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  Square,
  Star,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import StartPage from './components/StartPage';
import { BookmarksPanel, DownloadsPanel, HistoryPanel, SettingsPanel } from './components/Panels';
import {
  displayUrl,
  hostname,
  initials,
  isWebUrl,
  makeId,
  resolveAddress,
} from './lib/browser';
import type {
  Bookmark,
  DownloadEntry,
  HistoryEntry,
  NeogaraDownloadEvent,
  NeogaraOpenWindowEvent,
  Panel,
  Settings,
  Tab,
} from './types';

const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  searchEngine: 'yandex',
  showBookmarksBar: false,
  openLinksInNewTab: true,
};

const WebViewTag = 'webview' as unknown as React.ElementType;
const isDesktop = typeof window !== 'undefined' && Boolean(window.neogara);

interface WebViewElement extends HTMLElement {
  src: string;
  getURL: () => string;
  getTitle: () => string;
  getWebContentsId: () => number;
  canGoBack: () => boolean;
  canGoForward: () => boolean;
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  stop: () => void;
}

interface WebViewEvent extends Event {
  url?: string;
  favicons?: string[];
  errorCode?: number;
  errorDescription?: string;
  validatedURL?: string;
  isMainFrame?: boolean;
}

function createTab(url: string | null = null): Tab {
  return {
    id: makeId(),
    title: url ? hostname(url) : 'Новая вкладка',
    url,
    loading: Boolean(url),
    canGoBack: false,
    canGoForward: false,
    reloadToken: 0,
  };
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value ? (JSON.parse(value) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The browser can still be used when storage is unavailable (private mode).
  }
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing else is required when storage is unavailable.
  }
}

function loadTabs(): Tab[] {
  const saved = readStorage<Tab[]>('neogara.tabs', []);
  if (!Array.isArray(saved) || saved.length === 0) return [createTab()];
  const restored = saved
    .filter((tab) => tab && typeof tab.id === 'string' && (tab.url === null || isWebUrl(tab.url)))
    .map((tab) => ({ ...createTab(tab.url), ...tab, loading: Boolean(tab.url), error: undefined, reloadToken: 0 }));
  return restored.length ? restored : [createTab()];
}

function loadSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...readStorage<Partial<Settings>>('neogara.settings', {}) };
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
  return <span className="tab-favicon tab-favicon-fallback">{initials(tab.title)}</span>;
}

interface WebviewTabProps {
  tab: Tab;
  active: boolean;
  register: (id: string, element: WebViewElement | null) => void;
  onUpdate: (id: string, patch: Partial<Tab>) => void;
  onVisit: (url: string, title?: string) => void;
  onNewTab: (url: string) => void;
  onNavigate: (url: string) => void;
  openInNewTab: boolean;
}

function WebviewTab({ tab, active, register, onUpdate, onVisit, onNewTab, onNavigate, openInNewTab }: WebviewTabProps) {
  const ref = useRef<WebViewElement | null>(null);
  const handlers = useRef({ onUpdate, onVisit, onNewTab, onNavigate, openInNewTab });
  handlers.current = { onUpdate, onVisit, onNewTab, onNavigate, openInNewTab };

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    register(tab.id, element);
    let registeredContentsId: number | null = null;

    const registerWindowHandler = () => {
      if (!window.neogara) return;
      try {
        const contentsId = element.getWebContentsId();
        if (registeredContentsId === contentsId) return;
        registeredContentsId = contentsId;
        void window.neogara.registerWebview(contentsId).catch(() => {
          registeredContentsId = null;
        });
      } catch {
        // The guest may not be attached yet; dom-ready will retry.
      }
    };

    const openWindow = (url: string) => {
      if (!isWebUrl(url)) return;
      if (handlers.current.openInNewTab) handlers.current.onNewTab(url);
      else handlers.current.onNavigate(url);
    };
    const openWindowEvent = (event: NeogaraOpenWindowEvent) => {
      try {
        if (event.webContentsId === element.getWebContentsId()) openWindow(event.url);
      } catch {
        // Ignore events from a guest that has already been destroyed.
      }
    };
    const removeOpenWindowListener = window.neogara?.onOpenWindow(openWindowEvent);

    const sync = () => {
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
      if (webUrl) handlers.current.onVisit(url, title || hostname(url));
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
      handlers.current.onUpdate(tab.id, { url, title: hostname(url), loading: true, error: undefined });
      handlers.current.onVisit(url, hostname(url));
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

    element.addEventListener('dom-ready', sync);
    element.addEventListener('did-start-loading', started);
    element.addEventListener('did-stop-loading', stopped);
    element.addEventListener('did-navigate', navigated);
    element.addEventListener('did-navigate-in-page', inPageNavigated);
    element.addEventListener('did-fail-load', failed);
    element.addEventListener('page-favicon-updated', favicon);

    return () => {
      removeOpenWindowListener?.();
      element.removeEventListener('dom-ready', sync);
      element.removeEventListener('did-start-loading', started);
      element.removeEventListener('did-stop-loading', stopped);
      element.removeEventListener('did-navigate', navigated);
      element.removeEventListener('did-navigate-in-page', inPageNavigated);
      element.removeEventListener('did-fail-load', failed);
      element.removeEventListener('page-favicon-updated', favicon);
      register(tab.id, null);
    };
  }, [tab.id, register]);

  return (
    <WebViewTag
      ref={ref}
      className={`page-frame webview-frame ${active ? 'is-active' : ''}`}
      src={tab.url}
      partition="persist:neogara"
      webpreferences="contextIsolation=yes, sandbox=yes, javascript=yes"
      aria-label={tab.title}
    />
  );
}

function IframeTab({ tab, active, onUpdate }: { tab: Tab; active: boolean; onUpdate: (id: string, patch: Partial<Tab>) => void }) {
  return (
    <iframe
      key={`${tab.id}-${tab.reloadToken}`}
      className={`page-frame iframe-frame ${active ? 'is-active' : ''}`}
      src={tab.url || 'about:blank'}
      title={tab.title}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
      referrerPolicy="no-referrer"
      onLoad={() => onUpdate(tab.id, { loading: false })}
    />
  );
}

export default function App() {
  const [tabs, setTabs] = useState<Tab[]>(loadTabs);
  const [activeTabId, setActiveTabId] = useState(() => tabs[0]?.id || '');
  const [address, setAddress] = useState('');
  const [addressFocused, setAddressFocused] = useState(false);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [history, setHistory] = useState<HistoryEntry[]>(() => readStorage('neogara.history', []));
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => readStorage('neogara.bookmarks', []));
  const [downloads, setDownloads] = useState<DownloadEntry[]>([]);
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, setToast] = useState<string | null>(null);
  const webviewRefs = useRef(new Map<string, WebViewElement>());
  const addressRef = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastVisitRef = useRef(new Map<string, number>());

  const activeTab = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  const isBookmarked = Boolean(activeTab?.url && bookmarks.some((bookmark) => bookmark.url === activeTab.url));

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const updateTab = useCallback((id: string, patch: Partial<Tab>) => {
    setTabs((current) => current.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)));
  }, []);

  const registerWebview = useCallback((id: string, element: WebViewElement | null) => {
    if (element) webviewRefs.current.set(id, element);
    else webviewRefs.current.delete(id);
  }, []);

  const recordVisit = useCallback((url: string, title?: string) => {
    if (!isWebUrl(url)) return;
    const now = Date.now();
    const previous = lastVisitRef.current.get(url) || 0;
    if (now - previous < 1800) return;
    lastVisitRef.current.set(url, now);
    setHistory((current) => {
      const entry: HistoryEntry = { id: makeId(), title: title || hostname(url), url, visitedAt: now };
      return [entry, ...current.filter((item) => item.url !== url)].slice(0, 200);
    });
  }, []);

  const openNewTab = useCallback((url: string | null = null) => {
    const tab = createTab(url);
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
    setAddress(url || '');
    setPanel(null);
    if (url) recordVisit(url, hostname(url));
  }, [recordVisit]);

  const navigate = useCallback((value: string, targetId?: string) => {
    const id = targetId || activeTabId;
    const resolved = resolveAddress(value, settings.searchEngine);
    if (!resolved) {
      if (value.trim()) notify('Не удалось распознать адрес. Попробуй другой формат.');
      return;
    }
    setTabs((current) => current.map((tab) => tab.id === id ? {
      ...tab,
      url: resolved,
      title: hostname(resolved),
      loading: true,
      error: undefined,
      canGoBack: false,
      canGoForward: false,
      reloadToken: tab.reloadToken + 1,
    } : tab));
    setActiveTabId(id);
    setAddress(resolved);
    setPanel(null);
    recordVisit(resolved, hostname(resolved));
  }, [activeTabId, notify, recordVisit, settings.searchEngine]);

  const closeTab = useCallback((id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    const remaining = tabs.filter((tab) => tab.id !== id);
    if (remaining.length === 0) {
      const tab = createTab();
      setTabs([tab]);
      setActiveTabId(tab.id);
    } else {
      setTabs(remaining);
      if (id === activeTabId) setActiveTabId(remaining[Math.max(0, index - 1)].id);
    }
    webviewRefs.current.delete(id);
  }, [activeTabId, tabs]);

  const goBack = useCallback(() => {
    const view = webviewRefs.current.get(activeTabId);
    if (view?.canGoBack()) view.goBack();
    else if (!isDesktop) window.history.back();
  }, [activeTabId]);

  const goForward = useCallback(() => {
    const view = webviewRefs.current.get(activeTabId);
    if (view?.canGoForward()) view.goForward();
    else if (!isDesktop) window.history.forward();
  }, [activeTabId]);

  const reload = useCallback(() => {
    if (!activeTab?.url) return;
    const view = webviewRefs.current.get(activeTabId);
    if (view) view.reload();
    else updateTab(activeTabId, { reloadToken: activeTab.reloadToken + 1, loading: true, error: undefined });
  }, [activeTab, activeTabId, updateTab]);

  const goHome = useCallback(() => {
    updateTab(activeTabId, { url: null, title: 'Новая вкладка', loading: false, error: undefined, canGoBack: false, canGoForward: false, favicon: undefined });
    setAddress('');
    setPanel(null);
  }, [activeTabId, updateTab]);

  const toggleBookmark = useCallback(() => {
    if (!activeTab?.url) {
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

  const openExternal = useCallback(async (url: string) => {
    if (!isWebUrl(url)) return;
    if (window.neogara) await window.neogara.openExternal(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  }, []);

  const openDownloadsFolder = useCallback(async () => {
    if (window.neogara) await window.neogara.openDownloadsFolder();
    else notify('Папку загрузок можно открыть в desktop-версии Neogara');
  }, [notify]);

  const clearHistory = useCallback(() => {
    if (!window.confirm('Очистить всю историю? Это действие нельзя отменить.')) return;
    setHistory([]);
    removeStorage('neogara.history');
    notify('История очищена');
  }, [notify]);

  const clearData = useCallback(() => {
    if (!window.confirm('Очистить историю и все закладки? Это действие нельзя отменить.')) return;
    setHistory([]);
    setBookmarks([]);
    removeStorage('neogara.history');
    removeStorage('neogara.bookmarks');
    notify('История и закладки очищены');
  }, [notify]);

  useEffect(() => writeStorage('neogara.tabs', tabs), [tabs]);
  useEffect(() => writeStorage('neogara.history', history), [history]);
  useEffect(() => writeStorage('neogara.bookmarks', bookmarks), [bookmarks]);
  useEffect(() => {
    writeStorage('neogara.settings', settings);
    document.documentElement.dataset.theme = settings.theme;
  }, [settings]);
  useEffect(() => {
    setAddress(activeTab?.url || '');
    setAddressFocused(false);
  }, [activeTabId, activeTab?.url]);
  useEffect(() => {
    if (!window.neogara?.onDownload) return;
    return window.neogara.onDownload((event: NeogaraDownloadEvent) => {
      const { type: _type, ...entry } = event;
      setDownloads((current) => {
        const exists = current.some((item) => item.id === entry.id);
        return exists ? current.map((item) => item.id === entry.id ? entry : item) : [entry, ...current];
      });
    });
  }, []);
  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      const command = event.ctrlKey || event.metaKey;
      if (command && (key === 'l' || key === 'k')) {
        event.preventDefault();
        addressRef.current?.focus();
        addressRef.current?.select();
      } else if (command && key === 't') {
        event.preventDefault();
        openNewTab();
      } else if (command && key === 'w') {
        event.preventDefault();
        if (activeTabId) closeTab(activeTabId);
      } else if (command && key === 'd') {
        event.preventDefault();
        toggleBookmark();
      } else if (command && key === 'h') {
        event.preventDefault();
        setPanel('history');
      } else if (command && key === ',') {
        event.preventDefault();
        setPanel('settings');
      } else if (command && key === 'tab') {
        event.preventDefault();
        const index = tabs.findIndex((tab) => tab.id === activeTabId);
        const direction = event.shiftKey ? -1 : 1;
        const next = (index + direction + tabs.length) % tabs.length;
        setActiveTabId(tabs[next].id);
      } else if (event.key === 'F5') {
        event.preventDefault();
        reload();
      } else if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        goBack();
      } else if (event.altKey && event.key === 'ArrowRight') {
        event.preventDefault();
        goForward();
      } else if (event.key === 'Escape') {
        setPanel(null);
        setAddressFocused(false);
        addressRef.current?.blur();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTabId, closeTab, goBack, goForward, openNewTab, reload, tabs, toggleBookmark]);

  const suggestions = useMemo(() => {
    const query = address.trim().toLowerCase();
    const source = [
      ...bookmarks.map((bookmark) => ({ title: bookmark.title, url: bookmark.url, type: 'bookmark' as const })),
      ...history.map((entry) => ({ title: entry.title, url: entry.url, type: 'history' as const })),
    ];
    const unique = source.filter((item, index) => source.findIndex((candidate) => candidate.url === item.url) === index);
    return unique.filter((item) => !query || `${item.title} ${item.url}`.toLowerCase().includes(query)).slice(0, 5);
  }, [address, bookmarks, history]);

  const resolvedAddress = resolveAddress(address, settings.searchEngine);

  return (
    <div className="browser-shell">
      <header className="chrome">
        <div className="tabstrip">
          <div className="tabs" role="tablist" aria-label="Вкладки">
            {tabs.map((tab) => (
              <div
                key={tab.id}
                className={`browser-tab ${tab.id === activeTabId ? 'active' : ''}`}
                role="tab"
                aria-selected={tab.id === activeTabId}
                onClick={() => setActiveTabId(tab.id)}
                onAuxClick={(event) => { if (event.button === 1) closeTab(tab.id); }}
              >
                <Favicon tab={tab} />
                <span className="tab-title">{tab.title || 'Новая вкладка'}</span>
                {tab.loading && <span className="tab-loading" />}
                <button className="tab-close" onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }} title="Закрыть вкладку" aria-label="Закрыть вкладку"><X size={13} /></button>
              </div>
            ))}
          </div>
          <button className="new-tab-button no-drag" onClick={() => openNewTab()} title="Новая вкладка (Ctrl+T)" aria-label="Новая вкладка"><Plus size={17} /></button>
          <div className="window-controls no-drag">
            <button onClick={() => window.neogara?.minimize()} title="Свернуть" aria-label="Свернуть"><Minus size={15} /></button>
            <button onClick={() => window.neogara?.maximize()} title="Развернуть" aria-label="Развернуть"><Square size={12} /></button>
            <button className="window-close" onClick={() => window.neogara?.close()} title="Закрыть" aria-label="Закрыть"><X size={16} /></button>
          </div>
        </div>

        <div className="toolbar">
          <div className="toolbar-nav">
            <IconButton label="Назад (Alt+←)" onClick={goBack} disabled={!activeTab?.canGoBack && isDesktop}><ArrowLeft size={18} /></IconButton>
            <IconButton label="Вперёд (Alt+→)" onClick={goForward} disabled={!activeTab?.canGoForward && isDesktop}><ArrowRight size={18} /></IconButton>
            <IconButton label="Обновить (F5)" onClick={reload} disabled={!activeTab?.url}><RotateCw size={17} className={activeTab?.loading ? 'spinning' : ''} /></IconButton>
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
              placeholder="Поиск или введите адрес"
              aria-label="Адресная строка"
              spellCheck={false}
              autoCapitalize="none"
            />
            {address && <button type="button" className="address-clear" onClick={() => { setAddress(''); addressRef.current?.focus(); }} aria-label="Очистить адрес"><X size={14} /></button>}
            <button type="submit" className="address-go" aria-label="Перейти"><ArrowRight size={16} /></button>
            {addressFocused && (
              <div className="address-suggestions" onMouseDown={(event) => event.preventDefault()}>
                {resolvedAddress && (
                  <button type="button" className="suggestion suggestion-primary" onClick={() => navigate(address)}>
                    <span className="suggestion-icon"><Search size={16} /></span>
                    <span><strong>{/^https?:\/\//i.test(address.trim()) || /^[^\s]+\.[^\s]+/.test(address.trim()) ? 'Перейти по адресу' : 'Найти в интернете'}</strong><small>{displayUrl(resolvedAddress)}</small></span>
                    <span className="suggestion-enter">↵</span>
                  </button>
                )}
                {suggestions.map((suggestion) => (
                  <button type="button" className="suggestion" key={`${suggestion.type}-${suggestion.url}`} onClick={() => navigate(suggestion.url)}>
                    <span className="suggestion-icon">{suggestion.type === 'bookmark' ? <BookmarkIcon size={15} /> : <History size={15} />}</span>
                    <span><strong>{suggestion.title || hostname(suggestion.url)}</strong><small>{displayUrl(suggestion.url)}</small></span>
                  </button>
                ))}
                {!resolvedAddress && suggestions.length === 0 && <div className="suggestions-empty">Начни вводить запрос или адрес</div>}
              </div>
            )}
          </form>
          <div className="toolbar-actions">
            <IconButton label={isBookmarked ? 'Удалить закладку (Ctrl+D)' : 'Добавить в закладки (Ctrl+D)'} onClick={toggleBookmark} active={isBookmarked} className="bookmark-button"><Star size={18} fill={isBookmarked ? 'currentColor' : 'none'} /></IconButton>
            <span className="toolbar-divider" />
            <IconButton label="История (Ctrl+H)" onClick={() => setPanel(panel === 'history' ? null : 'history')} active={panel === 'history'}><History size={18} /></IconButton>
            <IconButton label="Закладки" onClick={() => setPanel(panel === 'bookmarks' ? null : 'bookmarks')} active={panel === 'bookmarks'}><BookmarkIcon size={18} /></IconButton>
            <IconButton label="Загрузки" onClick={() => setPanel(panel === 'downloads' ? null : 'downloads')} active={panel === 'downloads'}><Download size={18} /></IconButton>
            <IconButton label="Настройки (Ctrl+,)" onClick={() => setPanel(panel === 'settings' ? null : 'settings')} active={panel === 'settings'}><SettingsIcon size={18} /></IconButton>
          </div>
        </div>
        <div className={`loading-line ${activeTab?.loading ? 'visible' : ''}`}><span /></div>
        {settings.showBookmarksBar && (
          <div className="bookmarks-bar">
            {bookmarks.length ? bookmarks.slice(0, 8).map((bookmark) => <button key={bookmark.id} onClick={() => navigate(bookmark.url)}><BookmarkIcon size={12} /><span>{bookmark.title || hostname(bookmark.url)}</span></button>) : <span className="bookmarks-empty">Сохраняй важные страницы звёздочкой</span>}
          </div>
        )}
      </header>

      <div className="browser-content">
        {tabs.map((tab) => tab.url ? isDesktop ? (
          <WebviewTab
            key={tab.id}
            tab={tab}
            active={tab.id === activeTabId}
            register={registerWebview}
            onUpdate={updateTab}
            onVisit={recordVisit}
            onNewTab={openNewTab}
            onNavigate={(url) => navigate(url, tab.id)}
            openInNewTab={settings.openLinksInNewTab}
          />
        ) : (
          <IframeTab key={tab.id} tab={tab} active={tab.id === activeTabId} onUpdate={updateTab} />
        ) : null)}

        {activeTab && !activeTab.url && <StartPage key={activeTab.id} onNavigate={(value) => navigate(value)} onOpenBookmarks={() => setPanel('bookmarks')} recent={history} />}
        {activeTab?.error && (
          <div className="error-page">
            <div className="error-card"><span className="error-icon"><XCircle size={28} /></span><span className="section-eyebrow">НЕ ПОЛУЧИЛОСЬ</span><h2>Страница не загрузилась</h2><p>{activeTab.error}</p><div className="error-actions"><button className="primary-button" onClick={reload}><RotateCw size={16} /> Попробовать снова</button><button className="secondary-button" onClick={() => activeTab.url && openExternal(activeTab.url)}><ExternalLink size={16} /> Открыть в системе</button></div></div>
          </div>
        )}
        {!isDesktop && activeTab?.url && !activeTab.error && <div className="web-preview-note"><span><Zap size={13} /> Веб-превью</span><p>Некоторые сайты блокируют встраивание. Для полной версии запусти desktop.</p><button onClick={() => activeTab.url && openExternal(activeTab.url)}>Открыть в новой вкладке <ExternalLink size={13} /></button></div>}
      </div>

      {panel && panel !== 'settings' && (
        <div className="panel-scrim" onClick={() => setPanel(null)}>
          <aside className="side-panel" onClick={(event) => event.stopPropagation()}>
            <button className="panel-close icon-button" onClick={() => setPanel(null)} aria-label="Закрыть панель"><X size={18} /></button>
            {panel === 'history' && <HistoryPanel entries={history} onNavigate={(url) => navigate(url)} onClear={clearHistory} />}
            {panel === 'bookmarks' && <BookmarksPanel bookmarks={bookmarks} currentUrl={activeTab?.url || null} onNavigate={(url) => navigate(url)} onRemove={(id) => setBookmarks((current) => current.filter((bookmark) => bookmark.id !== id))} onAdd={toggleBookmark} />}
            {panel === 'downloads' && <DownloadsPanel downloads={downloads} onOpenFolder={openDownloadsFolder} />}
          </aside>
        </div>
      )}

      {panel === 'settings' && (
        <div className="modal-scrim" onClick={() => setPanel(null)}>
          <div className="settings-modal" onClick={(event) => event.stopPropagation()}>
            <button className="panel-close icon-button" onClick={() => setPanel(null)} aria-label="Закрыть настройки"><X size={18} /></button>
            <SettingsPanel settings={settings} onChange={setSettings} onClearData={clearData} />
          </div>
        </div>
      )}

      {toast && <div className="toast"><span><Check size={15} /></span>{toast}</div>}
    </div>
  );
}
