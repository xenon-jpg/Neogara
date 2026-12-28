// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh" }
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const preload = readFileSync(resolve(process.cwd(), 'electron/guest-preload.cjs'), 'utf8');

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('Chrome Web Store install button in the guest preload', () => {
  it('re-enables the disabled "Add to Chrome" button and installs through IPC', async () => {
    const banner = document.createElement('div');
    banner.textContent = 'Switch to Chrome to install extensions and themes';
    document.body.appendChild(banner);

    const button = document.createElement('button');
    button.textContent = 'Add to Chrome';
    button.setAttribute('disabled', '');
    button.setAttribute('jsaction', 'click:storeInstall');
    document.body.appendChild(button);

    const invoke = vi.fn(async () => ({ ok: true }));
    const send = vi.fn();
    const preloadRequire = (name: string) => {
      if (name === 'electron') return { ipcRenderer: { send, invoke } };
      throw new Error(`Unexpected preload module: ${name}`);
    };
    new Function('require', 'document', 'window', preload)(preloadRequire, document, window);
    document.dispatchEvent(new Event('DOMContentLoaded'));

    const enhanced = document.querySelector<HTMLButtonElement>('button[data-neogara-store-install="1"]');
    expect(enhanced).not.toBeNull();
    expect(enhanced?.hasAttribute('disabled')).toBe(false);
    expect(enhanced?.hasAttribute('jsaction')).toBe(false);
    expect(enhanced).not.toBe(button);
    expect(banner.style.display).toBe('none');

    enhanced?.click();
    expect(invoke).toHaveBeenCalledWith('extensions:install-from-store', {
      input: 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
      enableAfterInstall: false,
    });
    // The click feedback appears synchronously, the result resolves async.
    expect(enhanced?.textContent).toBe('Добавление…');
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenLastCalledWith('extensions:set-enabled-from-store', {
      id: 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
      enabled: true,
    });
    await new Promise((resolveMs) => setTimeout(resolveMs, 0));
    expect(enhanced?.textContent).toBe('Установлено');
  });

  it('enhances the button only once even if the preload runs twice', () => {
    const button = document.createElement('button');
    button.textContent = 'Add to Chrome';
    document.body.appendChild(button);

    const invoke = vi.fn(async () => ({ ok: true }));
    const preloadRequire = (name: string) => {
      if (name === 'electron') return { ipcRenderer: { send: vi.fn(), invoke } };
      throw new Error(`Unexpected preload module: ${name}`);
    };
    // Two preload evaluations (main frame + re-scan) must not clone twice:
    // the dataset marker keeps exactly one enhanced button.
    new Function('require', 'document', 'window', preload)(preloadRequire, document, window);
    new Function('require', 'document', 'window', preload)(preloadRequire, document, window);
    document.dispatchEvent(new Event('DOMContentLoaded'));

    const enhanced = document.querySelectorAll('button[data-neogara-store-install="1"]');
    expect(enhanced).toHaveLength(1);
    expect(invoke).not.toHaveBeenCalled();
  });
});
