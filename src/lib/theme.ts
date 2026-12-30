import type { Settings, Theme } from '../types';

/** Resolved color scheme after applying the 'system' setting. */
export type ResolvedTheme = 'dark' | 'light';

export interface ThemePreset {
  id: 'crimson' | 'graphite' | 'light' | 'system';
  label: string;
  theme: Theme;
  accentColor: string;
  surfaceColor: string;
}

/**
 * Named starting points for the appearance settings. Empty colors mean
 * "use the built-in palette for the mode" (see styles.css). Picking a
 * preset writes the same fields a manual color tweak would, so presets
 * and custom colors share one code path.
 */
export const THEME_PRESETS: ThemePreset[] = [
  { id: 'crimson', label: 'Кримсон', theme: 'dark', accentColor: '', surfaceColor: '' },
  { id: 'graphite', label: 'Графит', theme: 'dark', accentColor: '#8ea2c9', surfaceColor: '#111318' },
  { id: 'light', label: 'Светлая', theme: 'light', accentColor: '', surfaceColor: '' },
  { id: 'system', label: 'Системная', theme: 'system', accentColor: '', surfaceColor: '' },
];

/** Built-in surface bases per mode; mirrors styles.css defaults. */
export const MODE_SURFACE_DEFAULTS: Record<ResolvedTheme, string> = {
  dark: '#0a0a0d',
  light: '#f6f4f5',
};

/** Built-in accent defaults per mode; used to seed the color inputs. */
export const MODE_ACCENT_DEFAULTS: Record<ResolvedTheme, string> = {
  dark: '#ff3b47',
  light: '#c1121f',
};

/** Built-in text palette per mode; mirrors styles.css. */
const MODE_TEXT_DEFAULTS: Record<ResolvedTheme, { text: string; textSoft: string; muted: string }> = {
  dark: { text: '#f6f1f1', textSoft: '#cfc8c8', muted: '#9a9294' },
  light: { text: '#211a1c', textSoft: '#554c4e', muted: '#6f6669' },
};

/** Built-in surface stack per mode (bg -> field-hover); mirrors styles.css. */
const MODE_SURFACE_STACK: Record<ResolvedTheme, string[]> = {
  dark: ['#0a0a0d', '#121218', '#17171f', '#15151a', '#1c1c24'],
  light: ['#f6f4f5', '#ffffff', '#f3f0f1', '#ffffff', '#efecee'],
};

type Rgb = { r: number; g: number; b: number };

/** Normalizes '#rgb'/'#rrggbb' input to lowercase '#rrggbb'; null when invalid. */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  let hex = match[1].toLowerCase();
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return `#${hex}`;
}

function hexToRgb(hex: string): Rgb {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const channel = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

/** Linear interpolation between two hex colors; t=0 → a, t=1 → b. */
export function mixHex(a: string, b: string, t: number): string {
  const from = hexToRgb(a);
  const to = hexToRgb(b);
  return rgbToHex({
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
  });
}

function linearize(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance (0..1). */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

/** WCAG contrast ratio (1..21). */
export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHsl({ r, g, b }: Rgb): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const delta = max - min;
  const s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / delta + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / delta + 2) * 60;
  else h = ((rn - gn) / delta + 4) * 60;
  return { h, s, l };
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rn = 0;
  let gn = 0;
  let bn = 0;
  if (h < 60) [rn, gn, bn] = [c, x, 0];
  else if (h < 120) [rn, gn, bn] = [x, c, 0];
  else if (h < 180) [rn, gn, bn] = [0, c, x];
  else if (h < 240) [rn, gn, bn] = [0, x, c];
  else if (h < 300) [rn, gn, bn] = [x, 0, c];
  else [rn, gn, bn] = [c, 0, x];
  return rgbToHex({ r: (rn + m) * 255, g: (gn + m) * 255, b: (bn + m) * 255 });
}

/**
 * Adjusts a color's lightness until it reaches the requested contrast
 * against the background: lightened on dark backgrounds, darkened on
 * light ones. Always terminates (falls back to pure white/black).
 */
export function ensureContrast(color: string, background: string, minRatio: number): string {
  const normalized = normalizeHexColor(color);
  const bg = normalizeHexColor(background);
  if (!normalized || !bg) return normalized ?? '#ffffff';
  if (contrastRatio(normalized, bg) >= minRatio) return normalized;
  const lighten = relativeLuminance(bg) < 0.18;
  const { h, s } = rgbToHsl(hexToRgb(normalized));
  let { l } = rgbToHsl(hexToRgb(normalized));
  for (let i = 0; i < 60; i++) {
    l = lighten ? Math.min(1, l + 0.02) : Math.max(0, l - 0.02);
    const candidate = hslToHex(h, s, l);
    if (contrastRatio(candidate, bg) >= minRatio || l === 0 || l === 1) return candidate;
  }
  return lighten ? '#ffffff' : '#000000';
}

/**
 * Keeps a custom surface readable with the mode's text palette: dark
 * surfaces stay deep, light surfaces stay pale. Out-of-range picks are
 * pulled toward black/white instead of producing unreadable UI.
 */
function safeSurface(hex: string, mode: ResolvedTheme): string {
  const luminance = relativeLuminance(hex);
  if (mode === 'dark' && luminance > 0.3) return mixHex(hex, '#000000', Math.min(0.85, (luminance - 0.3) * 1.6));
  if (mode === 'light' && luminance < 0.55) return mixHex(hex, '#ffffff', Math.min(0.85, (0.55 - luminance) * 1.4));
  return hex;
}

function rgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Surfaces that text and accents can be painted on, derived from the
// emitted variables so custom stacks are guarded exactly as rendered.
function textSurfaces(vars: Record<string, string>): string[] {
  return [vars['--bg'], vars['--panel'], vars['--panel-raised'], vars['--field'], vars['--field-hover']];
}

// Contrast adjustment is monotonic (lighten on dark surfaces, darken
// on light ones), so guarding sequentially against every surface
// yields a color that passes on all of them — including the worst
// case, which is lighter than the base in dark mode and darker in
// light mode. Guarding only the base lets boundary surfaces produce
// unreadable text.
function guardOnSurfaces(color: string, surfaces: string[]): string {
  return surfaces.reduce((current, surface) => ensureContrast(current, surface, 4.5), color);
}

/**
 * Derives the CSS custom properties for the user's custom colors.
 * Returns an empty record when both colors are built-in defaults, so
 * the stylesheet palettes apply untouched. Accent and secondary text
 * colors are contrast-guarded against every surface they can sit on
 * — the worst-case field/panel surface, not just the base (WCAG ≥ 4.5).
 * Only derived variables are adjusted; the stored source colors and
 * the chosen surface itself are left as the user picked them.
 */
export function themeCssVariables(
  settings: Pick<Settings, 'accentColor' | 'surfaceColor'>,
  mode: ResolvedTheme,
): Record<string, string> {
  const vars: Record<string, string> = {};
  const surfaceInput = normalizeHexColor(settings.surfaceColor);
  const accentInput = normalizeHexColor(settings.accentColor);
  const base = surfaceInput ? safeSurface(surfaceInput, mode) : MODE_SURFACE_DEFAULTS[mode];

  if (surfaceInput) {
    if (mode === 'dark') {
      vars['--bg'] = base;
      vars['--chrome-deep'] = mixHex(base, '#ffffff', 0.02);
      vars['--content'] = mixHex(base, '#ffffff', 0.015);
      vars['--chrome'] = mixHex(base, '#ffffff', 0.04);
      vars['--panel'] = mixHex(base, '#ffffff', 0.055);
      vars['--panel-raised'] = mixHex(base, '#ffffff', 0.085);
      vars['--field'] = mixHex(base, '#ffffff', 0.095);
      vars['--field-hover'] = mixHex(base, '#ffffff', 0.13);
      vars['--border'] = mixHex(base, '#ffffff', 0.15);
      vars['--border-soft'] = 'rgba(255, 255, 255, 0.08)';
    } else {
      vars['--bg'] = base;
      vars['--content'] = base;
      vars['--chrome-deep'] = mixHex(base, '#000000', 0.045);
      vars['--chrome'] = mixHex(base, '#000000', 0.02);
      vars['--panel'] = mixHex(base, '#ffffff', 0.55);
      vars['--panel-raised'] = mixHex(base, '#ffffff', 0.3);
      vars['--field'] = '#ffffff';
      vars['--field-hover'] = mixHex(base, '#000000', 0.05);
      vars['--border'] = mixHex(base, '#000000', 0.11);
      vars['--border-soft'] = 'rgba(24, 18, 20, 0.08)';
    }

    // Secondary text must stay readable on the chosen surface stack:
    // a boundary-luminance surface can otherwise make the default
    // muted palette fail even though the surface itself is in range.
    // The user's source surface color is never rewritten — only the
    // derived text variables are adjusted, and only when needed.
    const surfaces = textSurfaces(vars);
    const textDefaults = MODE_TEXT_DEFAULTS[mode];
    const guardedText = guardOnSurfaces(textDefaults.text, surfaces);
    if (guardedText !== textDefaults.text) vars['--text'] = guardedText;
    const guardedSoft = guardOnSurfaces(textDefaults.textSoft, surfaces);
    if (guardedSoft !== textDefaults.textSoft) vars['--text-soft'] = guardedSoft;
    const guardedMuted = guardOnSurfaces(textDefaults.muted, surfaces);
    if (guardedMuted !== textDefaults.muted) vars['--muted'] = guardedMuted;
  }

  if (accentInput) {
    const surfaces = surfaceInput ? textSurfaces(vars) : MODE_SURFACE_STACK[mode];
    const accent = guardOnSurfaces(accentInput, surfaces);
    const strongBase = mixHex(accent, '#000000', 0.16);
    vars['--accent'] = accent;
    vars['--accent-strong'] = ensureContrast(strongBase, '#ffffff', 4.5);
    vars['--accent-soft'] = rgba(accent, mode === 'dark' ? 0.16 : 0.12);
  }

  return vars;
}

/** True when the settings exactly match a named preset. */
export function matchingPreset(settings: Settings): ThemePreset | null {
  return THEME_PRESETS.find((preset) =>
    preset.theme === settings.theme
    && preset.accentColor === (settings.accentColor || '')
    && preset.surfaceColor === (settings.surfaceColor || ''),
  ) ?? null;
}
