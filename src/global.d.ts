import type {
  NativeWebviewBounds,
  NativeWebviewRequest,
  NeogaraDownloadEvent,
  NeogaraOpenWindowEvent,
  NeogaraPermissionRequestEvent,
  NeogaraPictureInPictureEvent,
  NeogaraTabEvent,
  NeogaraZoomWheelEvent,
  PictureInPictureResult,
  NeogaraViewId,
  ReaderContent,
  SitePermissionKey,
  SitePermissionMap,
  ExtensionActionResult,
  InstalledExtension,
  UpdateInfo,
} from './types';

export interface NeogaraBridge {
  platform: string;
  kind?: 'electron' | 'tauri';
  /** False selects the iframe fallback instead of a native browser view. */
  nativeWebviews?: boolean;
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  openDownloadsFolder: () => Promise<void>;
  registerWebview?: (webContentsId: number) => Promise<void>;
  webviewAudioPlaying?: (webContentsId: number) => Promise<boolean>;
  webviewHasFormInput?: (webContentsId: number) => Promise<boolean>;
  webviewScrollPosition?: (webContentsId: number) => Promise<{ x: number; y: number } | null>;
  /** Tauri-only native child-webview commands. Electron uses <webview> instead. */
  createWebview?: (request: NativeWebviewRequest) => Promise<void>;
  destroyWebview?: (label: string) => Promise<void>;
  setWebviewBounds?: (label: string, bounds: NativeWebviewBounds) => Promise<void>;
  setWebviewActive?: (label: string, active: boolean) => Promise<void>;
  navigateWebview?: (label: string, url: string) => Promise<void>;
  reloadWebview?: (label: string) => Promise<void>;
  goBackWebview?: (label: string) => Promise<void>;
  goForwardWebview?: (label: string) => Promise<void>;
  setAdBlocker?: (enabled: boolean) => Promise<void>;
  setAdBlockExceptions?: (exceptions: string[]) => Promise<string[]>;
  setSitePermissions?: (permissions: SitePermissionMap) => Promise<SitePermissionMap>;
  setDefaultPermissions?: (permissions: import('./types').DefaultPermissionMap) => Promise<import('./types').DefaultPermissionMap>;
  getPermissionCapabilities?: () => Promise<SitePermissionKey[]>;
  setPageZoom?: (factor: number) => Promise<void>;
  setDownloadFolder?: (folder: string) => Promise<string>;
  chooseDownloadFolder?: () => Promise<string | null>;
  clearBrowsingData?: () => Promise<void>;
  respondToPermission?: (id: string, allowed: boolean) => Promise<boolean>;
  permissionsReady?: () => Promise<boolean>;
  controlDownload?: (id: string, action: 'pause' | 'resume' | 'cancel') => Promise<boolean>;
  getReaderContent?: (webContentsId: NeogaraViewId) => Promise<ReaderContent>;
  togglePictureInPicture?: (webContentsId: NeogaraViewId) => Promise<PictureInPictureResult>;
  toggleFullscreen?: () => Promise<void>;
  saveTextFile: (filename: string, content: string) => Promise<boolean>;
  clearIncognito?: () => Promise<void>;
  listExtensions?: () => Promise<InstalledExtension[]>;
  openExtensionOptions?: (id: string) => Promise<{ ok: boolean; error?: string }>;
  installExtension?: (input: string, enableAfterInstall?: boolean) => Promise<ExtensionActionResult>;
  setExtensionEnabled?: (id: string, enabled: boolean) => Promise<ExtensionActionResult>;
  removeExtension?: (id: string) => Promise<ExtensionActionResult>;
  onUpdateState?: (callback: (state: UpdateState) => void) => () => void;
  /** Legacy alias of onUpdateState kept for older renderer builds. */
  onUpdateAvailable?: (callback: (state: UpdateState) => void) => () => void;
  setUpdatePolicy?: (policy: UpdatePolicy) => Promise<unknown>;
  checkForUpdatesNow?: () => Promise<unknown>;
  downloadUpdate?: () => Promise<boolean>;
  applyUpdate?: () => Promise<boolean>;
  onExtensionsChanged?: (callback: () => void) => () => void;
  onTabEvent?: (callback: (event: NeogaraTabEvent) => void) => () => void;
  onOpenWindow?: (callback: (event: NeogaraOpenWindowEvent) => void) => () => void;
  onDownload?: (callback: (event: NeogaraDownloadEvent) => void) => () => void;
  onPermissionRequest?: (callback: (event: NeogaraPermissionRequestEvent) => void) => () => void;
  onPictureInPicture?: (callback: (event: NeogaraPictureInPictureEvent) => void) => () => void;
  onZoomWheel?: (callback: (event: NeogaraZoomWheelEvent) => void) => () => void;
}

declare global {
  interface Window {
    neogara?: NeogaraBridge;
  }
}

export {};
