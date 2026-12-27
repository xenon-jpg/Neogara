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

    const link = document.createElement('a');
    link.href = 'https://example.com/';
    document.body.appendChild(link);
    const ctrlClick = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true, button: 0 });
    link.dispatchEvent(ctrlClick);
    expect(ctrlClick.defaultPrevented).toBe(true);
    expect(send).toHaveBeenLastCalledWith('neogara:open-link', { url: 'https://example.com/', forceNewTab: true });

    const metaClick = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true, button: 0 });
    link.dispatchEvent(metaClick);
    expect(metaClick.defaultPrevented).toBe(true);
    expect(send).toHaveBeenLastCalledWith('neogara:open-link', { url: 'https://example.com/', forceNewTab: true });

    const middleClick = new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 });
    link.dispatchEvent(middleClick);
    expect(middleClick.defaultPrevented).toBe(true);
    expect(send).toHaveBeenLastCalledWith('neogara:open-link', { url: 'https://example.com/', forceNewTab: true });

    const ordinaryClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    const beforeOrdinaryClick = send.mock.calls.length;
    document.body.dispatchEvent(ordinaryClick);
    expect(ordinaryClick.defaultPrevented).toBe(false);
    expect(send).toHaveBeenCalledTimes(beforeOrdinaryClick);

    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -120 });
    document.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(send).toHaveBeenLastCalledWith('neogara:zoom-wheel', { deltaY: -120 });

    const fullscreen = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'F11', code: 'F11' });
    document.dispatchEvent(fullscreen);
    expect(fullscreen.defaultPrevented).toBe(true);
    expect(send).toHaveBeenLastCalledWith('neogara:fullscreen');
  });
});
