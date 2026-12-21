import React, { useEffect, useState } from 'react';
import {
  Check,
  History,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X
} from 'lucide-react';
import type { ColorSeed, SpiralBackup, StudioSettings } from '../types';

interface CustomizePanelProps {
  settings: StudioSettings;
  onUpdateSettings: (patch: Partial<StudioSettings>) => void;
  onOpenAppearanceSettings?: () => void;
  onStartSelfEnhance: (promptText?: string) => void;
  onRunQuickPrompt?: (promptText: string) => void;
  onSendTextToChat?: (text: string) => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

const SEEDS: Array<{ id: ColorSeed; label: string; color: string }> = [
  { id: 'google-blue', label: 'Google Blue', color: '#1a73e8' },
  { id: 'emerald', label: 'Emerald', color: '#0f8a5f' },
  { id: 'amethyst', label: 'Amethyst', color: '#6750a4' },
  { id: 'terracotta', label: 'Terracotta', color: '#c2522e' }
];

const SPIRAL_IDEAS = [
  {
    title: 'Add Code Syntax Highlighting',
    prompt: 'Add clean Material 3 syntax highlighting colors to the File viewer and Markdown code blocks in Gravity Studio.'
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
  onOpenAppearanceSettings,
  onStartSelfEnhance,
  onRunQuickPrompt,
  onSendTextToChat,
  onNotify
}) => {
  const [newLabel, setNewLabel] = useState('');
  const [newPrompt, setNewPrompt] = useState('');
  const [editingQpId, setEditingQpId] = useState<string | null>(null);
  const [editQpLabel, setEditQpLabel] = useState('');
  const [editQpPrompt, setEditQpPrompt] = useState('');
  const [backups, setBackups] = useState<SpiralBackup[]>([]);
  const [confirmRestoreName, setConfirmRestoreName] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [buildState, setBuildState] = useState<{ running: boolean; msg: string | null; errorLog?: string | null }>({
    running: false,
    msg: null,
    errorLog: null
  });

  const refreshBackups = async () => {
    try {
      const list = await window.gravityAPI.listSpiralBackups();
      setBackups(list);
    } catch (err: any) {
      onNotify?.(err?.message || 'Could not load spiral backups', 'info');
    }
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
    onNotify?.('Added custom quick-action button', 'success');
  };

  const handleBackup = async () => {
    if (backupBusy || restoreBusy) return;
    setBackupBusy(true);
    try {
      await window.gravityAPI.createSpiralBackup();
      await refreshBackups();
      setBuildState({ running: false, msg: 'Snapshot saved! You can restore anytime.', errorLog: null });
      onNotify?.('Safety snapshot saved', 'success');
    } catch (err: any) {
      setBuildState({ running: false, msg: err?.message || 'Snapshot failed', errorLog: null });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestore = async (name: string) => {
    if (restoreBusy || backupBusy || buildState.running) return;
    setRestoreBusy(true);
    try {
      await window.gravityAPI.restoreSpiralBackup(name);
      setConfirmRestoreName(null);
      setBuildState({ running: false, msg: `Restored ${name}. Click Rebuild & Reload App to apply.`, errorLog: null });
      onNotify?.(`Restored ${name}`, 'info');
    } catch (err: any) {
      setBuildState({ running: false, msg: err?.message || 'Restore failed', errorLog: null });
    } finally {
      setRestoreBusy(false);
    }
  };

  const saveQuickPromptEdit = () => {
    if (!editingQpId || !editQpLabel.trim() || !editQpPrompt.trim()) return;
    onUpdateSettings({
      quickPrompts: settings.quickPrompts.map((x) =>
        x.id === editingQpId ? { ...x, label: editQpLabel.trim(), prompt: editQpPrompt.trim() } : x
      )
    });
    setEditingQpId(null);
    onNotify?.('Updated custom quick-action button', 'success');
  };

  const handleRebuild = async () => {
    setBuildState({ running: true, msg: 'Rebuilding Gravity Studio...', errorLog: null });
    try {
      const res = await window.gravityAPI.rebuildAndReload();
      if (res?.ok) {
        setBuildState({ running: false, msg: 'Build succeeded! Reloading window...', errorLog: null });
      } else {
        setBuildState({
          running: false,
          msg: 'Build had an error. You can ask the AI to fix it or restore a snapshot.',
          errorLog: res?.output || 'Build exited with non-zero status.'
        });
      }
    } catch (err: any) {
      setBuildState({
        running: false,
        msg: `Rebuild failed: ${err?.message || 'Unknown error'}`,
        errorLog: err?.message || ''
      });
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto', padding: 14, gap: 14 }}>
      {/* Appearance & Material Design 3 Seed */}
      <div className="m3-card" style={{ padding: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
          <div style={{ fontWeight: 600, fontSize: 14 }}>
            Appearance &amp; Theme
          </div>
          {onOpenAppearanceSettings && (
            <button
              className="m3-btn m3-btn-tonal"
              style={{ height: 26, padding: '0 10px', fontSize: 11 }}
              onClick={onOpenAppearanceSettings}
            >
              Full Appearance
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          {(['system', 'light', 'dark'] as const).map((tm) => (
            <button
              key={tm}
              className={`m3-chip ${settings.themeMode === tm ? 'active' : ''}`}
              onClick={() => onUpdateSettings({ themeMode: tm })}
              style={{ textTransform: 'capitalize' }}
            >
              {tm}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
          {(['compact', 'comfortable', 'spacious'] as const).map((d) => (
            <button
              key={d}
              className={`m3-chip ${settings.density === d ? 'active' : ''}`}
              onClick={() => onUpdateSettings({ density: d })}
              style={{ height: 26, fontSize: 11, textTransform: 'capitalize' }}
            >
              {d}
            </button>
          ))}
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
          Shown on new chats and runnable in 1 click directly below.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 10 }}>
          {settings.quickPrompts.length === 0 ? (
            <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', padding: '6px 2px' }}>
              No custom quick buttons yet — add one below to run favorite prompts in 1 click.
            </div>
          ) : (
            settings.quickPrompts.map((qp) => (
              <div
                key={qp.id}
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  padding: '6px 10px',
                  borderRadius: 10,
                  background: 'var(--md-sys-color-surface-container-low)',
                  fontSize: 12
                }}
              >
                {editingQpId === qp.id ? (
                  <>
                    <input
                      className="m3-input"
                      style={{ height: 28, fontSize: 12 }}
                      value={editQpLabel}
                      onChange={(e) => setEditQpLabel(e.target.value)}
                      placeholder="Button label..."
                    />
                    <input
                      className="m3-input"
                      style={{ height: 28, fontSize: 12 }}
                      value={editQpPrompt}
                      onChange={(e) => setEditQpPrompt(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) saveQuickPromptEdit();
                        else if (e.key === 'Escape') setEditingQpId(null);
                      }}
                      placeholder="Prompt text..."
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => setEditingQpId(null)}
                      >
                        <X size={11} /> Cancel
                      </button>
                      <button
                        className="m3-btn m3-btn-filled"
                        style={{ height: 24, padding: '0 10px', fontSize: 11 }}
                        disabled={!editQpLabel.trim() || !editQpPrompt.trim()}
                        onClick={saveQuickPromptEdit}
                      >
                        <Check size={11} /> Save
                      </button>
                    </div>
                  </>
                ) : (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title={qp.prompt}>
                      {qp.label}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                      {onRunQuickPrompt && (
                        <button
                          className="m3-icon-btn"
                          style={{ width: 24, height: 24 }}
                          onClick={() => onRunQuickPrompt(qp.prompt)}
                          title={`Insert "${qp.label}" into Chat`}
                        >
                          <Play size={11} />
                        </button>
                      )}
                      <button
                        className="m3-icon-btn"
                        style={{ width: 24, height: 24 }}
                        title="Edit quick button"
                        onClick={() => {
                          setEditingQpId(qp.id);
                          setEditQpLabel(qp.label);
                          setEditQpPrompt(qp.prompt);
                        }}
                      >
                        <Pencil size={11} />
                      </button>
                      <button
                        className="m3-icon-btn"
                        style={{ width: 24, height: 24 }}
                        title="Delete quick button"
                        onClick={() =>
                          onUpdateSettings({
                            quickPrompts: settings.quickPrompts.filter((x) => x.id !== qp.id)
                          })
                        }
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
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
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && newLabel.trim() && newPrompt.trim()) {
                addQuickPrompt();
              }
            }}
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 32, fontSize: 12 }}
            disabled={!newLabel.trim() || !newPrompt.trim()}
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
            disabled={buildState.running || restoreBusy}
            onClick={handleRebuild}
          >
            <RefreshCw size={13} />
            {buildState.running ? 'Rebuilding...' : 'Rebuild & Reload App'}
          </button>
          <button
            className="m3-btn"
            disabled={backupBusy || restoreBusy}
            style={{
              height: 34,
              fontSize: 12,
              background: 'var(--md-sys-color-surface-container-lowest)',
              color: 'var(--md-sys-color-on-surface)'
            }}
            onClick={handleBackup}
          >
            <Save size={13} /> {backupBusy ? 'Saving...' : 'Snapshot'}
          </button>
        </div>

        {buildState.msg && (
          <div style={{ fontSize: 12, marginTop: 8, fontWeight: 600 }}>{buildState.msg}</div>
        )}

        {buildState.errorLog && (
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <pre
              style={{
                margin: 0,
                padding: 8,
                borderRadius: 8,
                background: 'var(--md-sys-color-surface-container-lowest)',
                color: 'var(--md-sys-color-on-surface)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                fontFamily: 'var(--md-font-mono)',
                fontSize: 10.5,
                maxHeight: 110,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap'
              }}
            >
              {buildState.errorLog.slice(-1600)}
            </pre>
            {onSendTextToChat && (
              <button
                className="m3-btn"
                style={{
                  height: 28,
                  fontSize: 11.5,
                  background: 'var(--md-sys-color-surface-container-lowest)',
                  color: 'var(--md-sys-color-on-surface)'
                }}
                onClick={() =>
                  onSendTextToChat(
                    `Gravity Studio rebuild failed with this error — please fix it:\n\`\`\`\n${buildState.errorLog?.slice(-2500)}\n\`\`\``
                  )
                }
              >
                Send Build Error to Chat
              </button>
            )}
          </div>
        )}

        {backups.length > 0 && (
          <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5, marginBottom: 4 }}>
              <History size={12} /> Safety Snapshots ({backups.length})
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 140, overflowY: 'auto' }}>
              {backups.map((b) => (
                <div
                  key={b.name}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: 11,
                    background: 'var(--md-sys-color-surface-container-lowest)',
                    color: 'var(--md-sys-color-on-surface)',
                    border: '1px solid var(--md-sys-color-outline-variant)',
                    padding: '4px 8px',
                    borderRadius: 8
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</span>
                  {confirmRestoreName === b.name ? (
                    <div style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
                      <button
                        disabled={restoreBusy}
                        onClick={() => handleRestore(b.name)}
                        style={{
                          border: 'none',
                          borderRadius: 6,
                          padding: '2px 7px',
                          fontSize: 10.5,
                          fontWeight: 600,
                          cursor: 'pointer',
                          background: 'var(--md-sys-color-primary)',
                          color: 'var(--md-sys-color-on-primary)'
                        }}
                      >
                        {restoreBusy ? 'Restoring...' : 'Confirm'}
                      </button>
                      <button
                        onClick={() => setConfirmRestoreName(null)}
                        style={{
                          border: 'none',
                          background: 'transparent',
                          fontSize: 10.5,
                          cursor: 'pointer',
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmRestoreName(b.name)}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        fontWeight: 600,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        color: 'var(--md-sys-color-primary)',
                        flexShrink: 0
                      }}
                    >
                      <RotateCcw size={11} /> Restore
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
