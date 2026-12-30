import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Download,
  EllipsisVertical,
  ExternalLink,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe2,
  History,
  Info,
  Monitor,
  Moon,
  Pause,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Search,
  ShieldCheck,
  Square,
  Star,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import packageJson from '../../package.json';
import { SEARCH_ENGINES, formatBytes, hostname } from '../lib/browser';
import type { PasswordEntry } from '../types';
import type { PasswordDraft } from '../lib/passwords';
import { siteHostname } from '../lib/permissions';
import { MODE_ACCENT_DEFAULTS, MODE_SURFACE_DEFAULTS, THEME_PRESETS, matchingPreset, type ThemePreset } from '../lib/theme';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_LABELS, findShortcutConflict, shortcutFromEvent, shortcutLabel } from '../lib/shortcuts';
import type {
  Bookmark as BookmarkType,
  BookmarkFolder,
  DownloadEntry,
  HistoryEntry,
  Settings,
  ShortcutAction,
  ShortcutMap,
  UpdateCheckLogEntry,
  UpdateHistoryEntry,
  UpdateState,
} from '../types';

interface PanelHeaderProps {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  action?: React.ReactNode;
}

export function PanelHeader({ icon, title, subtitle, action }: PanelHeaderProps) {
  return (
    <div className="panel-header">
      <div className="panel-heading-icon">{icon}</div>
      <div><h2>{title}</h2><p>{subtitle}</p></div>
      {action && <div className="panel-header-action">{action}</div>}
    </div>
  );
}

interface HistoryPanelProps {
  entries: HistoryEntry[];
  bookmarkedUrls: ReadonlySet<string>;
  onNavigate: (url: string) => void;
  onOpenInNewTab: (url: string) => void;
  onRemove: (id: string) => void;
  onRemoveMany: (ids: string[]) => void;
  onToggleBookmark: (entry: HistoryEntry) => void;
  onClear: () => void;
  /** Formatted shortcut that opens this panel; shown in the empty state. */
  historyShortcut?: string;
}

function historyDayKey(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function historyDayLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  const formatted = date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  if (dayDiff === 0) return `Сегодня — ${formatted}`;
  if (dayDiff === 1) return `Вчера — ${formatted}`;
  return formatted;
}

function historyClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

function HistoryPanelInner({ entries, bookmarkedUrls, onNavigate, onOpenInNewTab, onRemove, onRemoveMany, onToggleBookmark, onClear, historyShortcut }: HistoryPanelProps) {
  const [query, setQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [menuEntryId, setMenuEntryId] = useState<string | null>(null);
  const searchText = useMemo(
    () => entries.map((entry) => `${entry.title} ${entry.url}`.toLowerCase()),
    [entries],
  );
  const filtered = useMemo(() => {
    const needle = query.toLowerCase();
    if (!needle) return entries;
    return entries.filter((_, index) => searchText[index].includes(needle));
  }, [entries, query, searchText]);
  const groups = useMemo(() => {
    const grouped: Array<{ key: string; label: string; items: HistoryEntry[] }> = [];
    const byKey = new Map<string, { key: string; label: string; items: HistoryEntry[] }>();
    for (const entry of filtered) {
      const key = historyDayKey(entry.visitedAt);
      let group = byKey.get(key);
      if (!group) {
        group = { key, label: historyDayLabel(entry.visitedAt), items: [] };
        byKey.set(key, group);
        grouped.push(group);
      }
      group.items.push(entry);
    }
    return grouped;
  }, [filtered]);
  useEffect(() => {
    setSelectedIds((current) => {
      if (!current.size) return current;
      const valid = new Set(entries.map((entry) => entry.id));
      const next = new Set([...current].filter((id) => valid.has(id)));
      return next.size === current.size ? current : next;
    });
  }, [entries]);
  useEffect(() => {
    setMenuEntryId(null);
  }, [query]);
  useEffect(() => {
    if (!menuEntryId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuEntryId(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [menuEntryId]);
  const toggleSelected = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const deleteSelected = () => {
    if (!selectedIds.size) return;
    onRemoveMany([...selectedIds]);
    setSelectedIds(new Set());
    setMenuEntryId(null);
  };
  const copyEntryUrl = async (entry: HistoryEntry) => {
    try {
      await navigator.clipboard?.writeText(entry.url);
    } catch {
      // Clipboard may be unavailable in some webview contexts; the URL stays visible in the row.
    }
    setMenuEntryId(null);
  };
  return (
    <div className="panel-body">
      <PanelHeader
        icon={<History size={20} />}
        title="История"
        subtitle="Твои недавние страницы"
        action={entries.length > 0 ? <button className="icon-button subtle" onClick={onClear} title="Очистить историю"><Trash2 size={16} /></button> : undefined}
      />
      <label className="panel-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти в истории" aria-label="Поиск в истории" /></label>
      {selectedIds.size > 0 && (
        <div className="history-selection-bar">
          <span>Выбрано: {selectedIds.size}</span>
          <div className="history-selection-actions">
            <button type="button" onClick={() => setSelectedIds(new Set(filtered.map((entry) => entry.id)))}>Выбрать все</button>
            <button type="button" className="danger" onClick={deleteSelected}><Trash2 size={13} />Удалить</button>
            <button type="button" onClick={() => setSelectedIds(new Set())}>Сбросить</button>
          </div>
        </div>
      )}
      <div className="panel-list">
        {groups.length ? groups.map((group) => (
          <section key={group.key}>
            <h3 className="history-group-title">{group.label}</h3>
            {group.items.map((entry) => {
              const domain = hostname(entry.url);
              const title = entry.title || domain;
              const bookmarked = bookmarkedUrls.has(entry.url);
              const selected = selectedIds.has(entry.id);
              const menuOpen = menuEntryId === entry.id;
              return (
                <div className={`history-row ${selected ? 'selected' : ''}`} key={entry.id}>
                  <input
                    className="history-check"
                    type="checkbox"
                    checked={selected}
                    onChange={(event) => toggleSelected(entry.id, event.target.checked)}
                    aria-label={`Выбрать: ${title}`}
                  />
                  <span className="history-time">{historyClock(entry.visitedAt)}</span>
                  <button type="button" className="history-open" onClick={() => onNavigate(entry.url)} title={entry.url}>
                    <span className="row-favicon">{domain.slice(0, 1).toUpperCase()}</span>
                    <span className="row-copy">
                      <strong><span className="history-title-text">{title}</span><span className="history-domain">{domain}</span></strong>
                      <span>{entry.url}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={`history-star ${bookmarked ? 'active' : ''}`}
                    onClick={() => onToggleBookmark(entry)}
                    title={bookmarked ? 'Удалить из закладок' : 'Добавить в закладки'}
                    aria-label={bookmarked ? 'Удалить из закладок' : 'Добавить в закладки'}
                    aria-pressed={bookmarked}
                  >
                    <Star size={15} fill={bookmarked ? 'currentColor' : 'none'} />
                  </button>
                  <div className="history-menu-wrap">
                    <button
                      type="button"
                      className="icon-button subtle"
                      onClick={() => setMenuEntryId(menuOpen ? null : entry.id)}
                      aria-label="Меню записи"
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                    >
                      <EllipsisVertical size={16} />
                    </button>
                    {menuOpen && (
                      <div className="history-menu" role="menu" onClick={(event) => event.stopPropagation()}>
                        <button type="button" role="menuitem" onClick={() => { setMenuEntryId(null); onNavigate(entry.url); }}><ExternalLink size={13} />Открыть</button>
                        <button type="button" role="menuitem" onClick={() => { setMenuEntryId(null); onOpenInNewTab(entry.url); }}><Plus size={13} />Открыть в новой вкладке</button>
                        <button type="button" role="menuitem" onClick={() => void copyEntryUrl(entry)}><Copy size={13} />Копировать ссылку</button>
                        <button type="button" role="menuitem" onClick={() => { onToggleBookmark(entry); setMenuEntryId(null); }}><Star size={13} fill={bookmarked ? 'currentColor' : 'none'} />{bookmarked ? 'Удалить из закладок' : 'Добавить в закладки'}</button>
                        <button type="button" role="menuitem" className="danger" onClick={() => { onRemove(entry.id); setMenuEntryId(null); }}><Trash2 size={13} />Удалить запись</button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )) : <div className="panel-empty"><span><History size={25} /></span><h3>{query ? 'Ничего не найдено' : 'История пока пуста'}</h3><p>{query ? 'Попробуй другой запрос.' : historyShortcut ? `Здесь появятся посещённые страницы. История открывается по ${historyShortcut}.` : 'Здесь появятся посещённые страницы.'}</p></div>}
      </div>
    </div>
  );
}

export const HistoryPanel = memo(HistoryPanelInner);

interface BookmarksPanelProps {
  bookmarks: BookmarkType[];
  folders: BookmarkFolder[];
  currentUrl: string | null;
  onNavigate: (url: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  onImport: (file: File) => void;
  onExport: (format: 'json' | 'html') => void;
  onCreateFolder: (name: string) => void;
  onUpdateFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  onMoveBookmark: (id: string, folderId?: string) => void;
}

function BookmarksPanelInner({ bookmarks, folders, currentUrl, onNavigate, onRemove, onAdd, onImport, onExport, onCreateFolder, onUpdateFolder, onDeleteFolder, onMoveBookmark }: BookmarksPanelProps) {
  const [query, setQuery] = useState('');
  const [folderFilter, setFolderFilter] = useState('all');
  const [folderName, setFolderName] = useState('');
  const [showFolderForm, setShowFolderForm] = useState(false);
  const selectedFolder = useMemo(
    () => folders.find((folder) => folder.id === folderFilter),
    [folderFilter, folders],
  );
  useEffect(() => {
    if (folderFilter !== 'all' && folderFilter !== 'unfiled' && !selectedFolder) setFolderFilter('all');
  }, [folderFilter, selectedFolder]);
  const searchText = useMemo(
    () => bookmarks.map((bookmark) => `${bookmark.title} ${bookmark.url}`.toLowerCase()),
    [bookmarks],
  );
  const filtered = useMemo(() => {
    const needle = query.toLowerCase();
    return bookmarks.filter((bookmark, index) => {
      const inFolder = folderFilter === 'all' || (folderFilter === 'unfiled' ? !bookmark.folderId : bookmark.folderId === folderFilter);
      return inFolder && searchText[index].includes(needle);
    });
  }, [bookmarks, folderFilter, query, searchText]);
  const unfiled = useMemo(() => bookmarks.filter((bookmark) => !bookmark.folderId).length, [bookmarks]);
  const folderOptions = useMemo(
    () => folders.map((folder) => <option value={folder.id} key={folder.id}>{folder.name}</option>),
    [folders],
  );
  return (
    <div className="panel-body">
      <PanelHeader
        icon={<Bookmark size={20} />}
        title="Закладки"
        subtitle="Папки, импорт и резервные копии"
        action={<div className="panel-header-actions">
          <label className="icon-button subtle" title="Импортировать закладки"><Upload size={15} /><input type="file" accept=".json,.html,.htm,application/json,text/html" onChange={(event) => { const file = event.target.files?.[0]; if (file) onImport(file); event.target.value = ''; }} /></label>
          <button className="icon-button subtle" onClick={() => onExport('json')} title="Экспорт в JSON" aria-label="Экспорт закладок в JSON"><Download size={15} /></button>
          <button className="icon-button subtle" onClick={() => onExport('html')} title="Экспорт в HTML" aria-label="Экспорт закладок в HTML"><ExternalLink size={15} /></button>
          <button className="icon-button subtle" onClick={onAdd} disabled={!currentUrl} title="Добавить текущую страницу"><Bookmark size={16} /></button>
        </div>}
      />
      <label className="panel-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти закладку" aria-label="Поиск в закладках" /></label>
      <div className="bookmark-folder-bar">
        <select value={folderFilter} onChange={(event) => setFolderFilter(event.target.value)} aria-label="Фильтр папок закладок"><option value="all">Все закладки</option>{folderOptions}<option value="unfiled">Без папки</option></select>
        <button type="button" className="secondary-button" onClick={() => setShowFolderForm((value) => !value)}><FolderPlus size={14} /> Папка</button>
      </div>
      {folderFilter === 'unfiled' && <div className="bookmark-folder-note">Показаны закладки без папки: {unfiled}</div>}
      {selectedFolder && <div className="bookmark-folder-management"><Folder size={14} /><input key={selectedFolder.id} defaultValue={selectedFolder.name} onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== selectedFolder.name) onUpdateFolder(selectedFolder.id, name); }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} aria-label="Название папки" /><button type="button" className="icon-button subtle" onClick={() => onDeleteFolder(selectedFolder.id)} title="Удалить папку"><Trash2 size={14} /></button></div>}
      {showFolderForm && <form className="bookmark-folder-create" onSubmit={(event) => { event.preventDefault(); const name = folderName.trim(); if (!name) return; onCreateFolder(name); setFolderName(''); setShowFolderForm(false); setFolderFilter('all'); }}><input autoFocus value={folderName} onChange={(event) => setFolderName(event.target.value)} placeholder="Название новой папки" aria-label="Название новой папки" /><button type="submit" className="primary-small" disabled={!folderName.trim()}>Создать</button></form>}
      <div className="panel-list">
        {filtered.length ? filtered.map((bookmark) => (
          <div className="bookmark-row" key={bookmark.id}>
            <button className="bookmark-open" onClick={() => onNavigate(bookmark.url)}>
              <span className="row-favicon bookmark-favicon"><Bookmark size={15} /></span>
              <span className="row-copy"><strong>{bookmark.title || hostname(bookmark.url)}</strong><span>{bookmark.url}</span></span>
            </button>
            <select className="bookmark-folder-select" value={bookmark.folderId || ''} onChange={(event) => onMoveBookmark(bookmark.id, event.target.value || undefined)} aria-label={`Папка для ${bookmark.title || bookmark.url}`}><option value="">Без папки</option>{folderOptions}</select>
            <button className="icon-button subtle row-remove" onClick={() => onRemove(bookmark.id)} title="Удалить закладку"><Trash2 size={15} /></button>
          </div>
        )) : <div className="panel-empty"><span><Bookmark size={25} /></span><h3>{query || folderFilter !== 'all' ? 'Ничего не найдено' : 'Закладок пока нет'}</h3><p>{query || folderFilter !== 'all' ? 'Попробуй другой запрос или папку.' : 'Нажми на звёздочку в адресной строке, чтобы сохранить страницу.'}</p>{currentUrl && <button className="primary-small" onClick={onAdd}>Добавить текущую страницу</button>}</div>}
      </div>
      <div className="panel-footnote"><Bookmark size={13} /> {bookmarks.length} закладок · {folders.length} папок · JSON и HTML</div>
    </div>
  );
}

export const BookmarksPanel = memo(BookmarksPanelInner);

interface DownloadsPanelProps {
  downloads: DownloadEntry[];
  onOpenFolder: () => void;
  onControl: (id: string, action: 'pause' | 'resume' | 'cancel') => void;
  onRemove: (id: string) => void;
  desktop: boolean;
}

function DownloadsPanelInner({ downloads, onOpenFolder, onControl, onRemove, desktop }: DownloadsPanelProps) {
  return (
    <div className="panel-body">
      <PanelHeader
        icon={<Download size={20} />}
        title="Загрузки"
        subtitle="Файлы, которые ты сохранил"
        action={<button className="icon-button subtle" onClick={onOpenFolder} title="Открыть папку загрузок"><FolderOpen size={16} /></button>}
      />
      <div className="panel-list downloads-list">
        {downloads.length ? downloads.map((download) => {
          const progress = download.totalBytes > 0 ? Math.min(100, (download.receivedBytes / download.totalBytes) * 100) : download.state === 'completed' ? 100 : 0;
          const status = download.state === 'completed' ? 'Готово' : download.state === 'paused' ? 'Приостановлено' : download.state === 'progressing' ? `${formatBytes(download.receivedBytes)} из ${formatBytes(download.totalBytes)}` : download.state === 'cancelled' ? 'Отменено' : 'Ошибка загрузки';
          const active = download.state === 'progressing' || download.state === 'paused';
          return (
            <div className="download-row" key={download.id}>
              <span className="download-icon"><Download size={18} /></span>
              <div className="download-copy"><strong>{download.filename}</strong><span>{status}</span>{active && <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>}{download.error && <small>{download.error}</small>}</div>
              <div className="download-actions">
                {active && <button type="button" className="icon-button subtle" disabled={!desktop} onClick={() => onControl(download.id, download.state === 'paused' ? 'resume' : 'pause')} title={download.state === 'paused' ? 'Продолжить' : 'Приостановить'} aria-label={download.state === 'paused' ? 'Продолжить загрузку' : 'Приостановить загрузку'}>{download.state === 'paused' ? <Play size={14} /> : <Pause size={14} />}</button>}
                {active && <button type="button" className="icon-button subtle" disabled={!desktop} onClick={() => onControl(download.id, 'cancel')} title="Отменить загрузку" aria-label="Отменить загрузку"><X size={14} /></button>}
                <button type="button" className="icon-button subtle" onClick={() => onRemove(download.id)} title="Убрать из списка" aria-label="Убрать из списка"><Trash2 size={14} /></button>
                {download.state === 'completed' && <Check size={17} className="download-check" />}
              </div>
            </div>
          );
        }) : <div className="panel-empty"><span><Download size={25} /></span><h3>Загрузок пока нет</h3><p>Файлы из браузера появятся здесь. Их можно найти в папке «Загрузки».</p><button className="primary-small" onClick={onOpenFolder}>Открыть папку</button></div>}
      </div>
      <div className="panel-footnote"><FolderOpen size={13} /> Удаление из списка не удаляет файл</div>
    </div>
  );
}

export const DownloadsPanel = memo(DownloadsPanelInner);

interface SettingsGroupProps {
  title: string;
  description: string;
  children: React.ReactNode;
}

function SettingsGroup({ title, description, children }: SettingsGroupProps) {
  return (
    <section className="settings-section">
      <div className="settings-label"><span>{title}</span><small>{description}</small></div>
      {children}
    </section>
  );
}

interface SettingsToggleProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

function SettingsToggle({ title, description, checked, onChange, disabled = false }: SettingsToggleProps) {
  return (
    <label className="toggle-row">
      <span><strong>{title}</strong><small>{description}</small></span>
      <input type="checkbox" aria-label={title} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <i />
    </label>
  );
}

function ShortcutEditor({ action, value, shortcuts, onChange }: {
  action: ShortcutAction;
  value: string;
  shortcuts: ShortcutMap;
  onChange: (value: string) => void;
}) {
  const [error, setError] = useState('');
  const errorId = `shortcut-error-${action}`;
  useEffect(() => setError(''), [value]);
  const assign = (next: string) => {
    const conflict = findShortcutConflict(shortcuts, action, next);
    if (conflict) {
      setError(`Комбинация уже используется: ${SHORTCUT_LABELS[conflict]}.`);
      return;
    }
    setError('');
    onChange(next);
  };
  return (
    <div className="shortcut-row">
      <span>{SHORTCUT_LABELS[action]}</span>
      <div className="shortcut-editor">
        <input
          className="shortcut-input"
          data-shortcut-capture="true"
          readOnly
          value={shortcutLabel(value)}
          onClick={(event) => event.currentTarget.select()}
          onKeyDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.key === 'Escape') {
              setError('');
              event.currentTarget.blur();
              return;
            }
            const next = shortcutFromEvent(event);
            if (next) {
              assign(next);
              return;
            }
            if (!['Control', 'Ctrl', 'Meta', 'Cmd', 'Command', 'Alt', 'Shift'].includes(event.key)) {
              setError('Нужна Ctrl / ⌘, Alt, Shift или функциональная клавиша F1–F12.');
            }
          }}
          aria-label={`Горячая клавиша: ${SHORTCUT_LABELS[action]}`}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? errorId : undefined}
          title="Нажми новую комбинацию клавиш; Escape отменяет ввод"
        />
        <button type="button" className="icon-button subtle" onClick={() => assign(DEFAULT_SHORTCUTS[action])} title="Сбросить комбинацию" aria-label={`Сбросить ${SHORTCUT_LABELS[action]}`}><RotateCcw size={12} /></button>
      </div>
      {error && <span className="shortcut-error" id={errorId} role="alert">{error}</span>}
    </div>
  );
}

type SettingsTab = 'general' | 'privacy' | 'tabs' | 'data' | 'about';

const SETTINGS_TABS: Array<{ id: SettingsTab; label: string; subtitle: string; icon: React.ReactNode }> = [
  { id: 'general', label: 'Основные', subtitle: 'Оформление и поиск', icon: <Globe2 size={17} /> },
  { id: 'privacy', label: 'Приватность', subtitle: 'Защита и история', icon: <ShieldCheck size={17} /> },
  { id: 'tabs', label: 'Вкладки', subtitle: 'Поведение браузера', icon: <Square size={17} /> },
  { id: 'data', label: 'Данные', subtitle: 'Загрузки и очистка', icon: <Download size={17} /> },
  { id: 'about', label: 'О браузере', subtitle: 'Возможности и горячие клавиши', icon: <Info size={17} /> },
];

interface PasswordsGroupProps {
  passwords: PasswordEntry[];
  onImportPasswords: (file: File) => void;
  onExportPasswords: () => void;
  onAddPassword: (draft: PasswordDraft) => void;
  onRemovePassword: (id: string) => void;
}

function PasswordsGroup({ passwords, onImportPasswords, onExportPasswords, onAddPassword, onRemovePassword }: PasswordsGroupProps) {
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(new Set());
  const [showForm, setShowForm] = useState(false);
  const [status, setStatus] = useState('');
  const [draft, setDraft] = useState({ url: '', username: '', password: '', note: '' });

  const toggleVisible = (id: string) => {
    setVisibleIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyPassword = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setStatus('Пароль скопирован в буфер обмена');
    } catch {
      setStatus('Не удалось скопировать пароль');
    }
  };

  return (
    <SettingsGroup title="Пароли" description="Сохранённые логины: импорт из Chrome, Edge и Firefox, экспорт в CSV">
      <div className="settings-actions">
        <label className="secondary-button password-import-label">
          <Upload size={15} /> Импортировать из CSV…
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="Импортировать пароли из CSV"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) onImportPasswords(file);
            }}
          />
        </label>
        <button type="button" className="secondary-button" disabled={!passwords.length} onClick={onExportPasswords}><Download size={15} /> Экспортировать в CSV</button>
        <button type="button" className="secondary-button" onClick={() => setShowForm((value) => !value)} aria-expanded={showForm}><Plus size={15} /> Добавить вручную</button>
      </div>
      {showForm && (
        <form
          className="password-form"
          onSubmit={(event) => {
            event.preventDefault();
            onAddPassword(draft);
            setDraft({ url: '', username: '', password: '', note: '' });
            setShowForm(false);
            setStatus('Пароль сохранён');
          }}
        >
          <label className="settings-field"><span>Сайт</span><input required value={draft.url} onChange={(event) => setDraft({ ...draft, url: event.target.value })} placeholder="example.com" aria-label="Сайт" spellCheck={false} /></label>
          <label className="settings-field"><span>Имя пользователя</span><input value={draft.username} onChange={(event) => setDraft({ ...draft, username: event.target.value })} aria-label="Имя пользователя" autoComplete="off" /></label>
          <label className="settings-field"><span>Пароль</span><input required type="password" value={draft.password} onChange={(event) => setDraft({ ...draft, password: event.target.value })} aria-label="Пароль" autoComplete="new-password" /></label>
          <label className="settings-field"><span>Заметка</span><input value={draft.note} onChange={(event) => setDraft({ ...draft, note: event.target.value })} aria-label="Заметка" /></label>
          <div className="settings-actions">
            <button type="submit" className="primary-small">Сохранить</button>
            <button type="button" className="secondary-button" onClick={() => setShowForm(false)}><X size={14} /> Отмена</button>
          </div>
        </form>
      )}
      {passwords.length ? (
        <div className="password-list">
          {passwords.map((entry) => (
            <div key={entry.id} className="password-row">
              <div className="password-row-main">
                <strong>{hostname(entry.url) || entry.url}</strong>
                <span>{entry.username || 'без логина'}{entry.note ? ` · ${entry.note}` : ''}</span>
              </div>
              <code>{visibleIds.has(entry.id) ? entry.password : '••••••••'}</code>
              <button type="button" className="icon-button subtle" onClick={() => toggleVisible(entry.id)} aria-label={visibleIds.has(entry.id) ? 'Скрыть пароль' : 'Показать пароль'}>{visibleIds.has(entry.id) ? <EyeOff size={15} /> : <Eye size={15} />}</button>
              <button type="button" className="icon-button subtle" onClick={() => void copyPassword(entry.password)} aria-label="Копировать пароль"><Copy size={15} /></button>
              <button type="button" className="icon-button subtle" onClick={() => onRemovePassword(entry.id)} aria-label="Удалить пароль"><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      ) : (
        <p className="settings-note">Паролей пока нет. Импортируйте CSV из Chrome, Edge или Firefox либо добавьте вручную.</p>
      )}
      {status && <p className="settings-note" role="status">{status}</p>}
      <p className="settings-note">Пароли хранятся только локально в этом профиле. CSV-экспорт не шифруется — обращайтесь с файлом как с самими паролями.</p>
    </SettingsGroup>
  );
}

interface SettingsPanelProps {
  settings: Settings;
  onChange: (settings: Settings) => void;
  onClearData: () => void;
  onClearHistory: () => void;
  onClearSiteData: () => void;
  onResetSettings: () => void;
  onChooseDownloadFolder: () => void;
  onResetDownloadFolder: () => void;
  onOpenDownloadsFolder: () => void;
  onOpenIncognito: () => void;
  onOpenPermissions: () => void;
  onOpenExtensions?: () => void;
  passwords: PasswordEntry[];
  onImportPasswords: (file: File) => void;
  onExportPasswords: () => void;
  onAddPassword: (draft: PasswordDraft) => void;
  onRemovePassword: (id: string) => void;
  currentUrl?: string | null;
  desktop: boolean;
  nativeKind?: 'electron' | 'tauri' | null;
  /** Tauri does not expose Electron's external-request Ghostery hook. */
  adBlockerSupported?: boolean;
  updateState?: UpdateState | null;
  updateHistory?: UpdateHistoryEntry[];
  updateCheckLog?: UpdateCheckLogEntry[];
  onCheckForUpdates?: () => void;
  onDownloadUpdate?: () => void;
  onApplyUpdate?: () => void;
  defaultTab?: SettingsTab;
}

const UPDATE_DATE_FORMATTER = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

function formatUpdateWhen(at: number): string {
  return UPDATE_DATE_FORMATTER.format(new Date(at));
}

function updateCheckResultLabel(entry: UpdateCheckLogEntry): string {
  if (entry.result === 'available') return entry.version ? `доступно обновление ${entry.version}` : 'доступно обновление';
  if (entry.result === 'downloaded') return entry.version ? `загружено обновление ${entry.version}` : 'загружено обновление';
  if (entry.result === 'error') return 'ошибка проверки';
  return 'актуальная версия';
}

function SettingsPanelInner({
  settings,
  onChange,
  onClearData,
  onClearHistory,
  onClearSiteData,
  onResetSettings,
  onChooseDownloadFolder,
  onResetDownloadFolder,
  onOpenDownloadsFolder,
  onOpenIncognito,
  onOpenPermissions,
  onOpenExtensions,
  passwords,
  onImportPasswords,
  onExportPasswords,
  onAddPassword,
  onRemovePassword,
  currentUrl,
  desktop,
  nativeKind,
  adBlockerSupported,
  updateState,
  updateHistory = [],
  updateCheckLog = [],
  onCheckForUpdates,
  onDownloadUpdate,
  onApplyUpdate,
  defaultTab = 'general',
}: SettingsPanelProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(defaultTab);
  const active = SETTINGS_TABS.find((tab) => tab.id === activeTab) || SETTINGS_TABS[0];
  const shortcuts = useMemo(() => ({ ...DEFAULT_SHORTCUTS, ...settings.shortcuts }), [settings.shortcuts]);
  const zoomOptions = useMemo(
    () => [...new Set([0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 2, 3, settings.pageZoom])].sort((a, b) => a - b),
    [settings.pageZoom],
  );
  const exceptions = settings.adBlockExceptions || [];
  const shell = nativeKind ?? (desktop ? 'electron' : null);
  const networkBlockingSupported = adBlockerSupported ?? shell === 'electron';
  const currentSite = siteHostname(currentUrl);
  const toggleException = () => {
    if (!currentSite) return;
    const next = exceptions.includes(currentSite) ? exceptions.filter((site) => site !== currentSite) : [...exceptions, currentSite];
    onChange({ ...settings, adBlockExceptions: next });
  };
  const presetIcons: Record<ThemePreset['id'], ReactNode> = {
    crimson: <Eye size={17} />,
    graphite: <Moon size={17} />,
    light: <Sun size={17} />,
    system: <Monitor size={17} />,
  };
  const colorMode = settings.theme === 'light' ? 'light' : 'dark';
  const updateChecking = updateState?.status === 'checking';
  const updateAvailableVersion = updateState?.status === 'available' ? updateState.version : null;
  const updateDownloadedVersion = updateState?.status === 'downloaded' ? updateState.version : null;
  const updateDownloading = updateState?.status === 'downloading' ? updateState : null;
  const updateStatusText =
    updateState?.status === 'checking'
      ? 'Проверяем обновления…'
      : updateState?.status === 'available'
        ? `Доступно обновление ${updateState.version}. Оно загрузится только после вашего подтверждения.`
        : updateState?.status === 'downloading'
          ? `Загружаем обновление ${updateState.version}… ${updateState.percent}%`
          : updateState?.status === 'downloaded'
            ? `Обновление ${updateState.version} загружено: установится при закрытии или сразу после перезапуска.`
            : updateState?.status === 'error'
              ? 'Не удалось проверить обновления. Сеть или сервер недоступны — попробуйте позже.'
              : updateState?.status === 'uptodate'
                ? 'Вы используете последнюю версию Neogara.'
                : settings.updatePolicy === 'manual'
                  ? 'Автоматическая проверка выключена: проверяйте обновления кнопкой ниже.'
                  : 'Нажмите «Проверить сейчас», чтобы проверить обновления.';
  return (
    <div className="settings-body settings-layout">
      <nav className="settings-nav" aria-label="Разделы настроек">
        {SETTINGS_TABS.map((tab) => (
          <button type="button" key={tab.id} className={`settings-nav-button ${activeTab === tab.id ? 'active' : ''}`} aria-current={activeTab === tab.id ? 'page' : undefined} onClick={() => setActiveTab(tab.id)}>{tab.icon}<span>{tab.label}</span></button>
        ))}
      </nav>
      <div className="settings-content">
        <PanelHeader icon={active.icon} title={active.label} subtitle={active.subtitle} />

        {activeTab === 'general' && <>
          <SettingsGroup title="Оформление" description="Пресеты темы и свои акцент с фоном; изменения применяются сразу">
            <div className="theme-options">
              {THEME_PRESETS.map((preset) => {
                const selected = matchingPreset(settings)?.id === preset.id;
                return (
                  <button
                    type="button"
                    key={preset.id}
                    aria-pressed={selected}
                    className={selected ? 'selected' : ''}
                    onClick={() => onChange({ ...settings, theme: preset.theme, accentColor: preset.accentColor, surfaceColor: preset.surfaceColor })}
                  >
                    {presetIcons[preset.id]}<span>{preset.label}</span>{selected && <Check size={14} />}
                  </button>
                );
              })}
            </div>
            <div className="theme-colors">
              <label className="theme-color-field">
                <span>Акцент</span>
                <input type="color" aria-label="Акцентный цвет" value={settings.accentColor || MODE_ACCENT_DEFAULTS[colorMode]} onChange={(event) => onChange({ ...settings, accentColor: event.target.value })} />
                <code>{settings.accentColor || MODE_ACCENT_DEFAULTS[colorMode]}</code>
              </label>
              <label className="theme-color-field">
                <span>Поверхности</span>
                <input type="color" aria-label="Цвет поверхностей" value={settings.surfaceColor || MODE_SURFACE_DEFAULTS[colorMode]} onChange={(event) => onChange({ ...settings, surfaceColor: event.target.value })} />
                <code>{settings.surfaceColor || MODE_SURFACE_DEFAULTS[colorMode]}</code>
              </label>
              {(settings.accentColor || settings.surfaceColor) && (
                <button type="button" className="secondary-button" onClick={() => onChange({ ...settings, accentColor: '', surfaceColor: '' })}>
                  <RotateCcw size={14} /> Сбросить цвета
                </button>
              )}
            </div>
            <p className="settings-note">Акцент сам подстраивается под контраст не ниже 4.5:1, а слишком светлая поверхность в тёмной теме затемнится — текст не потеряется.</p>
          </SettingsGroup>
          <SettingsGroup title="Поисковая система" description="Используется при вводе запроса в адресной строке">
            <div className="select-wrap"><select id="search-engine" aria-label="Поисковая система" value={settings.searchEngine} onChange={(event) => onChange({ ...settings, searchEngine: event.target.value as Settings['searchEngine'] })}>{Object.entries(SEARCH_ENGINES).map(([value, engine]) => <option value={value} key={value}>{engine.label}</option>)}</select></div>
          </SettingsGroup>
          <SettingsGroup title="Домашняя страница" description="Кнопка «Домой» и адрес, который она открывает">
            <div className="settings-toggles">
              <SettingsToggle title="Показывать кнопку «Домой»" description="Открывает домашнюю страницу из панели инструментов" checked={settings.showHomeButton} onChange={(showHomeButton) => onChange({ ...settings, showHomeButton })} />
            </div>
            <label className="settings-field"><span>Адрес домашней страницы</span><input value={settings.homePageUrl} onChange={(event) => onChange({ ...settings, homePageUrl: event.target.value })} placeholder="Пусто — новая вкладка" aria-label="Адрес домашней страницы" spellCheck={false} /></label>
            <p className="settings-note">Используйте полный HTTP(S) адрес или домен. Пустое поле открывает начальную страницу Neogara.</p>
          </SettingsGroup>
          <SettingsGroup title="Масштаб страниц" description="Размер содержимого во вкладках desktop-версии">
            <div className="select-wrap"><select aria-label="Масштаб страниц" value={settings.pageZoom} disabled={!desktop} onChange={(event) => onChange({ ...settings, pageZoom: Number(event.target.value) })}>{zoomOptions.map((zoom) => <option value={zoom} key={zoom}>{Math.round(zoom * 100)}%</option>)}</select></div>
            {!desktop && <p className="settings-note">Масштаб native webview доступен в desktop-версии.</p>}
          </SettingsGroup>
        </>}

        {activeTab === 'privacy' && <>
          <SettingsGroup title="Защита" description="Блокировка рекламы и контроль сохранения посещений">
            <div className="settings-toggles">
              <SettingsToggle title="Блокировщик рекламы" description={networkBlockingSupported ? 'Списки Brave, EasyList и uBlock Origin в desktop-версии' : desktop ? 'Полная блокировка запросов доступна в Electron; Tauri webview не перехватывает external requests' : 'Доступно в desktop-версии; веб-превью ограничено iframe'} checked={networkBlockingSupported && settings.adBlocker} disabled={!desktop || !networkBlockingSupported} onChange={(adBlocker) => onChange({ ...settings, adBlocker })} />
              <SettingsToggle title="Сохранять историю" description={desktop ? 'Записывать посещённые страницы в историю' : 'В веб-превью сохраняются явно открытые адреса; внутреннюю навигацию iframe отследить нельзя'} checked={settings.saveHistory} onChange={(saveHistory) => onChange({ ...settings, saveHistory })} />
            </div>
          </SettingsGroup>
          <SettingsGroup title="Исключения блокировщика" description="Разрешить содержимое текущего сайта">
            {currentSite ? <button type="button" className="secondary-button" disabled={!desktop || !networkBlockingSupported} onClick={toggleException}>{exceptions.includes(currentSite) ? 'Убрать исключение' : `Разрешить ${currentSite}`}</button> : <p className="settings-note">Открой сайт, чтобы добавить исключение.</p>}
            {exceptions.length > 0 && <div className="exception-list">{exceptions.map((site) => <span key={site}>{site}<button type="button" className="icon-button subtle" disabled={!desktop || !networkBlockingSupported} onClick={() => onChange({ ...settings, adBlockExceptions: exceptions.filter((item) => item !== site) })} aria-label={`Убрать исключение ${site}`}><X size={12} /></button></span>)}</div>}
            {(!desktop || !networkBlockingSupported) && <p className="settings-note">{networkBlockingSupported ? 'Исключения применяются в desktop-версии.' : 'Исключения Ghostery доступны только в Electron.'}</p>}
          </SettingsGroup>
          <SettingsGroup title="История и разрешения" description="Настройки истории посещений и разрешений для сайтов">
            <div className="settings-actions"><button type="button" className="secondary-button" onClick={onOpenPermissions}><ShieldCheck size={15} /> Разрешения сайтов</button>{onOpenExtensions && <button type="button" className="secondary-button" onClick={onOpenExtensions}><Puzzle size={15} /> Расширения</button>}<button type="button" className="secondary-button" onClick={onClearHistory}><Trash2 size={15} /> Очистить историю</button></div>
          </SettingsGroup>
        </>}

        {activeTab === 'tabs' && <SettingsGroup title="Вкладки и ссылки" description="Настройте поведение браузера при работе с вкладками">
          <div className="settings-toggles">
            <SettingsToggle title="Восстанавливать вкладки" description="Открывать сохранённые вкладки после перезапуска" checked={settings.restoreTabs} onChange={(restoreTabs) => onChange({ ...settings, restoreTabs })} />
            <SettingsToggle title="Ссылки в новой вкладке" description={desktop ? 'Открывать ссылки из страниц отдельной вкладкой' : 'Доступно в desktop-версии; iframe не позволяет перехватывать window.open кросс-доменных страниц'} checked={desktop && settings.openLinksInNewTab} disabled={!desktop} onChange={(openLinksInNewTab) => onChange({ ...settings, openLinksInNewTab })} />
            <SettingsToggle title="Панель закладок" description="Показывать сохранённые сайты под адресной строкой" checked={settings.showBookmarksBar} onChange={(showBookmarksBar) => onChange({ ...settings, showBookmarksBar })} />
          </div>
          <p className="settings-note">Правый клик по вкладке открывает закрепление и группы. Поиск по вкладкам: {shortcutLabel(shortcuts.tabSearch)}.</p>
          <div className="settings-actions settings-incognito-action"><button type="button" className="secondary-button" disabled={!desktop} onClick={onOpenIncognito}><EyeOff size={15} /> Открыть инкогнито-вкладку</button></div>
          <p className="settings-note">{shell === 'tauri' ? 'Приватные вкладки не сохраняют историю и список вкладок; webview использует временный профиль, а полное очищение данных зависит от платформы.' : desktop ? 'Приватные вкладки не сохраняют историю, вкладки и данные cookie-сессии.' : 'Инкогнито доступно в desktop-версии; веб-превью не изолирует cookies.'}</p>
        </SettingsGroup>}

        {activeTab === 'data' && <>
          <SettingsGroup title="Папка загрузок" description="Выберите отдельную папку или используйте системную «Загрузки»">
            <div className="settings-actions">
              <button type="button" className="secondary-button" disabled={!desktop} onClick={onChooseDownloadFolder}><FolderOpen size={15} /> Выбрать папку</button>
              <button type="button" className="secondary-button" disabled={!desktop || !settings.downloadFolder} onClick={onResetDownloadFolder}><RotateCcw size={15} /> Системная папка</button>
              <button type="button" className="secondary-button" disabled={!desktop} onClick={onOpenDownloadsFolder}><FolderOpen size={15} /> Открыть папку загрузок</button>
            </div>
            <p className="settings-note">{settings.downloadFolder || 'Сейчас файлы сохраняются в системную папку «Загрузки».'}</p>
            {!desktop && <p className="settings-note">Выбор и открытие папок доступны в desktop-версии.</p>}
          </SettingsGroup>
          <PasswordsGroup passwords={passwords} onImportPasswords={onImportPasswords} onExportPasswords={onExportPasswords} onAddPassword={onAddPassword} onRemovePassword={onRemovePassword} />
          <SettingsGroup title="Сброс и очистка" description="Сброс настроек, очистка истории и данных сайтов">
            <div className="settings-actions"><button type="button" className="secondary-button" onClick={onResetSettings}><RotateCcw size={15} /> Сбросить настройки</button><button type="button" className="danger-button" onClick={onClearData}><Trash2 size={15} /> Очистить историю и закладки</button></div>
            <div className="settings-actions data-clear-actions"><button type="button" className="danger-button" disabled={!desktop} onClick={onClearSiteData}><Trash2 size={15} /> Очистить cookies, кэш и данные сайтов</button></div>
            <p className="settings-note">Очистка native-данных не удаляет закладки и настройки. Текущая страница может сохранить данные в памяти до перезагрузки.</p>
          </SettingsGroup>
        </>}

        {activeTab === 'about' && <>
          <SettingsGroup title="Горячие клавиши" description="Нажми на комбинацию, чтобы изменить её">
            <div className="shortcut-list">{SHORTCUT_ACTIONS.map((action) => <ShortcutEditor key={action} action={action} value={shortcuts[action]} shortcuts={shortcuts} onChange={(value) => onChange({ ...settings, shortcuts: { ...shortcuts, [action]: value } })} />)}</div>
            <div className="settings-actions shortcut-reset"><button type="button" className="secondary-button" onClick={() => onChange({ ...settings, shortcuts: { ...DEFAULT_SHORTCUTS } })}><RotateCcw size={14} /> Сбросить все горячие клавиши</button></div>
          </SettingsGroup>
          <SettingsGroup title="Обновления" description="Проверка, загрузка и установка новых версий Neogara">
            <div className="update-policy" role="radiogroup" aria-label="Режим обновлений">
              <label className="update-policy-option">
                <input type="radio" name="neogara-update-policy" checked={settings.updatePolicy === 'auto'} onChange={() => onChange({ ...settings, updatePolicy: 'auto' })} />
                <span><strong>Автоматически</strong><small>Загружать в фоне и устанавливать при закрытии</small></span>
              </label>
              <label className="update-policy-option">
                <input type="radio" name="neogara-update-policy" checked={settings.updatePolicy === 'ask'} onChange={() => onChange({ ...settings, updatePolicy: 'ask' })} />
                <span><strong>Спрашивать перед загрузкой</strong><small>Проверять автоматически, но загружать после подтверждения</small></span>
              </label>
              <label className="update-policy-option">
                <input type="radio" name="neogara-update-policy" checked={settings.updatePolicy === 'manual'} onChange={() => onChange({ ...settings, updatePolicy: 'manual' })} />
                <span><strong>Только вручную</strong><small>Не проверять автоматически; проверка — кнопкой ниже</small></span>
              </label>
            </div>
            {desktop ? <>
              <p className="settings-note" role="status">{updateStatusText}</p>
              {updateDownloading && (
                <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={updateDownloading.percent} aria-label="Прогресс загрузки обновления">
                  <span style={{ width: `${updateDownloading.percent}%` }} />
                </div>
              )}
              <div className="settings-actions">
                <button type="button" className="secondary-button" onClick={onCheckForUpdates} disabled={updateChecking}><RefreshCw size={15} /> Проверить сейчас</button>
                {updateAvailableVersion && <button type="button" className="primary-button" onClick={onDownloadUpdate}><Download size={15} /> Загрузить обновление</button>}
                {updateDownloadedVersion && <button type="button" className="primary-button" onClick={onApplyUpdate}><RotateCw size={15} /> Перезапустить для обновления</button>}
              </div>
            </> : <p className="settings-note">Обновления доступны в desktop-версии Neogara.</p>}
            <p className="settings-note">
              <a className="update-whatsnew-link" href={`https://github.com/xenon-jpg/Neogara/releases/tag/v${packageJson.version}`} target="_blank" rel="noreferrer">Что нового в версии {packageJson.version}</a>
            </p>
            {updateHistory.length > 0 && (
              <div className="update-history">
                <strong>История обновлений</strong>
                <ul>
                  {updateHistory.slice(0, 5).map((entry) => (
                    <li key={`${entry.version}-${entry.at}`}>v{entry.version} · {formatUpdateWhen(entry.at)}</li>
                  ))}
                </ul>
              </div>
            )}
            {updateCheckLog.length > 0 && (
              <div className="update-history">
                <strong>Журнал проверок</strong>
                <ul>
                  {updateCheckLog.slice(0, 5).map((entry, index) => (
                    <li key={`${entry.at}-${index}`}>{formatUpdateWhen(entry.at)} — {updateCheckResultLabel(entry)}</li>
                  ))}
                </ul>
              </div>
            )}
          </SettingsGroup>
          <div className="settings-about"><img className="about-icon" src="icon.png" alt="" /><div><strong>Neogara</strong><span>Версия {packageJson.version}</span></div></div>
        </>}
      </div>
    </div>
  );
}

export const SettingsPanel = memo(SettingsPanelInner);
