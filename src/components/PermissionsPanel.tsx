import { ShieldCheck, Trash2 } from 'lucide-react';
import { PanelHeader } from './Panels';
import { PERMISSION_CHOICE_LABELS, SITE_PERMISSION_KEYS, SITE_PERMISSION_LABELS, siteHostname } from '../lib/permissions';
import type { PermissionChoice, SitePermissionKey, SitePermissionMap } from '../types';

interface PermissionsPanelProps {
  currentUrl: string | null;
  permissions: SitePermissionMap;
  desktop: boolean;
  nativeKind?: 'electron' | 'tauri' | null;
  onChange: (site: string, key: SitePermissionKey, choice: PermissionChoice) => void;
  onRemove: (site: string) => void;
}

function PermissionRules({ site, rules, desktop, onChange }: {
  site: string;
  rules: SitePermissionMap[string];
  desktop: boolean;
  onChange: (site: string, key: SitePermissionKey, choice: PermissionChoice) => void;
}) {
  return (
    <div className="permission-rules">
      {SITE_PERMISSION_KEYS.map((key) => (
        <label className="permission-row" key={key}>
          <span>{SITE_PERMISSION_LABELS[key]}</span>
          <select value={rules[key] || 'ask'} disabled={!desktop} onChange={(event) => onChange(site, key, event.target.value as PermissionChoice)} aria-label={`${SITE_PERMISSION_LABELS[key]} — ${site}`}>
            {(Object.keys(PERMISSION_CHOICE_LABELS) as PermissionChoice[]).map((choice) => <option value={choice} key={choice}>{PERMISSION_CHOICE_LABELS[choice]}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}

export default function PermissionsPanel({ currentUrl, permissions, desktop, nativeKind, onChange, onRemove }: PermissionsPanelProps) {
  const currentSite = siteHostname(currentUrl);
  const shell = nativeKind ?? (desktop ? 'electron' : null);
  const sites = [...new Set([currentSite, ...Object.keys(permissions)].filter(Boolean))].sort();
  return (
    <div className="panel-body">
      <PanelHeader icon={<ShieldCheck size={20} />} title="Разрешения сайтов" subtitle="Камера, микрофон и другие доступы" />
      {!desktop && <p className="settings-note">Разрешения работают в desktop-версии. Веб-превью не может управлять доступом iframe.</p>}
      <div className="panel-list permissions-list">
        {!currentSite && <div className="panel-empty"><span><ShieldCheck size={25} /></span><h3>Открой сайт</h3><p>Здесь можно настроить доступ текущей страницы к устройству.</p></div>}
        {sites.map((site) => (
          <section className="permission-site" key={site}>
            <div className="permission-site-heading"><div><strong>{site}</strong><span>{site === currentSite ? 'Текущий сайт' : 'Сохранённое правило'}</span></div><button type="button" className="icon-button subtle" onClick={() => onRemove(site)} title={`Удалить правила для ${site}`} aria-label={`Удалить правила для ${site}`}><Trash2 size={14} /></button></div>
            <PermissionRules site={site} rules={permissions[site] || {}} desktop={desktop} onChange={onChange} />
          </section>
        ))}
      </div>
      <div className="panel-footnote"><ShieldCheck size={13} /> {shell === 'tauri' ? 'Сохранённые allow/deny применяются; ask использует поведение платформы (на Linux — deny), приватные вкладки — deny. Подтверждение доступно только в Electron.' : desktop ? 'По умолчанию Neogara спрашивает перед доступом' : 'Веб-превью не запрашивает доступ к устройству'}</div>
    </div>
  );
}
