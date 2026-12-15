import React, { useEffect, useState } from 'react';
import {
  Check,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2
} from 'lucide-react';
import type { ColorSeed, SpiralBackup, StudioSettings } from '../types';

interface CustomizePanelProps {
  settings: StudioSettings;
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  onStartSelfEnhance: (promptText?: string) => void;
}

const SEEDS: Array<{ id: ColorSeed; label: string; color: string }> = [
  { id: 'google-blue', label: 'Google Blue', color: '#1a73e8' },
  { id: 'emerald', label: 'Emerald', color: '#0f8a5f' },
  { id: 'amethyst', label: 'Amethyst', color: '#6750a4' },
  { id: 'terracotta', label: 'Terracotta', color: '#c2522e' }
];

const SPIRAL_IDEAS = [
  {
    title: 'Add Export Chat Button',
    prompt: 'Add a clean Material 3 "Export Chat to Markdown" button in the top bar of Gravity Studio.'
  },
  {
    title: 'Add Kanban Board to Notepad',
    prompt: 'Enhance NotepadPanel in Gravity Studio so each note can also switch to a simple 3-column To-Do / Doing / Done Kanban view.'
  },
  {
    title: 'Add Focus Timer Pill',
    prompt: 'Add a subtle 25-minute Pomodoro focus timer pill to Gravity Studio so I can track coding sessions.'
  }
];

export const CustomizePanel: React.FC<CustomizePanelProps> = ({
  settings,
  onUpdateSettings,
  onStartSelfEnhance
}) => {
  const [newLabel, setNewLabel] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [backups, setBackups] = useState<SpiralBackup[]>([]);
  const [buildState, setBuildState] = useState<{ running: boolean; msg: string | null }>({
    running: false,
    msg: null
  });

  const refreshBackups = async () => {
    try {
      const list = await window.gravityAPI.listSpiralBackups();
      setBackups(list);
    } catch {}
  };

  useEffect(() => {
    refreshBackups();
  }, []);

  const addQuickPrompt = () => {
    if (!newLabel.trim() || !newPrompt.trim()) return;
    onUpdateSettings({
      quickPrompts: [
        ...settings.quickPrompts,
        { id: 'qp-' + Date.now(), label: newLabel.trim(), prompt: newPrompt.trim() }
      ]
    });
    setNewLabel('');
    setNewPrompt('');
  };

  const handleBackup = async () => {
    await window.gravityAPI.createSpiralBackup();
    await refreshBackups();
    setBuildState({ running: false, msg: 'Snapshot saved! You can restore anytime.' });
  };

  const handleRestore = async (name: string) => {
    await window.gravityAPI.restoreSpiralBackup(name);
    setBuildState({ running: false, msg: `Restored ${name}. Click Rebuild & Reload App to apply.` });
  };

  const handleRebuild = async () => {
    setBuildState({ running: true, msg: 'Rebuilding Gravity Studio...' });
    const res = await window.gravityAPI.rebuildAndReload();
    if (res.ok) {
      setBuildState({ running: false, msg: 'Build succeeded! Reloading window...' });
    } else {
      setBuildState({
        running: false,
        msg: `Build had an error. You can ask the AI to fix it or restore a snapshot.`
      });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto', padding: 14, gap: 14 }}>
      {/* Appearance & Material Design 3 Seed */}
      <div className="m3-card" style={{ padding: 14 }}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
          Material Design 3 Theme
        </div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          <button
            className={`m3-chip ${settings.themeMode === 'light' ? 'active' : ''}`}
            onClick={() => onUpdateSettings({ themeMode: 'light' })}
          >
            Light Mode
          </button>
          <button
            className={`m3-chip ${settings.themeMode === 'dark' ? 'active' : ''}`}
            onClick={() => onUpdateSettings({ themeMode: 'dark' })}
          >
            Dark Mode
          </button>
          <button
            className={`m3-chip ${settings.density === 'compact' ? 'active' : ''}`}
            onClick={() =>
              onUpdateSettings({
                density: settings.density === 'compact' ? 'comfortable' : 'compact'
              })
            }
          >
            {settings.density === 'compact' ? 'Compact' : 'Comfortable'}
          </button>
        </div>

        <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Color Palette</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {SEEDS.map((s) => {
            const active = settings.colorSeed === s.id;
            return (
              <button
                key={s.id}
                onClick={() => onUpdateSettings({ colorSeed: s.id })}
                className={`m3-chip ${active ? 'active' : ''}`}
                style={{ borderRadius: 9999 }}
              >
            <span
              style={{
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: s.color
              }}
            />
            {s.label}
            {active && <Check size={12} />}
          </button>
        );
      })}
        </div>

        <div style={{ fontSize: 12, fontWeight: 600, marginTop: 12, marginBottom: 6 }}>Font Size &amp; Curves</div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(['small', 'default', 'large'] as const).map((fs) => (
            <button
              key={fs}
              className={`m3-chip ${(settings.fontSizeScale || 'default') === fs ? 'active' : ''}`}
              style={{ height: 26, fontSize: 11, textTransform: 'capitalize' }}
              onClick={() => onUpdateSettings({ fontSizeScale: fs })}
            >
              Font: {fs}
            </button>
          ))}
          {(['crisp', 'antigravity', 'expressive'] as const).map((cv) => (
            <button
              key={cv}
              className={`m3-chip ${(settings.composerCurve || 'antigravity') === cv ? 'active' : ''}`}
              style={{ height: 26, fontSize: 11, textTransform: 'capitalize' }}
              onClick={() => onUpdateSettings({ composerCurve: cv })}
            >
              Curve: {cv}
            </button>
          ))}
        </div>
      </div>

      {/* Custom Quick Buttons */}
      <div className="m3-card" style={{ padding: 14 }}>
        <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
          Custom Quick-Action Buttons
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 10 }}>
          These 1-click chips appear right above your chat box.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 10 }}>
          {settings.quickPrompts.map((qp) => (
            <div
              key={qp.id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                padding: '6px 10px',
                borderRadius: 10,
                background: 'var(--md-sys-color-surface-container-low)',
                fontSize: 12
              }}
            >
              <span style={{ fontWeight: 600 }}>{qp.label}</span>
              <button
                className="m3-icon-btn"
                style={{ width: 24, height: 24 }}
                onClick={() =>
                  onUpdateSettings({
                    quickPrompts: settings.quickPrompts.filter((x) => x.id !== qp.id)
                  })
                }
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input
            className="m3-input"
            style={{ height: 32, fontSize: 12 }}
            placeholder="Button label (e.g. Make It Simpler)"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
          />
          <input
            className="m3-input"
            style={{ height: 32, fontSize: 12 }}
            placeholder="Prompt text sent when clicked..."
            value={newPrompt}
            onChange={(e) => setNewPrompt(e.target.value)}
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 32, fontSize: 12 }}
            onClick={addQuickPrompt}
          >
            <Plus size={14} /> Add Custom Button
          </button>
        </div>
      </div>

      {/* Spiral Self-Enhancement Loop */}
      <div
        className="m3-card"
        style={{
          padding: 14,
          background: 'var(--md-sys-color-primary-container)',
          color: 'var(--md-sys-color-on-primary-container)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
          <Sparkles size={16} />
          Spiral Loop: Enhance This App
        </div>
        <div style={{ fontSize: 12, opacity: 0.9, marginBottom: 10, lineHeight: 1.45 }}>
          1. Pick or ask for an upgrade → 2. AI updates Gravity Studio → 3. Click{' '}
          <strong>Rebuild &amp; Reload</strong> to see it live!
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
          {SPIRAL_IDEAS.map((idea) => (
            <button
              key={idea.title}
              onClick={() => onStartSelfEnhance(idea.prompt)}
              style={{
                padding: '7px 10px',
                borderRadius: 10,
                border: 'none',
                background: 'var(--md-sys-color-surface-container-lowest)',
                color: 'var(--md-sys-color-on-surface)',
                cursor: 'pointer',
                textAlign: 'left',
                fontSize: 12,
                fontWeight: 500
              }}
            >
              + {idea.title}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="m3-btn m3-btn-filled"
            style={{ flex: 1, height: 34, fontSize: 12 }}
            disabled={buildState.running}
            onClick={handleRebuild}
          >
            <RefreshCw size={13} />
            {buildState.running ? 'Rebuilding...' : 'Rebuild & Reload App'}
          </button>
          <button
            className="m3-btn"
            style={{
              height: 34,
              fontSize: 12,
              background: 'var(--md-sys-color-surface-container-lowest)',
              color: 'var(--md-sys-color-on-surface)'
            }}
            onClick={handleBackup}
          >
            <Save size={13} /> Snapshot
          </button>
        </div>

        {buildState.msg && (
          <div style={{ fontSize: 12, marginTop: 8, fontWeight: 600 }}>{buildState.msg}</div>
        )}

        {backups.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
              <History size={12} /> Safety Snapshots ({backups.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 110, overflowY: 'auto' }}>
              {backups.slice(0, 4).map((b) => (
                <div
                  key={b.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    background: 'rgba(255,255,255,0.55)',
                    color: '#1f1f1f',
                    padding: '4px 8px',
                    borderRadius: 8
                  }}
                >
                  <span>{b.name}</span>
                  <button
                    onClick={() => handleRestore(b.name)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      fontWeight: 600,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3
                    }}
                  >
                    <RotateCcw size={11} /> Restore
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
