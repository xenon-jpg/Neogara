export type SearchEngine = 'yandex' | 'google' | 'duckduckgo' | 'brave';
export type Theme = 'dark' | 'light' | 'system';
export type Panel = 'history' | 'bookmarks' | 'downloads' | 'permissions' | 'settings' | null;

export type ShortcutAction =
  | 'address'
  | 'search'
  | 'newTab'
  | 'incognito'
  | 'closeTab'
  | 'bookmark'
  | 'history'
  | 'settings'
  | 'tabSearch'
  | 'nextTab'
  | 'previousTab'
  | 'reload'
  | 'back'
  | 'forward';
export type ShortcutMap = Record<ShortcutAction, string>;

export interface TabGroup {
  id: string;
  name: string;
  color: string;
}

export interface Tab {
  id: string;
  title: string;
  url: string | null;
  incognito?: boolean;
  pinned?: boolean;
  groupId?: string;
  readingMode?: boolean;
  /** Internal Neogara page rendered by the embedder, not by a webview. */
  internalPage?: 'settings' | 'extensions';
  favicon?: string;
  loading: boolean;
  error?: string;
  canGoBack: boolean;
  canGoForward: boolean;
  reloadToken: number;
}

export interface InstalledExtension {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  loaded: boolean;
  /** Data URL of the manifest icon, when one could be read. */
  icon?: string;
  /** chrome-extension:// URL of the extension's own settings (options) page. */
  optionsUrl?: string;
}

export interface ExtensionActionResult {
  ok: boolean;
  error?: string;
  extension?: InstalledExtension;
  /** Manifest permissions to show before enabling (install without auto-enable). */
  permissions?: string[];
  /** True when the extension was downloaded but awaits the user's confirmation. */
  needsConfirmation?: boolean;
}

/** Firefox-style update behaviour: auto-download, ask first, or manual only. */
export type UpdatePolicy = 'auto' | 'ask' | 'manual';

/**
 * Live state of the desktop updater, broadcast by both shells
 * (Electron `update:state`, Tauri `update://state`).
 */
export type UpdateState =
  | { status: 'checking' }
  | { status: 'available'; version: string; downloaded: false }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'downloaded'; version: string; downloaded: true }
  | { status: 'uptodate' }
  | { status: 'error'; message: string };

/** One installed version recorded for Settings → О программе → История. */
export interface UpdateHistoryEntry {
  version: string;
  /** Epoch milliseconds when this version was first launched. */
  at: number;
}

/** One finished update check recorded for the About journal. */
export interface UpdateCheckLogEntry {
  /** Epoch milliseconds. */
  at: number;
  result: 'uptodate' | 'available' | 'downloaded' | 'error';
  version?: string;
}

export interface HistoryEntry {
  id: string;
  title: string;
  url: string;
  visitedAt: number;
}

export interface BookmarkFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  createdAt: number;
  folderId?: string;
}

export interface PasswordEntry {
  id: string;
  url: string;
  username: string;
  password: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

export type PermissionChoice = 'ask' | 'allow' | 'deny';
export type SitePermissionKey =
  | 'camera'
  | 'microphone'
  | 'notifications'
  | 'geolocation'
  | 'clipboardRead'
  | 'clipboardWrite'
  | 'displayCapture'
  | 'midi'
  | 'midiSysex'
  | 'sensors'
  | 'localFonts'
  | 'windowManagement'
  | 'pointerLock'
  | 'fileSystemAccess';
export type DefaultPermissionMap = Record<SitePermissionKey, PermissionChoice>;
export type SitePermissionMap = Record<string, Partial<Record<SitePermissionKey, PermissionChoice>>>;

export interface DownloadEntry {
  id: string;
  url: string;
  filename: string;
  state: 'progressing' | 'paused' | 'completed' | 'cancelled' | 'interrupted';
  receivedBytes: number;
  totalBytes: number;
  path?: string;
  error?: string;
}

export interface Settings {
  theme: Theme;
  /** Custom accent hex ('#rrggbb'); empty uses the built-in mode palette. */
  accentColor: string;
  /** Custom surface hex ('#rrggbb'); empty uses the built-in mode palette. */
  surfaceColor: string;
  searchEngine: SearchEngine;
  adBlocker: boolean;
  adBlockExceptions: string[];
  saveHistory: boolean;
  restoreTabs: boolean;
  showBookmarksBar: boolean;
  openLinksInNewTab: boolean;
  showHomeButton: boolean;
  homePageUrl: string;
  pageZoom: number;
  downloadFolder: string;
  defaultPermissions: DefaultPermissionMap;
  shortcuts: ShortcutMap;
  /** Update behaviour: auto-download, ask first, or manual checks only. */
  updatePolicy: UpdatePolicy;
}

export interface ReaderBlock {
  type: 'heading' | 'paragraph';
  text: string;
}

export interface ReaderContent {
  title: string;
  url: string;
  blocks: ReaderBlock[];
}

export interface NeogaraDownloadEvent extends DownloadEntry {
  type: 'started' | 'updated' | 'finished' | 'paused' | 'resumed' | 'cancelled';
  incognito?: boolean;
}

export type NeogaraViewId = number | string;

export interface NativeWebviewBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeWebviewRequest extends NativeWebviewBounds {
  label: string;
  url: string;
  incognito: boolean;
  active: boolean;
}

export interface NeogaraTabEvent {
  webContentsId: NeogaraViewId;
  type: 'started' | 'loaded' | 'navigated' | 'title' | 'error';
  url?: string;
  title?: string;
  error?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
}

export interface NeogaraOpenWindowEvent {
  webContentsId: NeogaraViewId;
  url: string;
  /** Explicit middle-click/Ctrl+click/context-menu actions always use a tab. */
  forceNewTab?: boolean;
}

export interface NeogaraZoomWheelEvent {
  webContentsId: NeogaraViewId;
  deltaY: number;
}

export interface PictureInPictureResult {
  active: boolean;
}

export interface NeogaraPictureInPictureEvent {
  webContentsId: NeogaraViewId;
  active: boolean;
  error?: string;
}

export interface NeogaraPermissionRequestEvent {
  id: string;
  origin: string;
  permission: string;
}
