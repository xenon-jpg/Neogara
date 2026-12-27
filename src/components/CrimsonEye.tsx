import { memo, useEffect, useRef } from 'react';
import { EyeController } from '../lib/crimsonEyeController';
import { CrimsonEyeBlitter } from '../lib/crimsonEyeBlitter';
import {
  CANVAS_SCALE,
  CELL_H,
  CELL_W,
  CrimsonEyeRenderer,
  GRID_H,
  GRID_W,
  TARGET_FPS,
} from '../lib/crimsonEyeRenderer';

const PIXEL_W = GRID_W * CELL_W * CANVAS_SCALE;
const PIXEL_H = GRID_H * CELL_H * CANVAS_SCALE;
const SCENE_SCALE = 1;

let sharedBlitter: CrimsonEyeBlitter | null = null;
let sharedRenderer: CrimsonEyeRenderer | null = null;

function getSharedResources(): { blitter: CrimsonEyeBlitter; renderer: CrimsonEyeRenderer } {
  if (!sharedBlitter) sharedBlitter = new CrimsonEyeBlitter();
  if (!sharedRenderer) {
    sharedRenderer = new CrimsonEyeRenderer(sharedBlitter.numChars, sharedBlitter.pixelWidth / sharedBlitter.pixelHeight);
  }
  return { blitter: sharedBlitter, renderer: sharedRenderer };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function CrimsonEye() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    canvas.width = PIXEL_W;
    canvas.height = PIXEL_H;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    let blitter: CrimsonEyeBlitter;
    let renderer: CrimsonEyeRenderer;
    try {
      const resources = getSharedResources();
      blitter = resources.blitter;
      renderer = resources.renderer;
    } catch {
      return;
    }

    const buffer = document.createElement('canvas');
    buffer.width = blitter.pixelWidth;
    buffer.height = blitter.pixelHeight;
    const bufferCtx = buffer.getContext('2d', { alpha: false });
    if (!bufferCtx) return;
    const image = bufferCtx.createImageData(blitter.pixelWidth, blitter.pixelHeight);
    const pixels = new Uint32Array(image.data.buffer);
    const controller = new EyeController();
    const aspect = blitter.pixelWidth / blitter.pixelHeight;
    const sceneLayout = {
      eyeScale: 0.58,
      eyeCenterX: aspect * 0.45,
      eyeCenterY: -0.52,
      sideEffects: true,
    };
    const reducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const bounds = canvas.getBoundingClientRect();
    let pointerClient: [number, number] = [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2];
    let pointer: [number, number] = [bounds.width / 2, bounds.height / 2];
    let windowSize: [number, number] = [bounds.width || PIXEL_W, bounds.height || PIXEL_H];

    const fitCanvas = () => {
      const styles = window.getComputedStyle(container);
      const horizontalPadding = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
      const verticalPadding = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
      const availableWidth = Math.max(1, container.clientWidth - horizontalPadding);
      const availableHeight = Math.max(1, container.clientHeight - verticalPadding);
      const scale = Math.min(availableWidth / blitter.pixelWidth, availableHeight / blitter.pixelHeight) * SCENE_SCALE;
      const cssWidth = Math.max(1, blitter.pixelWidth * scale);
      const cssHeight = Math.max(1, blitter.pixelHeight * scale);
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr));
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr));
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      windowSize = [cssWidth, cssHeight];
    };
    fitCanvas();
    pointer = [
      ((sceneLayout.eyeCenterX / aspect + 1) / 2) * windowSize[0],
      ((sceneLayout.eyeCenterY + 1) / 2) * windowSize[1],
    ];
    const initialBounds = canvas.getBoundingClientRect();
    pointerClient = [initialBounds.left + pointer[0], initialBounds.top + pointer[1]];
    const canvasObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fitCanvas);
    canvasObserver?.observe(container);
    window.addEventListener('resize', fitCanvas);

    const onPointerMove = (event: PointerEvent) => {
      pointerClient = [event.clientX, event.clientY];
    };
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.minimal-start')) {
        controller.triggerOverdrive(0.65);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && target.closest('input, textarea, select, button, [contenteditable="true"]')) return;
      if (event.key === ' ') controller.triggerBlink();
      if (event.key.toLowerCase() === 'g') controller.triggerOverdrive(0.65);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);

    let animationFrame = 0;
    const start = performance.now();
    let previous = start;
    let previousFrame = start;
    const present = () => {
      bufferCtx.putImageData(image, 0, 0);
      ctx.drawImage(buffer, 0, 0, canvas.width, canvas.height);
    };
    const renderAt = (now: number) => {
      const dt = clamp((now - previous) / 1000, 0.0001, 0.08);
      previous = now;
      const time = (now - start) / 1000;
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        windowSize = [rect.width, rect.height];
        pointer = [pointerClient[0] - rect.left, pointerClient[1] - rect.top];
      }
      const state = controller.update(dt, time, pointer, windowSize, aspect, now / 1000, !reducedMotion, sceneLayout);
      const frame = renderer.renderFrame(
        time,
        state.yaw,
        state.pitch,
        state.pupilScale,
        state.lidOpen,
        state.threat,
        state.glitch,
        sceneLayout,
      );
      blitter.render(frame, pixels);
      present();
    };
    const loop = (now: number) => {
      animationFrame = 0;
      if (document.hidden) return;
      animationFrame = requestAnimationFrame(loop);
      if (now - previousFrame < 1000 / TARGET_FPS) return;
      previousFrame = now;
      renderAt(now);
    };
    const startAnimation = () => {
      if (document.hidden || animationFrame) return;
      // Do not accumulate a large delta while the document was hidden.
      previous = performance.now();
      previousFrame = 0;
      animationFrame = requestAnimationFrame(loop);
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        if (animationFrame) cancelAnimationFrame(animationFrame);
        animationFrame = 0;
        return;
      }
      startAnimation();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    // Warm up JIT and the glyph blitter before the first visible animation frame.
    const warmFrame = renderer.renderFrame(0, 0, 0, 1, 0.86, 0, 0, sceneLayout);
    blitter.render(warmFrame, pixels);
    present();
    renderer.renderFrame(0.016, 0, 0, 1, 0.86, 0, 0, sceneLayout);
    renderAt(start);
    // Hidden documents do not consume animation frames until they become
    // visible again; reduced-motion rendering keeps its original behavior.
    startAnimation();

    return () => {
      cancelAnimationFrame(animationFrame);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      canvasObserver?.disconnect();
      window.removeEventListener('resize', fitCanvas);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <div
      className="crimson-eye"
      ref={containerRef}
      role="img"
      aria-label="Полная анимированная сцена с красным 3D ASCII-глазом, следующим за курсором"
    >
      <canvas
        className="crimson-eye-canvas"
        ref={canvasRef}
        width={PIXEL_W}
        height={PIXEL_H}
        aria-hidden="true"
      />
    </div>
  );
}

export default memo(CrimsonEye);
