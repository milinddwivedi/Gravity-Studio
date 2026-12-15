import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  KeyRound,
  Search,
  Server,
  Sliders,
  Upload,
  Users,
  X
} from 'lucide-react';
import type { EngineStatus, ModelInfo, OrchestrationModels, StudioSettings } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  status: EngineStatus;
  onKeyConnected: () => void;
  models: ModelInfo[];
  orchestrationModels: OrchestrationModels;
  onUpdateOrchestrationModels: (next: OrchestrationModels) => void;
  settings?: StudioSettings;
  onUpdateSettings?: (patch: Partial<StudioSettings>) => void;
  onStateImported?: (nextState: any) => void;
  onNotify?: (msg: string) => void;
}

const PROVIDERS = [
  {
    id: 'openrouter',
    name: 'OpenRouter (Auto Free Router)',
    benefit: 'Unlocks openrouter/free — automatically rotates across free cloud models.',
    url: 'https://openrouter.ai/settings/keys',
    placeholder: 'sk-or-v1-...'
  },
  {
    id: 'google',
    name: 'Google AI Studio (Gemini Free)',
    benefit: 'Adds your free daily Gemini API quota directly with your Google account.',
    url: 'https://aistudio.google.com/apikey',
    placeholder: 'AIza...'
  },
  {
    id: 'groq',
    name: 'Groq (Ultra-Fast Cloud AI)',
    benefit: 'Runs open-source Llama & Qwen models at super-fast speed on a free tier.',
    url: 'https://console.groq.com/keys',
    placeholder: 'gsk_...'
  }
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  status,
  onKeyConnected,
  models,
  orchestrationModels,
  onUpdateOrchestrationModels,
  settings,
  onUpdateSettings,
  onStateImported,
  onNotify
}) => {
  const [tab, setTab] = useState<'team' | 'workflow' | 'accounts' | 'backup'>('team');
  const [search, setSearch] = useState('');
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [savedMsg, setSavedMsg] = useState<Record<string, string>>({});
  const [importJson, setImportJson] = useState('');

  if (!open) return null;

  const q = search.trim().toLowerCase();

  const handleSave = async (providerId: string) => {
    const val = (keys[providerId] || '').trim();
    if (!val) return;
    setSaving((prev) => ({ ...prev, [providerId]: true }));
    setSavedMsg((prev) => ({ ...prev, [providerId]: '' }));
    try {
      await window.gravityAPI.connectProviderKey({ providerId, key: val });
      setKeys((prev) => ({ ...prev, [providerId]: '' }));
      setSavedMsg((prev) => ({ ...prev, [providerId]: 'Saved! Ready to use.' }));
      onKeyConnected();
    } catch (err: any) {
      setSavedMsg((prev) => ({
        ...prev,
        [providerId]: `Could not save: ${err?.message || 'Unknown error'}`
      }));
    } finally {
      setSaving((prev) => ({ ...prev, [providerId]: false }));
    }
  };

  const roles: Array<{ key: keyof OrchestrationModels; label: string; hint: string }> = [
    { key: 'planner', label: 'Chief Architect & Planner', hint: 'Reads big context & plans steps cleanly' },
    { key: 'builder', label: 'Lead Builder & Coder', hint: 'Writes & edits files carefully' },
    { key: 'reviewer', label: 'Independent Critic & Reviewer', hint: 'Second opinion to catch bugs' },
    { key: 'visual', label: 'Visual / Browser QA', hint: 'Inspects UI screenshots & web pages' }
  ];

  const handleExportSettings = async () => {
    const raw = await window.gravityAPI.exportSettings();
    const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gravity-studio-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify?.('Exported Gravity Studio settings backup.');
  };

  const handleImportSettings = async () => {
    if (!importJson.trim()) return;
    try {
      const updated = await window.gravityAPI.importSettings(importJson);
      onStateImported?.(updated);
      setImportJson('');
      onNotify?.('Imported settings backup successfully.');
    } catch (err: any) {
      onNotify?.(`Invalid JSON: ${err?.message || 'Check format'}`);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: '16px 22px 12px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div>
            <div style={{ fontFamily: 'var(--md-font-display)', fontSize: 18, fontWeight: 600 }}>
              Global Settings, Models &amp; Cloud Accounts
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              Configure specialist AI models, composer behavior, free cloud backup keys, and data recovery.
            </div>
          </div>
          <button className="m3-icon-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Category Tabs + Filter */}
        <div
          style={{
            padding: '10px 22px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-surface-container-low)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(
              [
                { id: 'team', label: 'Models & Team', Icon: Users },
                { id: 'workflow', label: 'Workflow & Chat', Icon: Sliders },
                { id: 'accounts', label: 'Cloud Keys', Icon: KeyRound },
                { id: 'backup', label: 'Data & Backup', Icon: Download }
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                className={`m3-chip ${tab === id ? 'active' : ''}`}
                style={{ borderRadius: 9999 }}
                onClick={() => setTab(id)}
              >
                <Icon size={13} />
                {label}
              </button>
            ))}
          </div>

          <div style={{ position: 'relative', width: 190 }}>
            <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--md-sys-color-on-surface-variant)' }} />
            <input
              className="m3-input"
              style={{ height: 30, paddingLeft: 28, fontSize: 12, borderRadius: 9999 }}
              placeholder="Search settings..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px' }}>
          {(tab === 'team' || q) && (
            <>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                  gap: 10,
                  marginBottom: 16
                }}
              >
                <div className="m3-card" style={{ padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}>
                    <Server size={16} color="var(--md-sys-color-primary)" />
                    Coding Engine
                  </div>
                  <div style={{ fontSize: 12, marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {status.engine.ok
                      ? `Running (OpenCode v${status.engine.version})`
                      : 'Starting up...'}
                  </div>
                </div>

                <div className="m3-card" style={{ padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}>
                    <CheckCircle2
                      size={16}
                      color={status.ollama.ok ? 'var(--md-sys-color-tertiary)' : 'var(--md-sys-color-error)'}
                    />
                    Offline GPU (Ollama)
                  </div>
                  <div style={{ fontSize: 12, marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {status.ollama.ok
                      ? `Ready (${status.ollama.models.join(', ')})`
                      : 'Not reachable on localhost:11434'}
                  </div>
                </div>
              </div>

              <div className="m3-card" style={{ padding: 14, marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
                  <Users size={16} color="var(--md-sys-color-primary)" />
                  Multi-Model Accuracy Team (100% Free)
                </div>
                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 12 }}>
                  In <strong>Plan &amp; Build</strong> and <strong>Max Team</strong> modes, these models collaborate and cross-check each other.
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  {roles
                    .filter((r) => !q || r.label.toLowerCase().includes(q) || r.hint.toLowerCase().includes(q))
                    .map((r) => (
                      <div key={r.key}>
                        <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 2 }}>
                          {r.label}
                        </label>
                        <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 5 }}>
                          {r.hint}
                        </div>
                        <select
                          className="m3-input"
                          style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                          value={orchestrationModels[r.key]}
                          onChange={(e) =>
                            onUpdateOrchestrationModels({
                              ...orchestrationModels,
                              [r.key]: e.target.value
                            })
                          }
                        >
                          {models.map((m) => (
                            <option key={m.key} value={m.key}>
                              {m.name} ({m.providerID})
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                </div>
              </div>
            </>
          )}

          {(tab === 'workflow' || q) && settings && onUpdateSettings && (
            <div className="m3-card" style={{ padding: 14, marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Chat &amp; Appearance Behavior</div>

              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                <span>Press Enter to Send (OFF = Ctrl+Enter sends)</span>
                <input
                  type="checkbox"
                  checked={settings.enterToSend ?? true}
                  onChange={(e) => onUpdateSettings({ enterToSend: e.target.checked })}
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                <span>Auto-Match Relevant Skills per Prompt</span>
                <input
                  type="checkbox"
                  checked={settings.autoSkills ?? true}
                  onChange={(e) => onUpdateSettings({ autoSkills: e.target.checked })}
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>
                    Font Size Scale
                  </label>
                  <select
                    className="m3-input"
                    style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                    value={settings.fontSizeScale || 'default'}
                    onChange={(e) =>
                      onUpdateSettings({ fontSizeScale: e.target.value as 'small' | 'default' | 'large' })
                    }
                  >
                    <option value="small">Compact (12.5px)</option>
                    <option value="default">Antigravity Default (13.5px)</option>
                    <option value="large">Comfortable Large (15px)</option>
                  </select>
                </div>

                <div>
                  <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>
                    Composer Border Curve
                  </label>
                  <select
                    className="m3-input"
                    style={{ height: 34, padding: '4px 10px', fontSize: 12.5 }}
                    value={settings.composerCurve || 'antigravity'}
                    onChange={(e) =>
                      onUpdateSettings({ composerCurve: e.target.value as 'crisp' | 'antigravity' | 'expressive' })
                    }
                  >
                    <option value="crisp">Crisp (12px)</option>
                    <option value="antigravity">Antigravity (18px)</option>
                    <option value="expressive">Expressive Pill (26px)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {(tab === 'accounts' || q) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
              {PROVIDERS.filter(
                (p) => !q || p.name.toLowerCase().includes(q) || p.benefit.toLowerCase().includes(q)
              ).map((p) => (
                <div key={p.id} className="m3-card" style={{ padding: 14 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginBottom: 6
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13.5 }}>
                      <KeyRound size={15} color="var(--md-sys-color-primary)" />
                      {p.name}
                    </div>
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                      onClick={() => window.gravityAPI.openExternal(p.url)}
                    >
                      Get Free Key <ExternalLink size={12} />
                    </button>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 10 }}>
                    {p.benefit}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      type="password"
                      className="m3-input"
                      placeholder={p.placeholder}
                      value={keys[p.id] || ''}
                      onChange={(e) => setKeys((prev) => ({ ...prev, [p.id]: e.target.value }))}
                    />
                    <button
                      className="m3-btn m3-btn-filled"
                      disabled={saving[p.id] || !(keys[p.id] || '').trim()}
                      onClick={() => handleSave(p.id)}
                    >
                      {saving[p.id] ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                  {savedMsg[p.id] && (
                    <div style={{ fontSize: 12, marginTop: 6, color: 'var(--md-sys-color-tertiary)' }}>
                      {savedMsg[p.id]}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {(tab === 'backup' || q) && (
            <div className="m3-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>Export, Restore &amp; Storage Location</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="m3-btn m3-btn-filled" onClick={handleExportSettings}>
                  <Download size={14} /> Export Settings JSON
                </button>
                <button className="m3-btn m3-btn-outlined" onClick={() => window.gravityAPI.openDataDir()}>
                  <FolderOpen size={14} /> Open App Data Folder
                </button>
              </div>
              <div>
                <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 4 }}>
                  Import Settings JSON
                </label>
                <textarea
                  className="m3-textarea"
                  rows={4}
                  style={{ fontFamily: 'var(--md-font-mono)', fontSize: 11.5 }}
                  placeholder="Paste exported JSON here to restore..."
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                />
                <button
                  className="m3-btn m3-btn-tonal"
                  style={{ marginTop: 8 }}
                  disabled={!importJson.trim()}
                  onClick={handleImportSettings}
                >
                  <Upload size={13} /> Restore from JSON
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
