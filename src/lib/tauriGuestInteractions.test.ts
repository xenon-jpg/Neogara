// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// jsdom is a test-only dependency and does not ship TypeScript declarations.
// @ts-expect-error
import { JSDOM as JSDOMConstructor } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const script = readFileSync(resolve(process.cwd(), 'src-tauri/src/guest_interactions.js'), 'utf8')
  .replaceAll('__NEOGARA_GUEST_TOKEN__', 'test-token');
type Dom = InstanceType<typeof JSDOMConstructor>;
const windows: Dom[] = [];

type Harness = {
  dom: Dom;
  window: Window;
  location: { href: string };
  open: ReturnType<typeof vi.fn>;
  host: HTMLElement;
  shadow: ShadowRoot;
};

function createHarness(withBody = true): Harness {
  const dom = new JSDOMConstructor('<!doctype html><html><body></body></html>', {
    url: 'https://example.com/',
    runScripts: 'outside-only',
  });
  windows.push(dom);
  const { window } = dom;
  const { document } = window;
  if (!withBody) document.body?.remove();
  const open = vi.fn();
  Object.defineProperty(window, 'open', { configurable: true, value: open });

  // The production script intentionally uses a closed root. Open it only in
  // this test harness so the test can activate its menu buttons.
  const attachShadow = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
    return attachShadow.call(this, { ...init, mode: 'open' });
  };

  const location = { href: 'https://example.com/' };
  const fakeWindow = new Proxy(window, {
    get(target, property) {
      if (property === 'location') return location;
      const value = Reflect.get(target, property, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as unknown as Window;
  new Function('window', 'document', 'URL', 'MutationObserver', 'setTimeout', 'clearTimeout', script)(
    fakeWindow,
    document,
    URL,
    window.MutationObserver,
    setTimeout,
    clearTimeout,
  );
  const host = document.querySelector<HTMLElement>('[data-neogara-guest-menu]');
  if (!host?.shadowRoot) throw new Error('Guest menu host was not installed');
  return { dom, window: fakeWindow, location, open, host, shadow: host.shadowRoot };
}

function makeVideo(harness: Harness): HTMLVideoElement {
  const { document } = harness.dom.window;
  const video = document.createElement('video');
  video.src = 'https://cdn.example.com/video.mp4';
  Object.defineProperties(video, {
    readyState: { configurable: true, value: 2 },
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 360 },
    paused: { configurable: true, value: false },
    disablePictureInPicture: { configurable: true, value: false },
  });
  Object.defineProperty(document, 'pictureInPictureElement', {
    configurable: true,
    writable: true,
    value: null,
  });
  Object.defineProperty(document, 'exitPictureInPicture', {
    configurable: true,
    value: vi.fn(() => {
      Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, writable: true, value: null });
      return Promise.resolve();
    }),
  });
  document.body.appendChild(video);
  return video;
}

function contextMenu(harness: Harness, target: Element): MouseEvent {
  const event = new harness.dom.window.MouseEvent('contextmenu', {
    bubbles: true,
    composed: true,
    cancelable: true,
    clientX: 40,
    clientY: 50,
    button: 2,
  });
  target.dispatchEvent(event);
  return event;
}

function menuButton(harness: Harness, action: string): HTMLButtonElement {
  const button = harness.shadow.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
  if (!button) throw new Error(`Missing menu action ${action}`);
  return button;
}

async function clickMenuButton(harness: Harness, action: string): Promise<void> {
  menuButton(harness, action).dispatchEvent(new harness.dom.window.MouseEvent('click', {
    bubbles: true,
    composed: true,
    cancelable: true,
  }));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  for (const dom of windows.splice(0)) dom.window.close();
  vi.restoreAllMocks();
});

describe('Tauri guest interactions', () => {
  it('shows the video menu and toggles PiP on the real video', async () => {
    const harness = createHarness();
    const video = makeVideo(harness);
    const request = vi.fn(() => {
      Object.defineProperty(harness.dom.window.document, 'pictureInPictureElement', {
        configurable: true,
        writable: true,
        value: video,
      });
      return Promise.resolve();
    });
    Object.defineProperty(video, 'requestPictureInPicture', { configurable: true, value: request });

    const event = contextMenu(harness, video);
    expect(event.defaultPrevented).toBe(true);
    expect(harness.shadow.textContent).toContain('Picture in picture');
    expect(harness.shadow.textContent).toContain('Save video frame as…');
    await clickMenuButton(harness, 'pip');
    expect(request).toHaveBeenCalledOnce();
    expect(harness.open).toHaveBeenCalledOnce();
    const stateAction = new URL(harness.open.mock.calls[0][0] as string);
    expect(stateAction.pathname).toBe('pip-state');
    expect(JSON.parse(stateAction.searchParams.get('data') || '{}')).toEqual({ active: true });
    expect(harness.dom.window.document.pictureInPictureElement).toBe(video);

    contextMenu(harness, video);
    await clickMenuButton(harness, 'pip');
    expect(harness.dom.window.document.exitPictureInPicture).toHaveBeenCalledOnce();
  });

  it('changes loop and controls on the selected video', async () => {
    const harness = createHarness();
    const video = makeVideo(harness);
    contextMenu(harness, video);
    await clickMenuButton(harness, 'loop');
    expect(video.loop).toBe(true);
    contextMenu(harness, video);
    await clickMenuButton(harness, 'controls');
    expect(video.controls).toBe(true);
  });

  it('uses native new-tab actions for middle-click and Ctrl+click only', () => {
    const harness = createHarness();
    const link = harness.dom.window.document.createElement('a');
    link.href = 'https://example.com/next';
    harness.dom.window.document.body.appendChild(link);

    const ctrlClick = new harness.dom.window.MouseEvent('click', {
      bubbles: true, composed: true, cancelable: true, ctrlKey: true, button: 0,
    });
    link.dispatchEvent(ctrlClick);
    const middleClick = new harness.dom.window.MouseEvent('auxclick', {
      bubbles: true, composed: true, cancelable: true, button: 1,
    });
    link.dispatchEvent(middleClick);
    expect(ctrlClick.defaultPrevented).toBe(true);
    expect(middleClick.defaultPrevented).toBe(true);
    expect(harness.open).toHaveBeenCalledTimes(2);
    for (const [url] of harness.open.mock.calls) {
      const action = new URL(String(url));
      expect(action.protocol).toBe('neogara-action:');
      expect(action.pathname).toBe('open');
      expect(JSON.parse(action.searchParams.get('data') || '{}')).toEqual({ url: 'https://example.com/next' });
    }

    const ordinaryClick = new harness.dom.window.MouseEvent('click', {
      bubbles: true, composed: true, cancelable: true, button: 0,
    });
    harness.dom.window.document.body.dispatchEvent(ordinaryClick);
    expect(ordinaryClick.defaultPrevented).toBe(false);
    expect(harness.open).toHaveBeenCalledTimes(2);
  });

  it('forwards F11 and Ctrl+wheel through cancelled native navigations', () => {
    const harness = createHarness();
    const fullscreen = new harness.dom.window.KeyboardEvent('keydown', {
      bubbles: true, composed: true, cancelable: true, key: 'F11', code: 'F11',
    });
    harness.dom.window.document.dispatchEvent(fullscreen);
    expect(fullscreen.defaultPrevented).toBe(true);
    expect(new URL(harness.location.href).pathname).toBe('fullscreen');

    const wheel = new harness.dom.window.WheelEvent('wheel', {
      bubbles: true, composed: true, cancelable: true, ctrlKey: true, deltaY: -120,
    });
    harness.dom.window.document.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    const action = new URL(harness.location.href);
    expect(action.pathname).toBe('zoom');
    expect(JSON.parse(action.searchParams.get('data') || '{}')).toEqual({ deltaY: -120 });
  });

  it('moves the menu host into body when initialization ran before body existed', () => {
    const harness = createHarness(false);
    const { document } = harness.dom.window;
    const body = document.createElement('body');
    document.documentElement.appendChild(body);
    document.dispatchEvent(new harness.dom.window.Event('DOMContentLoaded'));
    expect(harness.host.parentNode).toBe(body);
  });

  it('leaves an ordinary right-click to the webview native menu', () => {
    const harness = createHarness();
    const event = contextMenu(harness, harness.dom.window.document.body);
    expect(event.defaultPrevented).toBe(false);
    expect(harness.shadow.querySelector('.menu.open')).toBeNull();
  });
});
