import { memo, useCallback, useEffect, useState, type FormEvent } from 'react';
import { ExternalLink, Puzzle, Trash2 } from 'lucide-react';
import type { InstalledExtension } from '../types';

export const CHROME_WEB_STORE_URL = 'https://chromewebstore.google.com';

interface ExtensionsPanelProps {
  onOpenExternal: (url: string) => void;
}

function ExtensionsPanelInner({ onOpenExternal }: ExtensionsPanelProps) {
  const bridge = typeof window !== 'undefined' ? window.neogara : undefined;
  const supported = Boolean(bridge?.listExtensions && bridge?.installExtension);

  const [items, setItems] = useState<InstalledExtension[]>([]);
  const [input, setInput] = useState('');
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

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = input.trim();
    if (!value || busy || !bridge?.installExtension) return;
    setBusy('install');
    setError('');
    try {
      const result = await bridge.installExtension(value);
      if (!result.ok) {
        setError(result.error || 'Не удалось установить расширение');
      } else {
        setInput('');
      }
      await reload();
    } catch {
      setError('Не удалось установить расширение');
    } finally {
      setBusy(null);
    }
  }

  async function toggle(item: InstalledExtension) {
    if (busy || !bridge?.setExtensionEnabled) return;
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
  }

  async function remove(item: InstalledExtension) {
    if (busy || !bridge?.removeExtension) return;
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
  }

  return (
    <div className="extensions-page">
      <div className="extensions-head">
        <h2><Puzzle size={18} /> Расширения</h2>
        <p>Установка из Chrome Web Store в Electron-версии.</p>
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
            <button
              type="button"
              className="secondary-button"
              onClick={() => onOpenExternal(CHROME_WEB_STORE_URL)}
            >
              <ExternalLink size={14} /> Chrome Web Store
            </button>
          </form>

          {error && <p className="extensions-error" role="alert">{error}</p>}

          {items.length === 0 ? (
            <p className="settings-note extensions-empty">Установленных расширений нет.</p>
          ) : (
            <ul className="extensions-list">
              {items.map((item) => (
                <li key={item.id}>
                  <div className="extensions-item-info">
                    <strong>{item.name}</strong>
                    <span>{item.version ? `Версия ${item.version}` : 'Версия не указана'}</span>
                    <span className="extensions-id">{item.id}</span>
                  </div>
                  <div className="extensions-item-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy !== null}
                      onClick={() => void toggle(item)}
                    >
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
