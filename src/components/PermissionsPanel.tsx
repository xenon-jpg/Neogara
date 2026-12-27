import { memo, useMemo } from 'react';
import { ShieldCheck, Trash2 } from 'lucide-react';
import { PanelHeader } from './Panels';
import {
  PERMISSION_CHOICE_LABELS,
  SITE_PERMISSION_KEYS,
  SITE_PERMISSION_LABELS,
  siteHostname,
} from '../lib/permissions';
import type {
  DefaultPermissionMap,
  PermissionChoice,
  SitePermissionKey,
  SitePermissionMap,
} from '../types';

interface PermissionsPanelProps {
  currentUrl: string | null;
  permissions: SitePermissionMap;
  defaultPermissions: DefaultPermissionMap;
  supportedPermissions: SitePermissionKey[];
  desktop: boolean;
  nativeKind?: 'electron' | 'tauri' | null;
  onChange: (site: string, key: SitePermissionKey, choice: PermissionChoice | 'inherit') => void;
  onDefaultChange: (key: SitePermissionKey, choice: PermissionChoice) => void;
  onRemove: (site: string) => void;
}

const PERMISSION_CHOICES = Object.keys(PERMISSION_CHOICE_LABELS) as PermissionChoice[];

function PermissionChoices({ includeInherit = false }: { includeInherit?: boolean }) {
  return <>
    {includeInherit && <option value="inherit">По умолчанию</option>}
    {PERMISSION_CHOICES.map((choice) => <option value={choice} key={choice}>{PERMISSION_CHOICE_LABELS[choice]}</option>)}
  </>;
}

function PermissionRules({ site, rules, supported, desktop, onChange }: {
  site: string;
  rules: SitePermissionMap[string];
  supported: ReadonlySet<SitePermissionKey>;
  desktop: boolean;
  onChange: (site: string, key: SitePermissionKey, choice: PermissionChoice | 'inherit') => void;
}) {
  return (
    <div className="permission-rules">
      {SITE_PERMISSION_KEYS.map((key) => {
        const isSupported = supported.has(key);
        const label = SITE_PERMISSION_LABELS[key];
        return (
          <label className="permission-row" key={key} title={!isSupported ? 'Этот webview или операционная система не поддерживает управление этим разрешением' : undefined}>
            <span>{label}</span>
            <select
              value={rules[key] || 'inherit'}
              disabled={!desktop || !isSupported}
              onChange={(event) => onChange(site, key, event.target.value as PermissionChoice | 'inherit')}
              aria-label={`${label} — ${site}`}
            >
              <PermissionChoices includeInherit />
            </select>
          </label>
        );
      })}
    </div>
  );
}

function PermissionsPanelInner({
  currentUrl,
  permissions,
  defaultPermissions,
  supportedPermissions,
  desktop,
  nativeKind,
  onChange,
  onDefaultChange,
  onRemove,
}: PermissionsPanelProps) {
  const currentSite = siteHostname(currentUrl);
  const shell = nativeKind ?? (desktop ? 'electron' : null);
  const sites = useMemo(
    () => [...new Set([currentSite, ...Object.keys(permissions)].filter(Boolean))].sort(),
    [currentSite, permissions],
  );
  const supported = useMemo(() => new Set(supportedPermissions), [supportedPermissions]);
  return (
    <div className="panel-body">
      <PanelHeader icon={<ShieldCheck size={20} />} title="Разрешения сайтов" subtitle="По умолчанию и для каждого сайта" />
      {!desktop && <p className="settings-note">Разрешения работают в desktop-версии. Веб-превью не может управлять доступом iframe.</p>}
      <div className="permissions-scroll">
        <section className="permission-site permission-defaults">
          <div className="permission-site-heading"><div><strong>По умолчанию</strong><span>Применяются к сайтам без индивидуального правила</span></div></div>
          <div className="permission-rules">
            {SITE_PERMISSION_KEYS.map((key) => {
              const isSupported = supported.has(key);
              const label = SITE_PERMISSION_LABELS[key];
              return (
                <label className="permission-row" key={key} title={!isSupported ? 'Разрешение недоступно в этом native webview' : undefined}>
                  <span>{label}</span>
                  <select
                    value={defaultPermissions[key]}
                    disabled={!desktop || !isSupported}
                    onChange={(event) => onDefaultChange(key, event.target.value as PermissionChoice)}
                    aria-label={`По умолчанию: ${label}`}
                  >
                    <PermissionChoices />
                  </select>
                </label>
              );
            })}
          </div>
        </section>
        <div className="panel-list permissions-list">
          {!currentSite && sites.length === 0 && <div className="panel-empty"><span><ShieldCheck size={25} /></span><h3>Открой сайт</h3><p>Здесь можно настроить доступ текущей страницы к устройству.</p></div>}
          {sites.map((site) => (
            <section className="permission-site" key={site}>
              <div className="permission-site-heading"><div><strong>{site}</strong><span>{site === currentSite ? 'Текущий сайт' : 'Сохранённое правило'}</span></div><button type="button" className="icon-button subtle" disabled={!desktop} onClick={() => onRemove(site)} title={`Удалить правила для ${site}`} aria-label={`Удалить правила для ${site}`}><Trash2 size={14} /></button></div>
              <PermissionRules site={site} rules={permissions[site] || {}} supported={supported} desktop={desktop} onChange={onChange} />
            </section>
          ))}
        </div>
      </div>
      <div className="panel-footnote"><ShieldCheck size={13} /> {shell === 'tauri' ? 'Allow/deny применяются там, где webview поддерживает разрешение. Ask использует поведение платформы; приватные вкладки — deny. Подтверждение доступно только в Electron.' : desktop ? 'По умолчанию Neogara спрашивает перед доступом. Индивидуальное правило сайта имеет приоритет над общим.' : 'Веб-превью не запрашивает доступ к устройству'}</div>
    </div>
  );
}

export default memo(PermissionsPanelInner);
