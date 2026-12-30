// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsPanel } from './Panels';
import { DEFAULT_SHORTCUTS } from '../lib/shortcuts';
import { DEFAULT_PERMISSION_DEFAULTS } from '../lib/permissions';
import type { Settings } from '../types';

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
  updatePolicy: 'auto',
};

const callbacks = {
  onClearData: () => {},
  onClearHistory: () => {},
  onClearSiteData: () => {},
  onChooseDownloadFolder: () => {},
  onResetDownloadFolder: () => {},
  onResetSettings: () => {},
  onOpenDownloadsFolder: () => {},
  onOpenIncognito: () => {},
  onOpenPermissions: () => {},
  passwords: [],
  onImportPasswords: () => {},
  onExportPasswords: () => {},
  onAddPassword: () => {},
  onRemovePassword: () => {},
};

afterEach(() => cleanup());

describe('SettingsPanel interactions', () => {
  it('applies theme and search engine changes through the settings callback', () => {
    const onChange = vi.fn();
    render(<SettingsPanel {...callbacks} settings={settings} onChange={onChange} desktop />);

    fireEvent.click(screen.getByRole('button', { name: 'Светлая' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, theme: 'light' });
    fireEvent.change(screen.getByLabelText('Поисковая система'), { target: { value: 'google' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, searchEngine: 'google' });
  });

  it('wires privacy and tab toggles and disables unsupported preview controls', () => {
    const onChange = vi.fn();
    const { unmount } = render(<SettingsPanel {...callbacks} settings={settings} onChange={onChange} desktop={false} defaultTab="privacy" />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Сохранять историю' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, saveHistory: false });
    expect((screen.getByRole('checkbox', { name: 'Блокировщик рекламы' }) as HTMLInputElement).disabled).toBe(true);
    unmount();

    render(<SettingsPanel {...callbacks} settings={settings} onChange={onChange} desktop={false} defaultTab="tabs" />);
    expect((screen.getByRole('checkbox', { name: 'Ссылки в новой вкладке' }) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Панель закладок' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, showBookmarksBar: true });
  });

  it('wires homepage, zoom and native data actions', () => {
    const onChange = vi.fn();
    const onChooseDownloadFolder = vi.fn();
    const onResetDownloadFolder = vi.fn();
    const onClearSiteData = vi.fn();
    const { unmount } = render(<SettingsPanel {...callbacks} settings={settings} onChange={onChange} desktop />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Показывать кнопку «Домой»' }));
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, showHomeButton: true });
    fireEvent.change(screen.getByLabelText('Адрес домашней страницы'), { target: { value: 'https://example.com/' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, homePageUrl: 'https://example.com/' });
    fireEvent.change(screen.getByLabelText('Масштаб страниц'), { target: { value: '1.5' } });
    expect(onChange).toHaveBeenLastCalledWith({ ...settings, pageZoom: 1.5 });
    unmount();

    render(<SettingsPanel {...callbacks} settings={{ ...settings, downloadFolder: '/tmp/files' }} onChange={onChange} onChooseDownloadFolder={onChooseDownloadFolder} onResetDownloadFolder={onResetDownloadFolder} onClearSiteData={onClearSiteData} desktop defaultTab="data" />);
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать папку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Системная папка' }));
    fireEvent.click(screen.getByRole('button', { name: 'Очистить cookies, кэш и данные сайтов' }));
    expect(onChooseDownloadFolder).toHaveBeenCalledOnce();
    expect(onResetDownloadFolder).toHaveBeenCalledOnce();
    expect(onClearSiteData).toHaveBeenCalledOnce();
  });

  it('calls data actions and captures a new shortcut', () => {
    const onChange = vi.fn();
    const onResetSettings = vi.fn();
    const onClearData = vi.fn();
    const { unmount } = render(<SettingsPanel {...callbacks} onResetSettings={onResetSettings} onClearData={onClearData} settings={settings} onChange={onChange} desktop defaultTab="data" />);
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить настройки' }));
    fireEvent.click(screen.getByRole('button', { name: 'Очистить историю и закладки' }));
    expect(onResetSettings).toHaveBeenCalledOnce();
    expect(onClearData).toHaveBeenCalledOnce();
    unmount();

    render(<SettingsPanel {...callbacks} settings={settings} onChange={onChange} desktop defaultTab="about" />);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Горячая клавиша: Новая вкладка' }), { key: 't', ctrlKey: true, shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith({
      ...settings,
      shortcuts: { ...DEFAULT_SHORTCUTS, newTab: 'ctrl+shift+t' },
    });
  });

  it('rejects conflicting and incomplete shortcuts with an accessible error', () => {
    const onChange = vi.fn();
    const custom = {
      ...settings,
      shortcuts: { ...DEFAULT_SHORTCUTS, newTab: 'ctrl+shift+t' },
    };
    render(<SettingsPanel {...callbacks} settings={custom} onChange={onChange} desktop defaultTab="about" />);
    const address = screen.getByRole('textbox', { name: 'Горячая клавиша: Адресная строка' });
    fireEvent.keyDown(address, { key: 't', ctrlKey: true, shiftKey: true });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Новая вкладка');

    fireEvent.keyDown(address, { key: 'x' });
    expect(screen.getByRole('alert').textContent).toContain('Ctrl / ⌘');
    expect(onChange).not.toHaveBeenCalled();
  });
});
