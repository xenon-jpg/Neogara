// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const script = readFileSync(resolve(process.cwd(), 'scripts/video-pip.js'), 'utf8');

type PipResult = { ok: boolean; active: boolean; error?: string };

function runPip(request?: { source: string; x: number | null; y: number | null }): Promise<PipResult> | PipResult {
  // The helper is guest JavaScript, not a React module. Supplying the jsdom
  // document keeps this test focused on its real DOM traversal and API calls.
  const expression = `((neogaraPipTarget) => (${script}))(${request ? JSON.stringify(request) : 'null'})`;
  return new Function('document', `return (${expression});`)(document) as Promise<PipResult> | PipResult;
}

function setPictureInPictureElement(value: HTMLVideoElement | null): void {
  Object.defineProperty(document, 'pictureInPictureElement', {
    configurable: true,
    writable: true,
    value,
  });
}

function makeVideo(overrides: Record<string, unknown> = {}, parent: HTMLElement | ShadowRoot = document.body): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperties(video, {
    readyState: { configurable: true, value: 1 },
    videoWidth: { configurable: true, value: 640 },
    videoHeight: { configurable: true, value: 360 },
    paused: { configurable: true, value: false },
    disablePictureInPicture: { configurable: true, value: false },
    ...Object.fromEntries(Object.entries(overrides).map(([key, value]) => [key, { configurable: true, value }])),
  });
  parent.appendChild(video);
  return video;
}

beforeEach(() => {
  setPictureInPictureElement(null);
  Object.defineProperty(document, 'pictureInPictureEnabled', {
    configurable: true,
    value: true,
  });
  Object.defineProperty(document, 'exitPictureInPicture', {
    configurable: true,
    value: vi.fn(() => {
      setPictureInPictureElement(null);
      return Promise.resolve();
    }),
  });
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('guest video picture-in-picture helper', () => {
  it('enters and leaves the real video using its actual document state', async () => {
    const video = makeVideo();
    const request = vi.fn(() => {
      setPictureInPictureElement(video);
      return Promise.resolve();
    });
    Object.defineProperty(video, 'requestPictureInPicture', { configurable: true, value: request });

    await expect(runPip()).resolves.toEqual({ ok: true, active: true });
    expect(request).toHaveBeenCalledOnce();
    expect(document.pictureInPictureElement).toBe(video);

    await expect(runPip()).resolves.toEqual({ ok: true, active: false });
    expect(document.exitPictureInPicture).toHaveBeenCalledOnce();
    expect(document.pictureInPictureElement).toBeNull();
  });

  it('reports a site-disabled video without requesting PiP', async () => {
    const video = makeVideo({ disablePictureInPicture: true });
    const request = vi.fn();
    Object.defineProperty(video, 'requestPictureInPicture', { configurable: true, value: request });

    const result = await runPip();
    expect(result).toMatchObject({ ok: false, active: false });
    expect(result.error).toContain('отключил');
    expect(request).not.toHaveBeenCalled();
  });

  it('waits for video metadata before requesting PiP', async () => {
    makeVideo({ readyState: 0, videoWidth: 0, videoHeight: 0 });
    const result = await runPip();
    expect(result).toMatchObject({ ok: false, active: false });
    expect(result.error).toContain('еще не загружено');
  });

  it('turns an activation rejection into explicit feedback', async () => {
    const video = makeVideo();
    const error = new Error('denied');
    error.name = 'NotAllowedError';
    Object.defineProperty(video, 'requestPictureInPicture', {
      configurable: true,
      value: vi.fn(() => Promise.reject(error)),
    });

    const result = await runPip();
    expect(result).toMatchObject({ ok: false, active: false });
    expect(result.error).toContain('взаимодействия');
  });

  it('does not claim success when a webview resolves without entering PiP', async () => {
    const video = makeVideo();
    Object.defineProperty(video, 'requestPictureInPicture', {
      configurable: true,
      value: vi.fn(() => Promise.resolve()),
    });

    const result = await runPip();
    expect(result).toMatchObject({ ok: false, active: false });
    expect(result.error).toContain('не поддерживается');
  });

  it('finds a video inside an open shadow root and uses its shadow state', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const video = makeVideo({}, shadow);
    const setShadowElement = (value: HTMLVideoElement | null) => {
      Object.defineProperty(shadow, 'pictureInPictureElement', {
        configurable: true,
        writable: true,
        value,
      });
    };
    setShadowElement(null);
    const exit = vi.fn(() => {
      setShadowElement(null);
      return Promise.resolve();
    });
    Object.defineProperty(shadow, 'exitPictureInPicture', {
      configurable: true,
      value: exit,
    });
    Object.defineProperty(video, 'requestPictureInPicture', {
      configurable: true,
      value: vi.fn(() => {
        setShadowElement(video);
        return Promise.resolve();
      }),
    });

    await expect(runPip()).resolves.toEqual({ ok: true, active: true });
    await expect(runPip()).resolves.toEqual({ ok: true, active: false });
    expect(exit).toHaveBeenCalledOnce();
  });

  it('finds a video in a same-origin iframe document', async () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const frameDocument = frame.contentDocument;
    if (!frameDocument) throw new Error('jsdom did not create the iframe document');
    const video = frameDocument.createElement('video');
    Object.defineProperties(video, {
      readyState: { configurable: true, value: 1 },
      videoWidth: { configurable: true, value: 640 },
      videoHeight: { configurable: true, value: 360 },
      paused: { configurable: true, value: false },
      disablePictureInPicture: { configurable: true, value: false },
    });
    frameDocument.body.appendChild(video);
    Object.defineProperty(frameDocument, 'pictureInPictureElement', {
      configurable: true,
      writable: true,
      value: null,
    });
    Object.defineProperty(video, 'requestPictureInPicture', {
      configurable: true,
      value: vi.fn(() => {
        Object.defineProperty(frameDocument, 'pictureInPictureElement', {
          configurable: true,
          writable: true,
          value: video,
        });
        return Promise.resolve();
      }),
    });

    await expect(runPip()).resolves.toEqual({ ok: true, active: true });
  });

  it('uses the context-menu source instead of choosing another playing video', async () => {
    const first = makeVideo();
    const second = makeVideo();
    first.src = 'https://cdn.example.com/first.mp4';
    second.src = 'https://cdn.example.com/second.mp4';
    const firstRequest = vi.fn();
    const secondRequest = vi.fn(() => {
      setPictureInPictureElement(second);
      return Promise.resolve();
    });
    Object.defineProperty(first, 'requestPictureInPicture', { configurable: true, value: firstRequest });
    Object.defineProperty(second, 'requestPictureInPicture', { configurable: true, value: secondRequest });

    await expect(runPip({ source: second.src, x: null, y: null })).resolves.toEqual({ ok: true, active: true });
    expect(secondRequest).toHaveBeenCalledOnce();
    expect(firstRequest).not.toHaveBeenCalled();
  });

  it('reports when the page has no usable video', async () => {
    const result = await runPip();
    expect(result).toMatchObject({ ok: false, active: false });
    expect(result.error).toContain('не найдено');
  });
});
