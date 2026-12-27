import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BookmarksPanel, DownloadsPanel } from './Panels';
import PermissionsPanel from './PermissionsPanel';
import ReaderView from './ReaderView';
import TabSearch from './TabSearch';
import type { Bookmark, DownloadEntry, Tab } from '../types';
import { DEFAULT_PERMISSION_DEFAULTS, SITE_PERMISSION_KEYS } from '../lib/permissions';

const bookmark: Bookmark = { id: 'b', title: 'Example', url: 'https://example.com/', createdAt: 1, folderId: 'f' };
const tab: Tab = { id: 't', title: 'Example', url: 'https://example.com/', loading: false, canGoBack: false, canGoForward: false, reloadToken: 0 };

describe('new browser panels', () => {
  it('shows bookmark folders and import/export actions', () => {
    const html = renderToString(<BookmarksPanel bookmarks={[bookmark]} folders={[{ id: 'f', name: 'Work', createdAt: 1 }]} currentUrl={tab.url} onNavigate={() => {}} onRemove={() => {}} onAdd={() => {}} onImport={() => {}} onExport={() => {}} onCreateFolder={() => {}} onUpdateFolder={() => {}} onDeleteFolder={() => {}} onMoveBookmark={() => {}} />);
    expect(html).toContain('Импортировать закладки');
    expect(html).toContain('Экспорт закладок в JSON');
    expect(html).toContain('Work');
  });

  it('shows paused download controls', () => {
    const download: DownloadEntry = { id: 'd', url: tab.url!, filename: 'file.zip', state: 'paused', receivedBytes: 10, totalBytes: 100 };
    const html = renderToString(<DownloadsPanel downloads={[download]} onOpenFolder={() => {}} onControl={() => {}} onRemove={() => {}} desktop />);
    expect(html).toContain('Приостановлено');
    expect(html).toContain('Продолжить загрузку');
    expect(html).toContain('Отменить загрузку');
  });

  it('shows site permission choices and reader text', () => {
    const permissions = renderToString(<PermissionsPanel currentUrl={tab.url} permissions={{ 'example.com': { camera: 'allow' } }} defaultPermissions={{ ...DEFAULT_PERMISSION_DEFAULTS }} supportedPermissions={SITE_PERMISSION_KEYS} desktop onChange={() => {}} onDefaultChange={() => {}} onRemove={() => {}} />);
    expect(permissions).toContain('example.com');
    expect(permissions).toContain('Камера');
    const reader = renderToString(<ReaderView tab={tab} content={{ title: 'Article', url: tab.url!, blocks: [{ type: 'paragraph', text: 'Safe article text' }] }} loading={false} error={null} onClose={() => {}} onRetry={() => {}} onOpenExternal={() => {}} />);
    expect(reader).toContain('Safe article text');
    expect(reader).toContain('Режим чтения');
  });

  it('filters tabs in the quick switcher', () => {
    const html = renderToString(<TabSearch tabs={[tab]} groups={[]} activeTabId={tab.id} onSelect={() => {}} onCloseTab={() => {}} onClose={() => {}} />);
    expect(html).toContain('Поиск по вкладкам');
    expect(html).toContain('Example');
  });
});
