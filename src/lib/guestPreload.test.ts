// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const preload = readFileSync(resolve(process.cwd(), 'electron/guest-preload.cjs'), 'utf8');

function setPipElement(root: Document | ShadowRoot, value: HTMLVideoElement | null): void {
  Object.defineProperty(root, 'pictureInPictureElement', {
    configurable: true,
    writable: true,
    value,
  });
}

afterEach(() => {
  document.body.innerHTML = '';
  setPipElement(document, null);
  vi.restoreAllMocks();
});

describe('Electron guest PiP preload', () => {
  it('forwards document and non-bubbling shadow-root events through IPC', () => {
    const regularVideo = document.createElement('video');
    document.body.appendChild(regularVideo);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const shadowVideo = document.createElement('video');
    shadow.appendChild(shadowVideo);
    setPipElement(shadow, null);

    const send = vi.fn();
    const preloadRequire = (name: string) => {
      if (name === 'electron') return { ipcRenderer: { send } };
      throw new Error(`Unexpected preload module: ${name}`);
    };
    new Function('require', 'document', 'window', preload)(preloadRequire, document, window);
    // Also covers a preload evaluated while the document is still loading.
    document.dispatchEvent(new Event('DOMContentLoaded'));
    send.mockClear();

    setPipElement(document, regularVideo);
    regularVideo.dispatchEvent(new Event('enterpictureinpicture'));
    expect(send).toHaveBeenLastCalledWith('neogara:pip-state', { active: true });
    setPipElement(document, null);
    regularVideo.dispatchEvent(new Event('leavepictureinpicture'));
    expect(send).toHaveBeenLastCalledWith('neogara:pip-state', { active: false });

    setPipElement(shadow, shadowVideo);
    shadowVideo.dispatchEvent(new Event('enterpictureinpicture'));
    expect(send).toHaveBeenLastCalledWith('neogara:pip-state', { active: true });
    setPipElement(shadow, null);
    shadowVideo.dispatchEvent(new Event('leavepictureinpicture'));
    expect(send).toHaveBeenLastCalledWith('neogara:pip-state', { active: false });
  });
});
