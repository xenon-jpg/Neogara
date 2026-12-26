import type {
  NeogaraDownloadEvent,
  NeogaraOpenWindowEvent,
  NeogaraPermissionRequestEvent,
  ReaderContent,
  SitePermissionMap,
} from './types';

interface NeogaraBridge {
  platform: string;
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  openDownloadsFolder: () => Promise<void>;
  registerWebview: (webContentsId: number) => Promise<void>;
  setAdBlocker: (enabled: boolean) => Promise<void>;
  setAdBlockExceptions: (exceptions: string[]) => Promise<string[]>;
  setSitePermissions: (permissions: SitePermissionMap) => Promise<SitePermissionMap>;
  respondToPermission: (id: string, allowed: boolean) => Promise<boolean>;
  permissionsReady: () => Promise<boolean>;
  controlDownload: (id: string, action: 'pause' | 'resume' | 'cancel') => Promise<boolean>;
  getReaderContent: (webContentsId: number) => Promise<ReaderContent>;
  saveTextFile: (filename: string, content: string) => Promise<boolean>;
  clearIncognito: () => Promise<void>;
  onOpenWindow: (callback: (event: NeogaraOpenWindowEvent) => void) => () => void;
  onDownload: (callback: (event: NeogaraDownloadEvent) => void) => () => void;
  onPermissionRequest: (callback: (event: NeogaraPermissionRequestEvent) => void) => () => void;
}

declare global {
  interface Window {
    neogara?: NeogaraBridge;
  }
}

export {};
