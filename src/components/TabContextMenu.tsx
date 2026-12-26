import { useState } from 'react';
import { Check, FolderPlus, Pin, Trash2, X } from 'lucide-react';
import type { Tab, TabGroup } from '../types';

const GROUP_COLORS = ['#9a8cff', '#67d7c1', '#f3c96b', '#ff8fa3', '#78b7ff'];

interface TabContextMenuProps {
  tab: Tab;
  groups: TabGroup[];
  x: number;
  y: number;
  onClose: () => void;
  onCloseTab: (id: string) => void;
  onTogglePin: (id: string) => void;
  onAssignGroup: (id: string, groupId?: string) => void;
  onCreateGroup: (name: string, color: string) => void;
  onRenameGroup: (id: string, name: string) => void;
  onDeleteGroup: (id: string) => void;
}

export default function TabContextMenu({ tab, groups, x, y, onClose, onCloseTab, onTogglePin, onAssignGroup, onCreateGroup, onRenameGroup, onDeleteGroup }: TabContextMenuProps) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(GROUP_COLORS[0]);
  const run = (callback: () => void) => { callback(); onClose(); };
  return (
    <div className="tab-context-scrim" onClick={onClose}>
      <section className="tab-context-menu" style={{ left: x, top: y }} onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()} role="menu" aria-label="Действия с вкладкой">
        <div className="tab-context-heading"><span>{tab.title || 'Новая вкладка'}</span><button type="button" className="icon-button subtle" onClick={onClose} aria-label="Закрыть меню"><X size={14} /></button></div>
        <button type="button" className="tab-context-item" disabled={tab.incognito} onClick={() => run(() => onTogglePin(tab.id))}><Pin size={15} />{tab.pinned ? 'Открепить вкладку' : 'Закрепить вкладку'}</button>
        <button type="button" className="tab-context-item" onClick={() => run(() => onCloseTab(tab.id))}><X size={15} />Закрыть вкладку</button>
        {!tab.incognito && <>
          <div className="tab-context-separator" />
          <div className="tab-context-label">Группа вкладок</div>
          <button type="button" className="tab-context-item" onClick={() => run(() => onAssignGroup(tab.id))}><span className="tab-group-dot empty" />{!tab.groupId ? <><span>Без группы</span><Check size={14} /></> : 'Без группы'}</button>
          <div className="tab-context-groups">
            {groups.map((group) => (
              <div className="tab-context-group" key={group.id}>
                <button type="button" className="tab-group-assign" onClick={() => run(() => onAssignGroup(tab.id, group.id))}><span className="tab-group-dot" style={{ background: group.color }} /><span>{group.name}</span>{tab.groupId === group.id && <Check size={14} />}</button>
                <input key={group.id} defaultValue={group.name} onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== group.name) onRenameGroup(group.id, name); }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} aria-label={`Название группы ${group.name}`} />
                <button type="button" className="icon-button subtle" onClick={() => onDeleteGroup(group.id)} title="Удалить группу" aria-label={`Удалить группу ${group.name}`}><Trash2 size={13} /></button>
              </div>
            ))}
          </div>
          <form className="tab-group-create" onSubmit={(event) => { event.preventDefault(); if (!name.trim()) return; run(() => onCreateGroup(name.trim(), color)); }}>
            <FolderPlus size={15} /><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Новая группа" aria-label="Название новой группы" /><input type="color" value={color} onChange={(event) => setColor(event.target.value)} aria-label="Цвет группы" />{GROUP_COLORS.map((item) => <button type="button" key={item} className={`group-color-choice ${color === item ? 'selected' : ''}`} style={{ background: item }} onClick={() => setColor(item)} aria-label={`Цвет ${item}`} />)}<button type="submit" className="primary-small" disabled={!name.trim()}>Добавить</button>
          </form>
        </>}
        {tab.incognito && <p className="tab-context-note">Группы и закрепление недоступны в инкогнито.</p>}
      </section>
    </div>
  );
}
