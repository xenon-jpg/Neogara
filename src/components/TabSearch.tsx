import { memo, useMemo, useState } from 'react';
import { EyeOff, Pin, Search, X } from 'lucide-react';
import { hostname } from '../lib/browser';
import type { Tab, TabGroup } from '../types';

interface TabSearchProps {
  tabs: Tab[];
  groups: TabGroup[];
  activeTabId: string;
  onSelect: (id: string) => void;
  onCloseTab: (id: string) => void;
  onClose: () => void;
}

function TabSearchInner({ tabs, groups, activeTabId, onSelect, onCloseTab, onClose }: TabSearchProps) {
  const [query, setQuery] = useState('');
  const groupsById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const searchText = useMemo(
    () => tabs.map((tab) => {
      const group = tab.groupId ? groupsById.get(tab.groupId) : undefined;
      return `${tab.title} ${tab.url || ''} ${group?.name || ''}`.toLocaleLowerCase();
    }),
    [groupsById, tabs],
  );
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return tabs;
    return tabs.filter((_, index) => searchText[index].includes(needle));
  }, [query, searchText, tabs]);

  return (
    <div className="tab-search-scrim" onClick={onClose}>
      <section className="tab-search-modal" role="dialog" aria-modal="true" aria-label="Поиск по вкладкам" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
        <label className="tab-search-input"><Search size={18} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти среди открытых вкладок" aria-label="Поиск по вкладкам" /><button type="button" className="icon-button subtle" onClick={onClose} aria-label="Закрыть поиск"><X size={16} /></button></label>
        <div className="tab-search-results">
          {filtered.length ? filtered.map((tab) => {
            const group = tab.groupId ? groupsById.get(tab.groupId) : undefined;
            return (
              <div className={`tab-search-row ${tab.id === activeTabId ? 'active' : ''}`} key={tab.id}>
                <button className="tab-search-open" onClick={() => onSelect(tab.id)}>
                  <span className="row-favicon">{tab.incognito ? <EyeOff size={15} /> : tab.pinned ? <Pin size={15} /> : hostname(tab.url).slice(0, 1).toUpperCase()}</span>
                  <span className="row-copy"><strong>{tab.title || hostname(tab.url)}</strong><span>{tab.url || 'Новая вкладка'}{group ? ` · ${group.name}` : ''}</span></span>
                </button>
                <button type="button" className="icon-button subtle row-remove" onClick={() => onCloseTab(tab.id)} title="Закрыть вкладку" aria-label={`Закрыть ${tab.title || 'вкладку'}`}><X size={14} /></button>
              </div>
            );
          }) : <div className="panel-empty"><span><Search size={25} /></span><h3>Вкладок не найдено</h3><p>Попробуй другое название или адрес.</p></div>}
        </div>
        <div className="panel-footnote"><Search size={13} /> {filtered.length} из {tabs.length} вкладок</div>
      </section>
    </div>
    );
}

export default memo(TabSearchInner);
