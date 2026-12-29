import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SettingsPanel } from './Panels';
import type { Settings } from '../types';
import { DEFAULT_SHORTCUTS } from '../lib/shortcuts';
import { DEFAULT_PERMISSION_DEFAULTS } from '../lib/permissions';

const settings: Settings = {
  theme: 'dark',
  accentColor: '',
  surfaceColor: '',
  searchEngine: 'brave',
  adBlocker: true,
  adBlockExceptions: [],
  saveHistory: true,
  restoreTabs: true,
  showBookmarksBar: false,
  openLinksInNewTab: true,
  showHomeButton: false,
  homePageUrl: '',
  pageZoom: 1,
  downloadFolder: '',
  defaultPermissions: { ...DEFAULT_PERMISSION_DEFAULTS },
  shortcuts: { ...DEFAULT_SHORTCUTS },
};

const callbacks = {
  onChange: () => {},
  onClearData: () => {},
  onClearHistory: () => {},
  onClearSiteData: () => {},
  onChooseDownloadFolder: () => {},
  onResetDownloadFolder: () => {},
  onResetSettings: () => {},
  onOpenDownloadsFolder: () => {},
  onOpenIncognito: () => {},
  onOpenPermissions: () => {},
};

describe('SettingsPanel', () => {
  it('shows the full navigation, Brave Search and system theme', () => {
    const html = renderToString(<SettingsPanel {...callbacks} settings={settings} desktop />);
    expect(html).toContain('Разделы настроек');
    expect(html).toContain('Приватность');
    expect(html).toContain('Вкладки');
    expect(html).toContain('Данные');
    expect(html).toContain('Brave Search');
    expect(html).toContain('Системная');
  });

  it('shows privacy controls and disables network blocking in iframe preview', () => {
    const html = renderToString(<SettingsPanel {...callbacks} settings={settings} desktop={false} defaultTab="privacy" />);
    expect(html).toContain('Блокировщик рекламы');
    expect(html).toContain('Сохранять историю');
    expect(html).toContain('disabled');
    expect(html).toContain('веб-превью ограничено iframe');
  });

  it('provides downloads, reset and data-management actions', () => {
    const html = renderToString(<SettingsPanel {...callbacks} settings={settings} desktop defaultTab="data" />);
    expect(html).toContain('Открыть папку загрузок');
    expect(html).toContain('Сбросить настройки');
    expect(html).toContain('Очистить историю и закладки');
  });

  it('does not present Tauri network blocking or incognito cleanup as Electron parity', () => {
    const privacy = renderToString(<SettingsPanel {...callbacks} settings={settings} desktop nativeKind="tauri" defaultTab="privacy" />);
    expect(privacy).toContain('Tauri webview не перехватывает external requests');
    expect(privacy).toContain('Исключения Ghostery доступны только в Electron');
    const tabs = renderToString(<SettingsPanel {...callbacks} settings={settings} desktop nativeKind="tauri" defaultTab="tabs" />);
    expect(tabs).toContain('временный профиль');
    expect(tabs).toContain('зависит от платформы');
  });
});
