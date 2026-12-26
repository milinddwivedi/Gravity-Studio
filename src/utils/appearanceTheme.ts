import type {
  AppearanceContrast,
  ColorSeed,
  CornerStyle,
  ConversationStepsMode,
  StudioSettings,
  ThemeColorConfig,
  ThemeMode
} from '../types';

export interface ThemePreset {
  id: string;
  label: string;
  mode: 'light' | 'dark';
  background: string;
  foreground: string;
  accent: string;
  seed?: ColorSeed;
}

export interface FontOption {
  id: string;
  label: string;
  stack: string;
}

export const DARK_THEME_PRESETS: ThemePreset[] = [
  { id: 'default', label: 'Default', mode: 'dark', background: '#131314', foreground: '#E3E3E3', accent: '#A8C7FA', seed: 'google-blue' },
  { id: 'monokai', label: 'Monokai', mode: 'dark', background: '#272822', foreground: '#F8F8F2', accent: '#F92672' },
  { id: 'nord', label: 'Nord', mode: 'dark', background: '#2E3440', foreground: '#ECEFF4', accent: '#88C0D0' },
  { id: 'dracula', label: 'Dracula', mode: 'dark', background: '#282A36', foreground: '#F8F8F2', accent: '#BD93F9' },
  { id: 'catppuccin-mocha', label: 'Catppuccin Mocha', mode: 'dark', background: '#1E1E2E', foreground: '#CDD6F4', accent: '#89B4FA' },
  { id: 'tokyo-night', label: 'Tokyo Night', mode: 'dark', background: '#1A1B26', foreground: '#C0CAF5', accent: '#7AA2F7' },
  { id: 'solarized-dark', label: 'Solarized Dark', mode: 'dark', background: '#002B36', foreground: '#EEE8D5', accent: '#268BD2' },
  { id: 'emerald-dark', label: 'Emerald', mode: 'dark', background: '#121614', foreground: '#E4EAE6', accent: '#57D6A0', seed: 'emerald' },
  { id: 'amethyst-dark', label: 'Amethyst', mode: 'dark', background: '#15121B', foreground: '#EAE4F2', accent: '#C7B3FF', seed: 'amethyst' }
];

export const LIGHT_THEME_PRESETS: ThemePreset[] = [
  { id: 'default', label: 'Default (Google Blue)', mode: 'light', background: '#FFFFFF', foreground: '#1F1F1F', accent: '#1A73E8', seed: 'google-blue' },
  { id: 'emerald', label: 'Emerald', mode: 'light', background: '#FAFDFB', foreground: '#1B2420', accent: '#0F8A5F', seed: 'emerald' },
  { id: 'amethyst', label: 'Amethyst', mode: 'light', background: '#FCFAFF', foreground: '#221C2B', accent: '#6750A4', seed: 'amethyst' },
  { id: 'terracotta', label: 'Terracotta', mode: 'light', background: '#FFFAF8', foreground: '#2B1F1B', accent: '#C2522E', seed: 'terracotta' },
  { id: 'solarized-light', label: 'Solarized Light', mode: 'light', background: '#FDF6E3', foreground: '#4A5D63', accent: '#268BD2' },
  { id: 'catppuccin-latte', label: 'Catppuccin Latte', mode: 'light', background: '#EFF1F5', foreground: '#4C4F69', accent: '#1E66F5' },
  { id: 'nord-light', label: 'Nord Light', mode: 'light', background: '#ECEFF4', foreground: '#2E3440', accent: '#5E81AC' },
  { id: 'warm-paper', label: 'Warm Paper', mode: 'light', background: '#FAF7F2', foreground: '#292524', accent: '#D97706' }
];

export const APPEARANCE_FONT_OPTIONS: FontOption[] = [
  { id: 'google-sans', label: 'Google Sans', stack: "'Google Sans', 'Product Sans', 'Inter', 'Segoe UI', system-ui, sans-serif" },
  { id: 'inter', label: 'Inter', stack: "'Inter', 'Segoe UI', system-ui, sans-serif" },
  { id: 'segoe-ui', label: 'Segoe UI', stack: "'Segoe UI', system-ui, sans-serif" },
  { id: 'roboto', label: 'Roboto', stack: "'Roboto', 'Segoe UI', system-ui, sans-serif" },
  { id: 'system-ui', label: 'System UI', stack: "system-ui, -apple-system, 'Segoe UI', sans-serif" },
  { id: 'jetbrains-mono', label: 'JetBrains Mono', stack: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace" }
];

export const APPEARANCE_FONT_SIZES = [12, 13, 14, 15, 16, 18] as const;

export const DEFAULT_LIGHT_THEME: ThemeColorConfig = {
  preset: 'default',
  background: '#FFFFFF',
  foreground: '#1F1F1F',
  accent: '#1A73E8'
};

export const DEFAULT_DARK_THEME: ThemeColorConfig = {
  preset: 'default',
  background: '#131314',
  foreground: '#E3E3E3',
  accent: '#A8C7FA'
};

export const DEFAULT_APPEARANCE_PATCH: Partial<StudioSettings> = {
  themeMode: 'light',
  colorSeed: 'google-blue',
  contrast: 'default' as AppearanceContrast,
  fontFamily: 'google-sans',
  fontSizePx: 14,
  fontSizeScale: 'default',
  density: 'comfortable',
  cornerStyle: 'rounded' as CornerStyle,
  composerCurve: 'antigravity',
  conversationSteps: 'default' as ConversationStepsMode,
  reducedMotion: false,
  seasonalTouches: false,
  lightTheme: { ...DEFAULT_LIGHT_THEME },
  darkTheme: { ...DEFAULT_DARK_THEME }
};

export const DERIVED_COLOR_TOKEN_NAMES = [
  '--md-sys-color-primary',
  '--md-sys-color-on-primary',
  '--md-sys-color-primary-container',
  '--md-sys-color-on-primary-container',
  '--md-sys-color-secondary-container',
  '--md-sys-color-on-secondary-container',
  '--md-sys-color-surface',
  '--md-sys-color-surface-dim',
  '--md-sys-color-surface-container-lowest',
  '--md-sys-color-surface-container-low',
  '--md-sys-color-surface-container',
  '--md-sys-color-surface-container-high',
  '--md-sys-color-surface-container-highest',
  '--md-sys-color-on-surface',
  '--md-sys-color-on-surface-variant',
  '--md-sys-color-outline',
  '--md-sys-color-outline-variant',
  '--md-sys-color-focus-ring'
] as const;

export function getPresetsForMode(mode: 'light' | 'dark'): ThemePreset[] {
  return mode === 'dark' ? DARK_THEME_PRESETS : LIGHT_THEME_PRESETS;
}

export function normalizeHex(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const [r, g, b] = cleaned.split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned}`.toUpperCase();
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHex(hex) || '#000000';
  const num = parseInt(norm.slice(1), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

export function mixHex(hexA: string, hexB: string, weightB: number): string {
  const w = Math.max(0, Math.min(1, weightB));
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * w, g1 + (g2 - g1) * w, b1 + (b2 - b1) * w);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getBestOnColor(bgHex: string): '#FFFFFF' | '#111111' {
  const whiteContrast = contrastRatio(bgHex, '#FFFFFF');
  const darkContrast = contrastRatio(bgHex, '#111111');
  return whiteContrast >= darkContrast ? '#FFFFFF' : '#111111';
}

export function derivePaletteTokens(
  config: ThemeColorConfig,
  resolvedMode: 'light' | 'dark',
  contrast: AppearanceContrast = 'default'
): Record<(typeof DERIVED_COLOR_TOKEN_NAMES)[number], string> {
  const fallback = resolvedMode === 'dark' ? DEFAULT_DARK_THEME : DEFAULT_LIGHT_THEME;
  const bg = normalizeHex(config.background) || fallback.background;
  const fg = normalizeHex(config.foreground) || fallback.foreground;
  const accent = normalizeHex(config.accent) || fallback.accent;
  const strong = contrast === 'strong';

  if (resolvedMode === 'dark') {
    const surfaceLowest = mixHex(bg, '#000000', 0.22);
    const surfaceDim = mixHex(bg, '#000000', 0.30);
    const surfaceLow = mixHex(bg, fg, 0.035);
    const surfaceContainer = mixHex(bg, fg, 0.065);
    const surfaceHigh = mixHex(bg, fg, 0.11);
    const surfaceHighest = mixHex(bg, fg, 0.16);
    const onSurfaceVariant = strong ? mixHex(fg, bg, 0.10) : mixHex(fg, bg, 0.30);
    const outline = strong ? mixHex(fg, bg, 0.32) : mixHex(fg, bg, 0.56);
    const outlineVariant = strong ? mixHex(fg, bg, 0.56) : mixHex(fg, bg, 0.80);
    const primaryContainer = mixHex(bg, accent, 0.28);
    const onPrimaryContainer = mixHex(accent, '#FFFFFF', 0.55);
    const secondaryContainer = mixHex(bg, accent, 0.20);
    const onSecondaryContainer = mixHex(accent, '#FFFFFF', 0.65);

    return {
      '--md-sys-color-primary': accent,
      '--md-sys-color-on-primary': getBestOnColor(accent),
      '--md-sys-color-primary-container': primaryContainer,
      '--md-sys-color-on-primary-container': contrastRatio(primaryContainer, onPrimaryContainer) >= 4.5 ? onPrimaryContainer : getBestOnColor(primaryContainer),
      '--md-sys-color-secondary-container': secondaryContainer,
      '--md-sys-color-on-secondary-container': contrastRatio(secondaryContainer, onSecondaryContainer) >= 4.5 ? onSecondaryContainer : getBestOnColor(secondaryContainer),
      '--md-sys-color-surface': bg,
      '--md-sys-color-surface-dim': surfaceDim,
      '--md-sys-color-surface-container-lowest': surfaceLowest,
      '--md-sys-color-surface-container-low': surfaceLow,
      '--md-sys-color-surface-container': surfaceContainer,
      '--md-sys-color-surface-container-high': surfaceHigh,
      '--md-sys-color-surface-container-highest': surfaceHighest,
      '--md-sys-color-on-surface': fg,
      '--md-sys-color-on-surface-variant': onSurfaceVariant,
      '--md-sys-color-outline': outline,
      '--md-sys-color-outline-variant': outlineVariant,
      '--md-sys-color-focus-ring': accent
    };
  }

  const surfaceLowest = mixHex(bg, '#FFFFFF', 0.60);
  const surfaceDim = mixHex(bg, fg, 0.06);
  const surfaceLow = mixHex(bg, fg, 0.03);
  const surfaceContainer = mixHex(bg, fg, 0.055);
  const surfaceHigh = mixHex(bg, fg, 0.09);
  const surfaceHighest = mixHex(bg, fg, 0.13);
  const onSurfaceVariant = strong ? mixHex(fg, bg, 0.14) : mixHex(fg, bg, 0.34);
  const outline = strong ? mixHex(fg, bg, 0.30) : mixHex(fg, bg, 0.52);
  const outlineVariant = strong ? mixHex(fg, bg, 0.58) : mixHex(fg, bg, 0.82);
  const primaryContainer = mixHex(bg, accent, 0.16);
  const onPrimaryContainer = mixHex(accent, '#000000', 0.45);
  const secondaryContainer = mixHex(bg, accent, 0.13);
  const onSecondaryContainer = mixHex(accent, '#000000', 0.40);

  return {
    '--md-sys-color-primary': accent,
    '--md-sys-color-on-primary': getBestOnColor(accent),
    '--md-sys-color-primary-container': primaryContainer,
    '--md-sys-color-on-primary-container': contrastRatio(primaryContainer, onPrimaryContainer) >= 4.5 ? onPrimaryContainer : getBestOnColor(primaryContainer),
    '--md-sys-color-secondary-container': secondaryContainer,
    '--md-sys-color-on-secondary-container': contrastRatio(secondaryContainer, onSecondaryContainer) >= 4.5 ? onSecondaryContainer : getBestOnColor(secondaryContainer),
    '--md-sys-color-surface': bg,
    '--md-sys-color-surface-dim': surfaceDim,
    '--md-sys-color-surface-container-lowest': surfaceLowest,
    '--md-sys-color-surface-container-low': surfaceLow,
    '--md-sys-color-surface-container': surfaceContainer,
    '--md-sys-color-surface-container-high': surfaceHigh,
    '--md-sys-color-surface-container-highest': surfaceHighest,
    '--md-sys-color-on-surface': fg,
    '--md-sys-color-on-surface-variant': onSurfaceVariant,
    '--md-sys-color-outline': outline,
    '--md-sys-color-outline-variant': outlineVariant,
    '--md-sys-color-focus-ring': accent
  };
}

export function resolveThemeMode(
  themeMode: ThemeMode | undefined,
  systemPrefersDark: boolean
): 'light' | 'dark' {
  if (themeMode === 'system') return systemPrefersDark ? 'dark' : 'light';
  return themeMode === 'dark' ? 'dark' : 'light';
}

export function findMatchingPreset(
  mode: 'light' | 'dark',
  config: ThemeColorConfig
): ThemePreset | undefined {
  const bg = normalizeHex(config.background);
  const fg = normalizeHex(config.foreground);
  const ac = normalizeHex(config.accent);
  if (!bg || !fg || !ac) return undefined;
  return getPresetsForMode(mode).find(
    (p) =>
      p.background.toUpperCase() === bg &&
      p.foreground.toUpperCase() === fg &&
      p.accent.toUpperCase() === ac
  );
}

export function applyAppearanceToDocument(
  settings: StudioSettings | undefined,
  systemPrefersDark: boolean
): 'light' | 'dark' {
  const root = document.documentElement;
  const resolved = resolveThemeMode(settings?.themeMode, systemPrefersDark);
  const seed = settings?.colorSeed || 'google-blue';
  const density = settings?.density || 'comfortable';
  const contrast: AppearanceContrast = settings?.contrast === 'strong' ? 'strong' : 'default';
  const cornerStyle: CornerStyle =
    settings?.cornerStyle ||
    (settings?.composerCurve === 'crisp'
      ? 'sharp'
      : settings?.composerCurve === 'expressive'
        ? 'pill'
        : 'rounded');
  const fontScale = settings?.fontSizeScale || 'default';
  const curve =
    settings?.composerCurve ||
    (cornerStyle === 'sharp' ? 'crisp' : cornerStyle === 'pill' ? 'expressive' : 'antigravity');
  const reducedMotion = Boolean(settings?.reducedMotion);
  const fontSizePx =
    typeof settings?.fontSizePx === 'number' && Number.isFinite(settings.fontSizePx)
      ? Math.max(11, Math.min(20, Math.round(settings.fontSizePx)))
      : fontScale === 'small'
        ? 13
        : fontScale === 'large'
          ? 16
          : 14;

  // Always resolve data-theme to 'light' | 'dark' so CSS rules & audits stay consistent
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-seed', seed);
  root.setAttribute('data-density', density);
  root.setAttribute('data-contrast', contrast);
  root.setAttribute('data-corner-style', cornerStyle);
  root.setAttribute('data-reduced-motion', reducedMotion ? 'true' : 'false');
  root.setAttribute('data-font-scale', fontScale);
  root.setAttribute('data-curve', curve);

  // Typography
  const fontOpt =
    APPEARANCE_FONT_OPTIONS.find((f) => f.id === settings?.fontFamily) ||
    APPEARANCE_FONT_OPTIONS[0];
  root.style.setProperty('--md-font-sans', fontOpt.stack);
  root.style.setProperty('--md-font-display', fontOpt.stack);
  root.style.setProperty('--ag-base-font-size', `${fontSizePx}px`);
  root.style.setProperty('--ag-font-scale', String(fontSizePx / 14));

  // Theme colors: apply derived tokens for non-default presets or custom hex colors;
  // otherwise clear inline overrides so [data-theme][data-seed] rules in material3.css apply.
  const activeConfig =
    resolved === 'dark'
      ? settings?.darkTheme || DEFAULT_DARK_THEME
      : settings?.lightTheme || DEFAULT_LIGHT_THEME;
  const isCustomOrNonDefault =
    Boolean(activeConfig?.preset && activeConfig.preset !== 'default') ||
    (resolved === 'dark'
      ? normalizeHex(activeConfig.background) !== DEFAULT_DARK_THEME.background ||
        normalizeHex(activeConfig.foreground) !== DEFAULT_DARK_THEME.foreground ||
        normalizeHex(activeConfig.accent) !== DEFAULT_DARK_THEME.accent
      : normalizeHex(activeConfig.background) !== DEFAULT_LIGHT_THEME.background ||
        normalizeHex(activeConfig.foreground) !== DEFAULT_LIGHT_THEME.foreground ||
        normalizeHex(activeConfig.accent) !== DEFAULT_LIGHT_THEME.accent);

  if (isCustomOrNonDefault) {
    const tokens = derivePaletteTokens(activeConfig, resolved, contrast);
    for (const name of DERIVED_COLOR_TOKEN_NAMES) {
      root.style.setProperty(name, tokens[name]);
    }
  } else {
    for (const name of DERIVED_COLOR_TOKEN_NAMES) {
      root.style.removeProperty(name);
    }
  }

  return resolved;
}

function cssColorToHex(raw: string, fallback: string): string {
  const s = (raw || '').trim();
  const hex = normalizeHex(s);
  if (hex) return hex;
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (m) {
    const to2 = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${to2(m[1])}${to2(m[2])}${to2(m[3])}`.toUpperCase();
  }
  return fallback;
}

export function syncWindowTitleBarOverlay(resolved: 'light' | 'dark'): void {
  if (typeof window === 'undefined') return;
  const api = (window as any).gravityAPI;
  if (!api?.isElectron || api.platform === 'darwin' || typeof api.setTitleBarOverlay !== 'function') {
    return;
  }
  try {
    document.documentElement.setAttribute('data-window-controls', 'overlay');
    const cs = window.getComputedStyle(document.documentElement);
    const fallbackBg = resolved === 'dark' ? '#191C23' : '#FFFFFF';
    const fallbackFg = resolved === 'dark' ? '#E3E3E3' : '#181A1F';
    const color = cssColorToHex(cs.getPropertyValue('--md-sys-color-surface-container-lowest'), fallbackBg);
    const symbolColor = cssColorToHex(cs.getPropertyValue('--md-sys-color-on-surface'), fallbackFg);
    const heightRaw = parseFloat(cs.getPropertyValue('--ag-topbar-height'));
    const height = Number.isFinite(heightRaw) && heightRaw >= 28 ? Math.round(heightRaw) : 42;
    void api.setTitleBarOverlay({ color, symbolColor, height });
  } catch {
    // Non-fatal in non-overlay environments
  }
}
