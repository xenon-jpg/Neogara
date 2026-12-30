import { describe, expect, it } from 'vitest';
import {
  THEME_PRESETS,
  contrastRatio,
  ensureContrast,
  matchingPreset,
  normalizeHexColor,
  relativeLuminance,
  themeCssVariables,
} from './theme';
import { createDefaultSettings } from './settings';

describe('hex color normalization', () => {
  it('accepts #rgb and #rrggbb and rejects anything else', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc');
    expect(normalizeHexColor('#A1B2C3')).toBe('#a1b2c3');
    expect(normalizeHexColor(' #0a0a0d ')).toBe('#0a0a0d');
    expect(normalizeHexColor('red')).toBeNull();
    expect(normalizeHexColor('#12345')).toBeNull();
    expect(normalizeHexColor('#gggggg')).toBeNull();
    expect(normalizeHexColor(42)).toBeNull();
    expect(normalizeHexColor(undefined)).toBeNull();
  });
});

describe('contrast helpers', () => {
  it('computes WCAG luminance and ratios', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#0a0a0d', '#0a0a0d')).toBeCloseTo(1, 5);
  });

  it('lightens a dim accent on a dark surface to at least 4.5:1', () => {
    const fixed = ensureContrast('#5c1016', '#0a0a0d', 4.5);
    expect(contrastRatio(fixed, '#0a0a0d')).toBeGreaterThanOrEqual(4.5);
  });

  it('darkens a pale accent on a light surface to at least 4.5:1', () => {
    const fixed = ensureContrast('#ffd9dd', '#f6f4f5', 4.5);
    expect(contrastRatio(fixed, '#f6f4f5')).toBeGreaterThanOrEqual(4.5);
    expect(relativeLuminance(fixed)).toBeLessThan(relativeLuminance('#ffd9dd'));
  });

  it('leaves already-readable colors untouched', () => {
    expect(ensureContrast('#ff3b47', '#0a0a0d', 4.5)).toBe('#ff3b47');
  });
});

describe('themeCssVariables', () => {
  it('returns no overrides for built-in palettes', () => {
    expect(themeCssVariables({ accentColor: '', surfaceColor: '' }, 'dark')).toEqual({});
    expect(themeCssVariables({ accentColor: '', surfaceColor: '' }, 'light')).toEqual({});
  });

  it('guards a too-dark custom accent in dark mode', () => {
    const vars = themeCssVariables({ accentColor: '#3d0a10', surfaceColor: '' }, 'dark');
    expect(contrastRatio(vars['--accent'], '#0a0a0d')).toBeGreaterThanOrEqual(4.5);
    expect(vars['--accent-soft']).toMatch(/^rgba\(/);
  });

  it('darkens an out-of-range light surface in dark mode', () => {
    const vars = themeCssVariables({ accentColor: '', surfaceColor: '#e8e8e8' }, 'dark');
    expect(relativeLuminance(vars['--bg'])).toBeLessThan(0.35);
    expect(vars['--panel-raised']).toBeDefined();
    expect(vars['--border']).toBeDefined();
  });

  it('lightens an out-of-range dark surface in light mode', () => {
    const vars = themeCssVariables({ accentColor: '', surfaceColor: '#141014' }, 'light');
    expect(relativeLuminance(vars['--bg'])).toBeGreaterThan(0.5);
  });

  it('ignores malformed stored colors instead of emitting broken CSS', () => {
    expect(themeCssVariables({ accentColor: 'red', surfaceColor: 'url(x)' }, 'dark')).toEqual({});
  });

  it('keeps secondary text readable on a boundary custom surface', () => {
    // #5c5c68 is inside the dark range, so safeSurface passes it
    // through — but the default muted palette fails against the
    // lighter field surfaces derived from it.
    const vars = themeCssVariables({ accentColor: '', surfaceColor: '#5c5c68' }, 'dark');
    expect(vars['--muted']).toBeDefined();
    for (const surface of [vars['--bg'], vars['--panel-raised'], vars['--field-hover']]) {
      expect(contrastRatio(vars['--muted'], surface)).toBeGreaterThanOrEqual(4.5);
    }
    // The chosen surface itself is left untouched.
    expect(vars['--bg']).toBe('#5c5c68');
  });

  it('keeps secondary text readable on a boundary light surface', () => {
    const vars = themeCssVariables({ accentColor: '', surfaceColor: '#d5ccd0' }, 'light');
    expect(vars['--muted']).toBeDefined();
    for (const surface of [vars['--bg'], vars['--panel'], vars['--field-hover']]) {
      expect(contrastRatio(vars['--muted'], surface)).toBeGreaterThanOrEqual(4.5);
    }
    expect(vars['--bg']).toBe('#d5ccd0');
  });

  it('guards a custom accent against the worst panel surface, not just the base', () => {
    const vars = themeCssVariables({ accentColor: '#8a93a3', surfaceColor: '#5c5c68' }, 'dark');
    expect(contrastRatio(vars['--accent'], vars['--bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars['--accent'], vars['--field-hover'])).toBeGreaterThanOrEqual(4.5);
  });
});

describe('theme presets', () => {
  it('ships crimson as the dark default and matches stored triples', () => {
    expect(THEME_PRESETS[0].id).toBe('crimson');
    expect(matchingPreset(createDefaultSettings())?.id).toBe('crimson');

    const graphite = { ...createDefaultSettings(), accentColor: '#8ea2c9', surfaceColor: '#111318' };
    expect(matchingPreset(graphite)?.id).toBe('graphite');

    const custom = { ...createDefaultSettings(), accentColor: '#12b76a' };
    expect(matchingPreset(custom)).toBeNull();
  });
});
