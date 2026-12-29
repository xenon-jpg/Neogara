import { beforeAll, describe, expect, it } from 'vitest';
import { EyeController } from './crimsonEyeController';
import { CrimsonEyeRenderer, GRID_H, GRID_W } from './crimsonEyeRenderer';

describe('full Crimson eye port', () => {
  let renderer: CrimsonEyeRenderer;

  beforeAll(() => {
    renderer = new CrimsonEyeRenderer(20, 1200 / 742);
  });

  it('renders the complete 240x106 frame buffers', () => {
    const frame = renderer.renderFrame(0, 0, 0, 1, 0.86, 0, 0);
    expect(frame.charIndices).toHaveLength(GRID_W * GRID_H);
    expect(frame.fg).toHaveLength(GRID_W * GRID_H * 3);
    expect(frame.bg).toHaveLength(GRID_W * GRID_H);
    expect(frame.charIndices.some((value) => value > 0)).toBe(true);
    expect(frame.fg.some((value) => value > 0)).toBe(true);
  });

  it('changes the image with gaze and OVERDRIVE', () => {
    const initial = renderer.renderFrame(1, 0, 0, 1, 0.86, 0, 0);
    const initialFg = initial.fg.slice();
    const initialChars = initial.charIndices.slice();
    const gazed = renderer.renderFrame(1.1, 0.5, -0.2, 0.8, 0.86, 0.2, 0);
    expect(gazed.fg.some((value, index) => value !== initialFg[index])).toBe(true);
    const glitched = renderer.renderFrame(1.2, 0.5, -0.2, 0.8, 0.86, 0.2, 0.65);
    expect(glitched.charIndices.some((value, index) => value !== initialChars[index])).toBe(true);
  });

  it('runs the spring gaze controller and manual blink', () => {
    const controller = new EyeController(() => 0, () => 0.5);
    const state = controller.update(1 / 60, 0, [600, 371], [1200, 742], 1200 / 742, 0);
    expect(Number.isFinite(state.yaw)).toBe(true);
    expect(Number.isFinite(state.pitch)).toBe(true);
    expect(state.lidOpen).toBeGreaterThan(0);
    controller.triggerBlink();
    const blinking = controller.update(1 / 60, 0.016, [600, 371], [1200, 742], 1200 / 742, 0.016);
    expect(blinking.lidOpen).toBeLessThan(state.lidOpen);
  });

  it('tracks the pointer relative to the repositioned eye', () => {
    const aspect = 1200 / 742;
    const layout = { eyeScale: 0.58, eyeCenterX: aspect * 0.45, eyeCenterY: -0.52 };
    const center: [number, number] = [
      ((layout.eyeCenterX / aspect + 1) / 2) * 1200,
      ((layout.eyeCenterY + 1) / 2) * 742,
    ];
    const horizontal = new EyeController(() => 0, () => 0.5);
    const neutral = horizontal.update(1 / 60, 0, center, [1200, 742], aspect, 0, false, layout);
    const right = horizontal.update(1 / 60, 0.016, [center[0] + 60, center[1]], [1200, 742], aspect, 0.016, false, layout);
    expect(neutral.yaw).toBeCloseTo(0, 5);
    expect(right.yaw).toBeGreaterThan(neutral.yaw);

    const vertical = new EyeController(() => 0, () => 0.5);
    const level = vertical.update(1 / 60, 0, center, [1200, 742], aspect, 0, false, layout);
    const above = vertical.update(1 / 60, 0.016, [center[0], center[1] - 60], [1200, 742], aspect, 0.016, false, layout);
    expect(level.pitch).toBeCloseTo(0, 5);
    expect(above.pitch).toBeLessThan(level.pitch);
  });
});
