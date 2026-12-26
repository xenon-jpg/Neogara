export type SearchEngine = 'yandex' | 'google' | 'duckduckgo' | 'brave';
export type Theme = 'dark' | 'light';
export type Panel = 'history' | 'bookmarks' | 'downloads' | 'settings' | null;

export interface Tab {
  id: string;
  title: string;
  url: string | null;
  favicon?: string;
  loading: boolean;
  error?: string;
  canGoBack: boolean;
  canGoForward: boolean;
  reloadToken: number;
}

export interface HistoryEntry {
  id: string;
  title: string;
  url: string;
  visitedAt: number;
}

export interface Bookmark {
  id: string;
  title: string;
  url: string;
  createdAt: number;
}

export interface DownloadEntry {
  id: string;
  url: string;
  filename: string;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  receivedBytes: number;
  totalBytes: number;
  path?: string;
  error?: string;
}

export interface Settings {
  theme: Theme;
  searchEngine: SearchEngine;
  showBookmarksBar: boolean;
  openLinksInNewTab: boolean;
}

export interface NeogaraDownloadEvent extends DownloadEntry {
  type: 'started' | 'updated' | 'finished';
}

export interface NeogaraOpenWindowEvent {
  webContentsId: number;
  url: string;
}
