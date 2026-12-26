import { useState } from 'react';
import {
  Bookmark,
  Check,
  Clock3,
  Download,
  ExternalLink,
  FolderOpen,
  Globe2,
  History,
  Moon,
  Search,
  Sun,
  Trash2,
} from 'lucide-react';
import { SEARCH_ENGINES, formatBytes, formatTime, hostname } from '../lib/browser';
import type { Bookmark as BookmarkType, DownloadEntry, HistoryEntry, Settings } from '../types';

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
  onNavigate: (url: string) => void;
  onClear: () => void;
}

export function HistoryPanel({ entries, onNavigate, onClear }: HistoryPanelProps) {
  const [query, setQuery] = useState('');
  const filtered = entries.filter((entry) => `${entry.title} ${entry.url}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="panel-body">
      <PanelHeader
        icon={<History size={20} />}
        title="История"
        subtitle="Твои недавние страницы"
        action={entries.length > 0 ? <button className="icon-button subtle" onClick={onClear} title="Очистить историю"><Trash2 size={16} /></button> : undefined}
      />
      <label className="panel-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти в истории" /></label>
      <div className="panel-list">
        {filtered.length ? filtered.map((entry) => (
          <button className="history-row" key={entry.id} onClick={() => onNavigate(entry.url)}>
            <span className="row-favicon">{hostname(entry.url).slice(0, 1).toUpperCase()}</span>
            <span className="row-copy"><strong>{entry.title || hostname(entry.url)}</strong><span>{entry.url}</span><small>{formatTime(entry.visitedAt)}</small></span>
            <ExternalLink size={14} className="row-action-icon" />
          </button>
        )) : <div className="panel-empty"><span><History size={25} /></span><h3>{query ? 'Ничего не найдено' : 'История пока пуста'}</h3><p>{query ? 'Попробуй другой запрос.' : 'Открывай сайты — Neogara бережно сохранит маршрут.'}</p></div>}
      </div>
      <div className="panel-footnote"><Clock3 size={13} /> Хранится только на этом устройстве</div>
    </div>
  );
}

interface BookmarksPanelProps {
  bookmarks: BookmarkType[];
  currentUrl: string | null;
  onNavigate: (url: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
}

export function BookmarksPanel({ bookmarks, currentUrl, onNavigate, onRemove, onAdd }: BookmarksPanelProps) {
  const [query, setQuery] = useState('');
  const filtered = bookmarks.filter((bookmark) => `${bookmark.title} ${bookmark.url}`.toLowerCase().includes(query.toLowerCase()));
  return (
    <div className="panel-body">
      <PanelHeader
        icon={<Bookmark size={20} />}
        title="Закладки"
        subtitle="Самое важное — под рукой"
        action={<button className="icon-button subtle" onClick={onAdd} disabled={!currentUrl} title="Добавить текущую страницу"><Bookmark size={16} /></button>}
      />
      <label className="panel-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти закладку" /></label>
      <div className="panel-list">
        {filtered.length ? filtered.map((bookmark) => (
          <div className="bookmark-row" key={bookmark.id}>
            <button className="bookmark-open" onClick={() => onNavigate(bookmark.url)}>
              <span className="row-favicon bookmark-favicon"><Bookmark size={15} /></span>
              <span className="row-copy"><strong>{bookmark.title || hostname(bookmark.url)}</strong><span>{bookmark.url}</span></span>
            </button>
            <button className="icon-button subtle row-remove" onClick={() => onRemove(bookmark.id)} title="Удалить закладку"><Trash2 size={15} /></button>
          </div>
        )) : <div className="panel-empty"><span><Bookmark size={25} /></span><h3>{query ? 'Ничего не найдено' : 'Закладок пока нет'}</h3><p>{query ? 'Попробуй другой запрос.' : 'Нажми на звёздочку в адресной строке, чтобы сохранить страницу.'}</p>{currentUrl && <button className="primary-small" onClick={onAdd}>Добавить текущую страницу</button>}</div>}
      </div>
      <div className="panel-footnote"><Bookmark size={13} /> {bookmarks.length} {bookmarks.length === 1 ? 'закладка' : 'закладок'}</div>
    </div>
  );
}

interface DownloadsPanelProps {
  downloads: DownloadEntry[];
  onOpenFolder: () => void;
}

export function DownloadsPanel({ downloads, onOpenFolder }: DownloadsPanelProps) {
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
          return (
            <div className="download-row" key={download.id}>
              <span className="download-icon"><Download size={18} /></span>
              <div className="download-copy"><strong>{download.filename}</strong><span>{download.state === 'completed' ? 'Готово' : download.state === 'progressing' ? `${formatBytes(download.receivedBytes)} из ${formatBytes(download.totalBytes)}` : download.state === 'cancelled' ? 'Отменено' : 'Ошибка загрузки'}</span>{download.state === 'progressing' && <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>}{download.error && <small>{download.error}</small>}</div>
              {download.state === 'completed' && <Check size={17} className="download-check" />}
            </div>
          );
        }) : <div className="panel-empty"><span><Download size={25} /></span><h3>Загрузок пока нет</h3><p>Файлы из браузера появятся здесь. Их можно найти в папке «Загрузки».</p><button className="primary-small" onClick={onOpenFolder}>Открыть папку</button></div>}
      </div>
      <div className="panel-footnote"><FolderOpen size={13} /> Сохраняются в системную папку загрузок</div>
    </div>
  );
}

interface SettingsPanelProps {
  settings: Settings;
  onChange: (settings: Settings) => void;
  onClearData: () => void;
}

export function SettingsPanel({ settings, onChange, onClearData }: SettingsPanelProps) {
  return (
    <div className="panel-body settings-body">
      <PanelHeader icon={<Globe2 size={20} />} title="Настройки" subtitle="Neogara под тебя" />
      <section className="settings-section">
        <div className="settings-label"><span>Оформление</span><small>Выбери комфортный свет</small></div>
        <div className="theme-options">
          <button className={settings.theme === 'dark' ? 'selected' : ''} onClick={() => onChange({ ...settings, theme: 'dark' })}><Moon size={17} /><span>Тёмная</span>{settings.theme === 'dark' && <Check size={14} />}</button>
          <button className={settings.theme === 'light' ? 'selected' : ''} onClick={() => onChange({ ...settings, theme: 'light' })}><Sun size={17} /><span>Светлая</span>{settings.theme === 'light' && <Check size={14} />}</button>
        </div>
      </section>
      <section className="settings-section">
        <label className="settings-label" htmlFor="search-engine"><span>Поисковая система</span><small>Используется при вводе запроса</small></label>
        <div className="select-wrap"><select id="search-engine" value={settings.searchEngine} onChange={(event) => onChange({ ...settings, searchEngine: event.target.value as Settings['searchEngine'] })}>{Object.entries(SEARCH_ENGINES).map(([value, engine]) => <option value={value} key={value}>{engine.label}</option>)}</select></div>
      </section>
      <section className="settings-section settings-toggles">
        <label className="toggle-row"><span><strong>Панель закладок</strong><small>Показывать сохранённые сайты под адресной строкой</small></span><input type="checkbox" checked={settings.showBookmarksBar} onChange={(event) => onChange({ ...settings, showBookmarksBar: event.target.checked })} /><i /></label>
        <label className="toggle-row"><span><strong>Ссылки в новой вкладке</strong><small>Открывать ссылки из страниц отдельной вкладкой</small></span><input type="checkbox" checked={settings.openLinksInNewTab} onChange={(event) => onChange({ ...settings, openLinksInNewTab: event.target.checked })} /><i /></label>
      </section>
      <section className="settings-section danger-zone"><div className="settings-label"><span>Личные данные</span><small>История и закладки хранятся локально</small></div><button className="danger-button" onClick={onClearData}><Trash2 size={15} /> Очистить историю и закладки</button></section>
      <div className="settings-about"><span className="about-logo">N</span><div><strong>Neogara</strong><span>Версия 0.1 · сделано для скорости</span></div></div>
    </div>
  );
}
