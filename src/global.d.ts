import type {
  NativeWebviewBounds,
  NativeWebviewRequest,
  NeogaraDownloadEvent,
  NeogaraOpenWindowEvent,
  NeogaraPermissionRequestEvent,
  NeogaraTabEvent,
  NeogaraViewId,
  ReaderContent,
  SitePermissionMap,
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
  respondToPermission?: (id: string, allowed: boolean) => Promise<boolean>;
  permissionsReady?: () => Promise<boolean>;
  controlDownload?: (id: string, action: 'pause' | 'resume' | 'cancel') => Promise<boolean>;
  getReaderContent?: (webContentsId: NeogaraViewId) => Promise<ReaderContent>;
  saveTextFile: (filename: string, content: string) => Promise<boolean>;
  clearIncognito?: () => Promise<void>;
  onTabEvent?: (callback: (event: NeogaraTabEvent) => void) => () => void;
  onOpenWindow?: (callback: (event: NeogaraOpenWindowEvent) => void) => () => void;
  onDownload?: (callback: (event: NeogaraDownloadEvent) => void) => () => void;
  onPermissionRequest?: (callback: (event: NeogaraPermissionRequestEvent) => void) => () => void;
}

declare global {
  interface Window {
    neogara?: NeogaraBridge;
  }
}

export {};
