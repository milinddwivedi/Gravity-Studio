import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Monitor,
  Moon,
  RotateCcw,
  Sparkles,
  Sun
} from 'lucide-react';
import type {
  AppearanceContrast,
  ConversationStepsMode,
  CornerStyle,
  StudioSettings,
  ThemeColorConfig,
  ThemeMode
} from '../types';
import {
  APPEARANCE_FONT_OPTIONS,
  APPEARANCE_FONT_SIZES,
  DEFAULT_APPEARANCE_PATCH,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  derivePaletteTokens,
  findMatchingPreset,
  getPresetsForMode,
  normalizeHex
} from '../utils/appearanceTheme';

interface AppearanceSettingsTabProps {
  settings: StudioSettings;
  resolvedTheme: 'light' | 'dark';
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  searchQuery?: string;
  onNotify?: (msg: string) => void;
}

type HexFieldKey = 'background' | 'foreground' | 'accent';

function HexColorRow({
  label,
  fieldKey,
  value,
  onCommit
}: {
  label: string;
  fieldKey: HexFieldKey;
  value: string;
  onCommit: (hex: string) => void;
}) {
  const cleanVal = normalizeHex(value) || value.toUpperCase();
  const [draft, setDraft] = useState(cleanVal.replace(/^#/, ''));
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setDraft(cleanVal.replace(/^#/, ''));
    setInvalid(false);
  }, [cleanVal]);

  const handleTextChange = (raw: string) => {
    const stripped = raw.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toUpperCase();
    setDraft(stripped);
    if (stripped.length === 6) {
      setInvalid(false);
      onCommit(`#${stripped}`);
    } else if (stripped.length === 3) {
      const expanded = normalizeHex(`#${stripped}`);
      setInvalid(!expanded);
    } else {
      setInvalid(stripped.length > 0);
    }
  };

  const handleBlur = () => {
    const norm = normalizeHex(`#${draft}`);
    if (norm) {
      setDraft(norm.replace(/^#/, ''));
      setInvalid(false);
      if (norm !== cleanVal) onCommit(norm);
    } else {
      setDraft(cleanVal.replace(/^#/, ''));
      setInvalid(false);
    }
  };

  return (
    <div className="ag-appear-row">
      <div className="ag-appear-row-label">{label}</div>
      <div className={`ag-hex-pill ${invalid ? 'is-invalid' : ''}`}>
        <label
          className="ag-hex-swatch"
          style={{ background: cleanVal }}
          title={`Pick ${label.toLowerCase()} color`}
        >
          <input
            type="color"
            value={cleanVal.length === 7 ? cleanVal : '#000000'}
            aria-label={`${label} color picker`}
            onChange={(e) => {
              const norm = normalizeHex(e.target.value);
              if (norm) {
                setDraft(norm.replace(/^#/, ''));
                setInvalid(false);
                onCommit(norm);
              }
            }}
          />
        </label>
        <span className="ag-hex-hash">#</span>
        <input
          data-testid={`appearance-hex-${fieldKey}`}
          type="text"
          className="ag-hex-input"
          value={draft}
          maxLength={6}
          spellCheck={false}
          aria-label={`${label} hex value`}
          onChange={(e) => handleTextChange(e.target.value)}
          onBlur={handleBlur}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
        />
      </div>
    </div>
  );
}

export const AppearanceSettingsTab: React.FC<AppearanceSettingsTabProps> = ({
  settings,
  resolvedTheme,
  onUpdateSettings,
  searchQuery = '',
  onNotify
}) => {
  const [editingMode, setEditingMode] = useState<'light' | 'dark'>(resolvedTheme);
  const [codePreviewOpen, setCodePreviewOpen] = useState(false);

  // Keep the palette editor aligned whenever the user switches resolved theme
  useEffect(() => {
    setEditingMode(resolvedTheme);
  }, [resolvedTheme]);

  const q = searchQuery.trim().toLowerCase();
  const matches = (...terms: string[]) => !q || terms.some((t) => t.toLowerCase().includes(q));

  const themeMode: ThemeMode = settings.themeMode || 'light';
  const contrast: AppearanceContrast = settings.contrast === 'strong' ? 'strong' : 'default';
  const fontFamily = settings.fontFamily || 'google-sans';
  const fontSizePx =
    typeof settings.fontSizePx === 'number' && Number.isFinite(settings.fontSizePx)
      ? settings.fontSizePx
      : settings.fontSizeScale === 'small'
        ? 13
        : settings.fontSizeScale === 'large'
          ? 16
          : 14;
  const density = settings.density || 'comfortable';
  const cornerStyle: CornerStyle =
    settings.cornerStyle ||
    (settings.composerCurve === 'crisp'
      ? 'sharp'
      : settings.composerCurve === 'expressive'
        ? 'pill'
        : 'rounded');
  const conversationSteps: ConversationStepsMode = settings.conversationSteps || 'default';
  const reducedMotion = Boolean(settings.reducedMotion);
  const seasonalTouches = Boolean(settings.seasonalTouches);

  const presets = useMemo(() => getPresetsForMode(editingMode), [editingMode]);
  const activeColorConfig: ThemeColorConfig =
    editingMode === 'dark'
      ? settings.darkTheme || DEFAULT_DARK_THEME
      : settings.lightTheme || DEFAULT_LIGHT_THEME;

  const matchedPreset = useMemo(
    () => findMatchingPreset(editingMode, activeColorConfig),
    [editingMode, activeColorConfig]
  );
  const dropdownPresetValue = matchedPreset ? matchedPreset.id : 'custom';

  const previewTokens = useMemo(
    () => derivePaletteTokens(activeColorConfig, editingMode, contrast),
    [activeColorConfig, editingMode, contrast]
  );

  const activeFontStack =
    APPEARANCE_FONT_OPTIONS.find((f) => f.id === fontFamily)?.stack ||
    APPEARANCE_FONT_OPTIONS[0].stack;

  const handleSelectPreset = (presetId: string) => {
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return;
    const nextConfig: ThemeColorConfig = {
      preset: preset.id,
      background: preset.background,
      foreground: preset.foreground,
      accent: preset.accent
    };
    const patch: Partial<StudioSettings> =
      editingMode === 'dark' ? { darkTheme: nextConfig } : { lightTheme: nextConfig };
    if (preset.seed) {
      patch.colorSeed = preset.seed;
    }
    onUpdateSettings(patch);
  };

  const handleHexCommit = (field: HexFieldKey, hex: string) => {
    const nextConfig: ThemeColorConfig = {
      ...activeColorConfig,
      [field]: hex
    };
    const match = findMatchingPreset(editingMode, nextConfig);
    nextConfig.preset = match ? match.id : 'custom';
    const patch: Partial<StudioSettings> =
      editingMode === 'dark' ? { darkTheme: nextConfig } : { lightTheme: nextConfig };
    if (match?.seed) {
      patch.colorSeed = match.seed;
    }
    onUpdateSettings(patch);
  };

  const handleFontSizeChange = (px: number) => {
    onUpdateSettings({
      fontSizePx: px,
      fontSizeScale: px <= 13 ? 'small' : px >= 16 ? 'large' : 'default'
    });
  };

  const handleCornerStyleChange = (style: CornerStyle) => {
    onUpdateSettings({
      cornerStyle: style,
      composerCurve: style === 'sharp' ? 'crisp' : style === 'pill' ? 'expressive' : 'antigravity'
    });
  };

  const handleReset = () => {
    onUpdateSettings({
      ...DEFAULT_APPEARANCE_PATCH,
      lightTheme: { ...DEFAULT_LIGHT_THEME },
      darkTheme: { ...DEFAULT_DARK_THEME }
    });
    setEditingMode('light');
    onNotify?.('Appearance reset to default.');
  };

  const showChat = matches('chat', 'conversation', 'steps', 'default', 'verbose', 'detail');
  const showAppearance = matches(
    'appearance',
    'theme',
    'system',
    'light',
    'dark',
    'contrast',
    'strong',
    'font',
    'size',
    'typography',
    'density',
    'compact',
    'comfortable',
    'spacious',
    'corner',
    'radius',
    'sharp',
    'rounded',
    'pill',
    'motion',
    'reduced',
    'animation',
    'seasonal',
    'holiday'
  );
  const showThemeColors = matches(
    'theme',
    'preset',
    'color',
    'background',
    'foreground',
    'accent',
    'hex',
    'monokai',
    'nord',
    'dracula',
    'catppuccin',
    'tokyo',
    'solarized',
    'emerald',
    'amethyst',
    'terracotta',
    'warm paper',
    'code preview',
    'preview',
    'dark theme',
    'light theme',
    'custom'
  );

  if (!showChat && !showAppearance && !showThemeColors) {
    return null;
  }

  return (
    <div data-testid="appearance-settings-tab" className="ag-appear-root">
      {/* Header */}
      <div className="ag-appear-header">
        <div>
          <h2 className="ag-appear-title">Appearance</h2>
          <p className="ag-appear-subtitle">
            Configure the agent&apos;s visual theme and display preferences.
          </p>
        </div>
        <button
          type="button"
          data-testid="appearance-reset-btn"
          className="m3-btn m3-btn-outlined"
          style={{ height: 32, padding: '0 12px', fontSize: 12 }}
          onClick={handleReset}
        >
          <RotateCcw size={13} />
          Reset to Default
        </button>
      </div>

      {/* Chat Group */}
      {showChat && (
        <div className="ag-appear-section">
          <div className="ag-appear-section-title">Chat</div>
          <div className="ag-appear-card">
            <div className="ag-appear-row">
              <div>
                <div className="ag-appear-row-label">Conversation steps</div>
                <div className="ag-appear-row-desc">
                  Choose how much detail is shown during a conversation.
                </div>
              </div>
              <div className="ag-seg" role="group" aria-label="Conversation steps">
                {(['default', 'verbose'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`appearance-steps-${mode}`}
                    className={`ag-seg-btn ${conversationSteps === mode ? 'active' : ''}`}
                    aria-pressed={conversationSteps === mode}
                    onClick={() => onUpdateSettings({ conversationSteps: mode })}
                  >
                    {mode === 'default' ? 'Default' : 'Verbose'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Appearance Group */}
      {showAppearance && (
        <div className="ag-appear-section">
          <div className="ag-appear-section-title">Appearance</div>
          <div className="ag-appear-card">
            {/* Theme 3-way */}
            <div className="ag-appear-row">
              <div className="ag-appear-row-label">Theme</div>
              <div className="ag-seg" role="group" aria-label="Theme mode">
                <button
                  type="button"
                  data-testid="appearance-theme-system"
                  className={`ag-seg-btn ag-seg-icon ${themeMode === 'system' ? 'active' : ''}`}
                  aria-pressed={themeMode === 'system'}
                  title="System (follow Windows theme)"
                  aria-label="System theme"
                  onClick={() => onUpdateSettings({ themeMode: 'system' })}
                >
                  <Monitor size={15} />
                </button>
                <button
                  type="button"
                  data-testid="appearance-theme-light"
                  className={`ag-seg-btn ag-seg-icon ${themeMode === 'light' ? 'active' : ''}`}
                  aria-pressed={themeMode === 'light'}
                  title="Light theme"
                  aria-label="Light theme"
                  onClick={() => onUpdateSettings({ themeMode: 'light' })}
                >
                  <Sun size={15} />
                </button>
                <button
                  type="button"
                  data-testid="appearance-theme-dark"
                  className={`ag-seg-btn ag-seg-icon ${themeMode === 'dark' ? 'active' : ''}`}
                  aria-pressed={themeMode === 'dark'}
                  title="Dark theme"
                  aria-label="Dark theme"
                  onClick={() => onUpdateSettings({ themeMode: 'dark' })}
                >
                  <Moon size={15} />
                </button>
              </div>
            </div>

            {/* Contrast */}
            <div className="ag-appear-row">
              <div>
                <div className="ag-appear-row-label">Contrast</div>
                <div className="ag-appear-row-desc">
                  Stronger borders, focus rings, and muted text contrast.
                </div>
              </div>
              <div className="ag-seg" role="group" aria-label="Contrast">
                {(['default', 'strong'] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    data-testid={`appearance-contrast-${c}`}
                    className={`ag-seg-btn ${contrast === c ? 'active' : ''}`}
                    aria-pressed={contrast === c}
                    onClick={() => onUpdateSettings({ contrast: c })}
                  >
                    {c === 'default' ? 'Default' : 'Strong'}
                  </button>
                ))}
              </div>
            </div>

            {/* Font */}
            <div className="ag-appear-row">
              <div className="ag-appear-row-label">Font</div>
              <select
                data-testid="appearance-font-select"
                className="ag-appear-select"
                aria-label="Font family"
                value={fontFamily}
                onChange={(e) => onUpdateSettings({ fontFamily: e.target.value })}
              >
                {APPEARANCE_FONT_OPTIONS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Font size */}
            <div className="ag-appear-row">
              <div className="ag-appear-row-label">Font size</div>
              <select
                data-testid="appearance-fontsize-select"
                className="ag-appear-select"
                aria-label="Font size"
                value={String(fontSizePx)}
                onChange={(e) => handleFontSizeChange(Number(e.target.value))}
              >
                {APPEARANCE_FONT_SIZES.map((sz) => (
                  <option key={sz} value={String(sz)}>
                    {sz}px
                  </option>
                ))}
              </select>
            </div>

            {/* Density */}
            <div className="ag-appear-row">
              <div className="ag-appear-row-label">Density</div>
              <div className="ag-seg" role="group" aria-label="UI Density">
                {(['compact', 'comfortable', 'spacious'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    data-testid={`appearance-density-${d}`}
                    className={`ag-seg-btn ${density === d ? 'active' : ''}`}
                    aria-pressed={density === d}
                    onClick={() => onUpdateSettings({ density: d })}
                  >
                    {d === 'compact' ? 'Compact' : d === 'comfortable' ? 'Comfortable' : 'Spacious'}
                  </button>
                ))}
              </div>
            </div>

            {/* Corner style */}
            <div className="ag-appear-row">
              <div className="ag-appear-row-label">Corner style</div>
              <div className="ag-seg" role="group" aria-label="Corner style">
                {(['sharp', 'rounded', 'pill'] as const).map((cs) => (
                  <button
                    key={cs}
                    type="button"
                    data-testid={`appearance-corner-${cs}`}
                    className={`ag-seg-btn ${cornerStyle === cs ? 'active' : ''}`}
                    aria-pressed={cornerStyle === cs}
                    onClick={() => handleCornerStyleChange(cs)}
                  >
                    {cs === 'sharp' ? 'Sharp' : cs === 'rounded' ? 'Rounded' : 'Pill'}
                  </button>
                ))}
              </div>
            </div>

            {/* Reduced motion */}
            <div className="ag-appear-row">
              <div>
                <div className="ag-appear-row-label">Reduced motion</div>
                <div className="ag-appear-row-desc">
                  Minimize animations and transitions across the app.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="appearance-reduced-motion"
                aria-checked={reducedMotion}
                aria-label="Reduced motion"
                className={`ag-switch ${reducedMotion ? 'on' : ''}`}
                onClick={() => onUpdateSettings({ reducedMotion: !reducedMotion })}
              >
                <span className="ag-switch-thumb" />
              </button>
            </div>

            {/* Seasonal touches */}
            <div className="ag-appear-row">
              <div>
                <div className="ag-appear-row-label">Seasonal touches</div>
                <div className="ag-appear-row-desc">
                  Small holiday details through Jan 1
                </div>
              </div>
              <button
                type="button"
                role="switch"
                data-testid="appearance-seasonal-touches"
                aria-checked={seasonalTouches}
                aria-label="Seasonal touches"
                className={`ag-switch ${seasonalTouches ? 'on' : ''}`}
                onClick={() => onUpdateSettings({ seasonalTouches: !seasonalTouches })}
              >
                <span className="ag-switch-thumb" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Light Theme / Dark Theme Palette Editor */}
      {showThemeColors && (
        <div className="ag-appear-section">
          <div className="ag-appear-section-header">
            <div className="ag-appear-section-title">
              {editingMode === 'dark' ? 'Dark Theme' : 'Light Theme'}
            </div>
            <div className="ag-seg ag-seg-compact" role="group" aria-label="Edit palette mode">
              <button
                type="button"
                className={`ag-seg-btn ${editingMode === 'light' ? 'active' : ''}`}
                onClick={() => setEditingMode('light')}
              >
                Light
              </button>
              <button
                type="button"
                className={`ag-seg-btn ${editingMode === 'dark' ? 'active' : ''}`}
                onClick={() => setEditingMode('dark')}
              >
                Dark
              </button>
            </div>
          </div>

          <div className="ag-appear-card">
            {/* Preset dropdown */}
            <div className="ag-appear-row">
              <div className="ag-appear-row-label">Preset</div>
              <select
                data-testid="appearance-preset-select"
                className="ag-appear-select"
                aria-label="Theme preset"
                value={dropdownPresetValue}
                onChange={(e) => {
                  if (e.target.value !== 'custom') {
                    handleSelectPreset(e.target.value);
                  }
                }}
              >
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                {dropdownPresetValue === 'custom' && <option value="custom">Custom</option>}
              </select>
            </div>

            {/* Visual swatch chips */}
            <div className="ag-appear-swatches-row">
              {presets.map((p) => {
                const active = matchedPreset?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`appearance-preset-chip-${p.id}`}
                    className={`ag-preset-chip ${active ? 'active' : ''}`}
                    aria-pressed={active}
                    onClick={() => handleSelectPreset(p.id)}
                  >
                    <span className="ag-preset-dots" aria-hidden="true">
                      <span style={{ background: p.background, border: '1px solid rgba(128,128,128,0.4)' }} />
                      <span style={{ background: p.foreground }} />
                      <span style={{ background: p.accent }} />
                    </span>
                    <span>{p.label.replace(' (Google Blue)', '')}</span>
                  </button>
                );
              })}
            </div>

            {/* Custom Background / Foreground / Accent hex rows */}
            <HexColorRow
              label="Background"
              fieldKey="background"
              value={activeColorConfig.background}
              onCommit={(hex) => handleHexCommit('background', hex)}
            />
            <HexColorRow
              label="Foreground"
              fieldKey="foreground"
              value={activeColorConfig.foreground}
              onCommit={(hex) => handleHexCommit('foreground', hex)}
            />
            <HexColorRow
              label="Accent"
              fieldKey="accent"
              value={activeColorConfig.accent}
              onCommit={(hex) => handleHexCommit('accent', hex)}
            />

            {/* Expandable Code Preview */}
            <div className="ag-appear-row-stack">
              <button
                type="button"
                className="ag-code-preview-toggle"
                aria-expanded={codePreviewOpen}
                onClick={() => setCodePreviewOpen((v) => !v)}
              >
                <span>Code Preview</span>
                {codePreviewOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {codePreviewOpen && (
                <pre
                  className="ag-code-preview-box"
                  style={{
                    background: previewTokens['--md-sys-color-surface-container-lowest'],
                    color: previewTokens['--md-sys-color-on-surface'],
                    borderColor: previewTokens['--md-sys-color-outline-variant'],
                    fontSize: Math.max(11, fontSizePx - 1)
                  }}
                >
                  <code>
                    <span style={{ color: previewTokens['--md-sys-color-primary'] }}>export function</span>{' '}
                    <span>applyTheme</span>
                    {'(mode: '}
                    <span style={{ color: previewTokens['--md-sys-color-primary'] }}>
                      &apos;{editingMode}&apos;
                    </span>
                    {') {\n  '}
                    <span style={{ color: previewTokens['--md-sys-color-on-surface-variant'] }}>
                      // Derived surface &amp; contrast-safe foreground
                    </span>
                    {'\n  '}
                    <span>return</span>
                    {' { '}
                    <span>background</span>
                    {': '}
                    <span style={{ color: previewTokens['--md-sys-color-primary'] }}>
                      &apos;{normalizeHex(activeColorConfig.background) || activeColorConfig.background}&apos;
                    </span>
                    {', '}
                    <span>contrast</span>
                    {': '}
                    <span style={{ color: previewTokens['--md-sys-color-primary'] }}>
                      &apos;{contrast}&apos;
                    </span>
                    {' };\n}'}
                  </code>
                </pre>
              )}
            </div>
          </div>

          {/* Live UI Preview Card */}
          <div
            data-testid="appearance-live-preview"
            className="ag-live-preview"
            style={{
              background: previewTokens['--md-sys-color-surface'],
              color: previewTokens['--md-sys-color-on-surface'],
              borderColor: previewTokens['--md-sys-color-outline-variant'],
              fontFamily: activeFontStack,
              fontSize: fontSizePx,
              borderRadius:
                cornerStyle === 'sharp' ? 6 : cornerStyle === 'pill' ? 20 : 14
            }}
          >
            <div className="ag-live-preview-top">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: cornerStyle === 'sharp' ? 4 : 9999,
                    background: previewTokens['--md-sys-color-primary-container'],
                    color: previewTokens['--md-sys-color-on-primary-container'],
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <Sparkles size={13} />
                </span>
                <span style={{ fontWeight: 600 }}>Live Preview</span>
                <span
                  style={{
                    fontSize: Math.max(10.5, fontSizePx - 2.5),
                    padding: '2px 8px',
                    borderRadius: cornerStyle === 'sharp' ? 4 : 9999,
                    background: previewTokens['--md-sys-color-secondary-container'],
                    color: previewTokens['--md-sys-color-on-secondary-container']
                  }}
                >
                  {matchedPreset?.label.replace(' (Google Blue)', '') || 'Custom'} · {contrast}
                </span>
              </div>
              <span
                style={{
                  fontSize: Math.max(10.5, fontSizePx - 2.5),
                  color: previewTokens['--md-sys-color-on-surface-variant']
                }}
              >
                {density} · {fontSizePx}px
              </span>
            </div>

            <div
              style={{
                background: previewTokens['--md-sys-color-surface-container'],
                border: `1px solid ${previewTokens['--md-sys-color-outline-variant']}`,
                borderRadius: cornerStyle === 'sharp' ? 4 : cornerStyle === 'pill' ? 16 : 10,
                padding: density === 'compact' ? '8px 10px' : density === 'spacious' ? '14px 16px' : '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 8
              }}
            >
              <div style={{ color: previewTokens['--md-sys-color-on-surface-variant'], fontSize: Math.max(11, fontSizePx - 1.5) }}>
                {conversationSteps === 'verbose'
                  ? 'Worked for 4s · Explored 2 files · Verified contrast tokens'
                  : 'Worked for 4s'}
              </div>
              <div>
                Everything updates live across Gravity Studio and saves automatically to your settings.
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    padding: '5px 12px',
                    borderRadius: cornerStyle === 'sharp' ? 4 : cornerStyle === 'pill' ? 9999 : 8,
                    background: previewTokens['--md-sys-color-primary'],
                    color: previewTokens['--md-sys-color-on-primary'],
                    fontWeight: 600,
                    fontSize: Math.max(11.5, fontSizePx - 1)
                  }}
                >
                  Apply Changes
                </span>
                <span
                  style={{
                    flex: 1,
                    minWidth: 120,
                    padding: '5px 10px',
                    borderRadius: cornerStyle === 'sharp' ? 4 : cornerStyle === 'pill' ? 9999 : 8,
                    background: previewTokens['--md-sys-color-surface-container-lowest'],
                    border: `1px solid ${previewTokens['--md-sys-color-outline']}`,
                    color: previewTokens['--md-sys-color-on-surface-variant'],
                    fontSize: Math.max(11.5, fontSizePx - 1)
                  }}
                >
                  Ask anything...
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
