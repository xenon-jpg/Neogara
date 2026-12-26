import type { NeogaraDownloadEvent, NeogaraOpenWindowEvent } from './types';

interface NeogaraBridge {
  platform: string;
  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  openDownloadsFolder: () => Promise<void>;
  registerWebview: (webContentsId: number) => Promise<void>;
  onOpenWindow: (callback: (event: NeogaraOpenWindowEvent) => void) => () => void;
  onDownload: (callback: (event: NeogaraDownloadEvent) => void) => () => void;
}

declare global {
  interface Window {
    neogara?: NeogaraBridge;
  }
}

export {};
