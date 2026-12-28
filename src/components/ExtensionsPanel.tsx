import { memo, useCallback, useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, Puzzle, Settings, Settings2, Trash2 } from 'lucide-react';
import type { InstalledExtension } from '../types';

export const CHROME_WEB_STORE_URL = 'https://chromewebstore.google.com';

interface ExtensionsBridgeState {
  supported: boolean;
  items: InstalledExtension[];
  error: string;
  busy: string | null;
  reload: () => Promise<void>;
  install: (input: string) => Promise<boolean>;
  toggle: (item: InstalledExtension) => Promise<void>;
  remove: (item: InstalledExtension) => Promise<void>;
}

/** Shared extension list state for the page and the toolbar popup. */
function useExtensionsBridge(): ExtensionsBridgeState {
  const bridge = typeof window !== 'undefined' ? window.neogara : undefined;
  const supported = Boolean(bridge?.listExtensions && bridge?.installExtension);

  const [items, setItems] = useState<InstalledExtension[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    if (!bridge?.listExtensions) return;
    try {
      setItems(await bridge.listExtensions());
    } catch {
      setError('Не удалось получить список расширений');
    }
  }, [bridge]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Installs done from the Chrome Web Store tab land in the main process;
  // refresh both the popup and the page when that happens.
  useEffect(() => {
    if (!bridge?.onExtensionsChanged) return;
    return bridge.onExtensionsChanged(() => {
      void reload();
    });
  }, [bridge, reload]);

  const install = useCallback(
    async (input: string) => {
      if (!bridge?.installExtension) return false;
      setBusy('install');
      setError('');
      try {
        // Download first without enabling, show the manifest permissions,
        // and only then enable (or delete the download when declined).
        const result = await bridge.installExtension(input, false);
        if (!result.ok) {
          setError(result.error || 'Не удалось установить расширение');
          await reload();
          return false;
        }
        const installed = result.extension;
        if (installed && result.needsConfirmation) {
          const permissions = result.permissions || [];
          if (permissions.length > 0) {
            const confirmed = window.confirm(
              `Расширение запрашивает разрешения:\n\n${permissions.map((permission) => `• ${permission}`).join('\n')}\n\nУстановить расширение?`,
            );
            if (!confirmed) {
              await bridge.removeExtension?.(installed.id).catch(() => undefined);
              await reload();
              return false;
            }
          }
          const enableResult = await bridge.setExtensionEnabled?.(installed.id, true);
          if (enableResult && !enableResult.ok) {
            setError(enableResult.error || 'Не удалось включить расширение');
            await reload();
            return false;
          }
        }
        await reload();
        return true;
      } catch {
        setError('Не удалось установить расширение');
        return false;
      } finally {
        setBusy(null);
      }
    },
    [bridge, reload],
  );

  const toggle = useCallback(
    async (item: InstalledExtension) => {
      if (!bridge?.setExtensionEnabled) return;
      setBusy(item.id);
      setError('');
      try {
        const result = await bridge.setExtensionEnabled(item.id, !item.enabled);
        if (!result.ok) setError(result.error || 'Не удалось изменить состояние расширения');
        await reload();
      } catch {
        setError('Не удалось изменить состояние расширения');
      } finally {
        setBusy(null);
      }
    },
    [bridge, reload],
  );

  const remove = useCallback(
    async (item: InstalledExtension) => {
      if (!bridge?.removeExtension) return;
      if (!window.confirm(`Удалить расширение «${item.name}»?`)) return;
      setBusy(item.id);
      setError('');
      try {
        const result = await bridge.removeExtension(item.id);
        if (!result.ok) setError(result.error || 'Не удалось удалить расширение');
        await reload();
      } catch {
        setError('Не удалось удалить расширение');
      } finally {
        setBusy(null);
      }
    },
    [bridge, reload],
  );

  return { supported, items, error, busy, reload, install, toggle, remove };
}

function ExtensionIcon({ item }: { item: InstalledExtension }) {
  if (item.icon) return <img className="extension-icon" src={item.icon} alt="" width={20} height={20} />;
  return (
    <span className="extension-icon extension-icon-fallback">
      <Puzzle size={16} />
    </span>
  );
}

/** Brave-style puzzle-button popup: quick list, toggles, manage entry point. */
export function ExtensionsPopup({
  onManage,
  onOpenOptions,
}: {
  onManage: () => void;
  onOpenOptions?: (url: string) => void;
}) {
  const { supported, items, error, busy, toggle, remove } = useExtensionsBridge();

  return (
    <div className="extensions-popup" role="dialog" aria-label="Расширения">
      <div className="extensions-popup-head">
        <strong>Расширения</strong>
        <span className="extensions-popup-count">{supported ? items.length : ''}</span>
      </div>

      {!supported ? (
        <p className="settings-note extensions-popup-note">
          Загрузка расширений доступна в desktop-версии для Electron. В текущей оболочке расширения не поддерживаются.
        </p>
      ) : items.length === 0 ? (
        <p className="settings-note extensions-popup-note">
          Установленных расширений нет. Откройте Chrome Web Store в любой вкладке и нажмите «Add to Chrome» на странице расширения.
        </p>
      ) : (
        <ul className="extensions-popup-list">
          {items.map((item) => (
            <li key={item.id} className={item.enabled ? '' : 'is-disabled'}>
              <ExtensionIcon item={item} />
              <div className="extensions-popup-info">
                <strong title={item.name}>{item.name}</strong>
                <span>{item.version ? `Версия ${item.version}` : 'Версия не указана'}</span>
              </div>
              {item.enabled && item.optionsUrl && onOpenOptions && (
                <button
                  type="button"
                  className="icon-button subtle"
                  onClick={() => onOpenOptions(item.optionsUrl as string)}
                  aria-label={`Настройки: ${item.name}`}
                  title="Настройки расширения"
                >
                  <Settings size={14} />
                </button>
              )}
              <button
                type="button"
                className="secondary-button extensions-popup-toggle"
                disabled={busy !== null}
                onClick={() => void toggle(item)}
                title={item.enabled ? 'Выключить расширение' : 'Включить расширение'}
              >
                {item.enabled ? 'Выкл' : 'Вкл'}
              </button>
              <button
                type="button"
                className="icon-button subtle"
                disabled={busy !== null}
                onClick={() => void remove(item)}
                aria-label={`Удалить ${item.name}`}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p className="extensions-error extensions-popup-error" role="alert">
          {error}
        </p>
      )}

      <button type="button" className="extensions-popup-manage" onClick={onManage}>
        <Settings2 size={15} /> Управление расширениями
      </button>
    </div>
  );
}

interface ExtensionsPanelProps {
  onOpenExternal: (url: string) => void;
}

function ExtensionsPanelInner({ onOpenExternal }: ExtensionsPanelProps) {
  const { supported, items, error, busy, install, toggle, remove } = useExtensionsBridge();
  const [input, setInput] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value || busy) return;
    if (await install(value)) setInput('');
  }

  return (
    <div className="extensions-page">
      <div className="extensions-head">
        <h2>
          <Puzzle size={18} /> Расширения
        </h2>
        <p>Установка из Chrome Web Store в Electron-версии. На странице расширения в магазине кнопка «Add to Chrome» ставит его прямо отсюда.</p>
      </div>

      {!supported ? (
        <p className="settings-note extensions-note">
          Загрузка расширений доступна в desktop-версии для Electron. В текущей оболочке расширения не поддерживаются.
        </p>
      ) : (
        <>
          <form className="extensions-add" onSubmit={submit}>
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Ссылка из Chrome Web Store или ID расширения"
              aria-label="Ссылка из Chrome Web Store или ID расширения"
              spellCheck={false}
            />
            <button type="submit" className="primary-button" disabled={!input.trim() || busy !== null}>
              {busy === 'install' ? 'Добавление…' : 'Добавить'}
            </button>
            <button type="button" className="secondary-button" onClick={() => onOpenExternal(CHROME_WEB_STORE_URL)}>
              <ExternalLink size={14} /> Chrome Web Store
            </button>
          </form>

          {error && (
            <p className="extensions-error" role="alert">
              {error}
            </p>
          )}

          {items.length === 0 ? (
            <p className="settings-note extensions-empty">Установленных расширений нет.</p>
          ) : (
            <ul className="extensions-list">
              {items.map((item) => (
                <li key={item.id}>
                  <ExtensionIcon item={item} />
                  <div className="extensions-item-info">
                    <strong>{item.name}</strong>
                    <span>{item.version ? `Версия ${item.version}` : 'Версия не указана'}</span>
                    <span className="extensions-id">{item.id}</span>
                  </div>
                  <div className="extensions-item-actions">
                    {item.enabled && item.optionsUrl && (
                      <button
                        type="button"
                        className="icon-button subtle"
                        onClick={() => onOpenExternal(item.optionsUrl as string)}
                        aria-label={`Настройки: ${item.name}`}
                        title="Настройки расширения"
                      >
                        <Settings size={15} />
                      </button>
                    )}
                    <button type="button" className="secondary-button" disabled={busy !== null} onClick={() => void toggle(item)}>
                      {item.enabled ? 'Выключить' : 'Включить'}
                    </button>
                    <button
                      type="button"
                      className="icon-button subtle"
                      disabled={busy !== null}
                      onClick={() => void remove(item)}
                      aria-label={`Удалить ${item.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <p className="settings-note extensions-note">
            Расширения работают в обычных вкладках Electron-версии и не загружаются в инкогнито. Некоторые API расширений Electron не поддерживает.
          </p>
        </>
      )}
    </div>
  );
}

const ExtensionsPanel = memo(ExtensionsPanelInner);
export default ExtensionsPanel;
