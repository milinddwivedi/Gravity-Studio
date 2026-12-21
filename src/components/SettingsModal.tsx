import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  KeyRound,
  Palette,
  Search,
  Server,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  Users,
  X
} from 'lucide-react';
import type { EngineStatus, GeminiVaultState, ModelInfo, OrchestrationModels, StudioSettings } from '../types';
import { AppearanceSettingsTab } from './AppearanceSettingsTab';

export type SettingsTabId = 'appearance' | 'team' | 'workflow' | 'accounts' | 'backup';

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTabId;
  resolvedTheme?: 'light' | 'dark';
  onClose: () => void;
  status: EngineStatus;
  onKeyConnected: () => void;
  models: ModelInfo[];
  selectedModelKey: string;
  orchestrationModels: OrchestrationModels;
  onUpdateOrchestrationModels: (next: OrchestrationModels) => void;
  settings?: StudioSettings;
  onUpdateSettings?: (patch: Partial<StudioSettings>) => void;
  onStateImported?: (nextState: any) => void;
  onNotify?: (msg: string) => void;
  geminiVault?: GeminiVaultState | null;
  switchingGeminiKey?: boolean;
  onAddGeminiKey?: (payload: {
    key: string;
    label?: string;
    tier: 'free' | 'paid';
    activateNow?: boolean;
  }) => Promise<void>;
  onActivateGeminiKey?: (keyId: string) => Promise<void>;
  onRemoveGeminiKey?: (keyId: string) => Promise<void>;
  onUpdateGeminiPolicy?: (patch: {
    paidAutoFallback?: boolean;
    alwaysResetToFreeOnLaunch?: boolean;
  }) => Promise<void>;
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
  initialTab,
  resolvedTheme = 'light',
  onClose,
  status,
  onKeyConnected,
  models,
  selectedModelKey,
  orchestrationModels,
  onUpdateOrchestrationModels,
  settings,
  onUpdateSettings,
  onStateImported,
  onNotify,
  geminiVault,
  switchingGeminiKey = false,
  onAddGeminiKey,
  onActivateGeminiKey,
  onRemoveGeminiKey,
  onUpdateGeminiPolicy
}) => {
  const [tab, setTab] = useState<SettingsTabId>(initialTab || 'appearance');
  const [search, setSearch] = useState('');
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [savedMsg, setSavedMsg] = useState<Record<string, string>>({});
  const [importJson, setImportJson] = useState('');
  const [newGeminiKey, setNewGeminiKey] = useState('');
  const [newGeminiLabel, setNewGeminiLabel] = useState('');
  const [newGeminiTier, setNewGeminiTier] = useState<'free' | 'paid'>('free');
  const [geminiSaving, setGeminiSaving] = useState(false);
  const [geminiMsg, setGeminiMsg] = useState<string | null>(null);
  const [providerKeyStatus, setProviderKeyStatus] = useState<{ openrouter?: boolean; groq?: boolean; google?: boolean }>({});

  useEffect(() => {
    if (open) {
      setTab(initialTab || 'appearance');
    }
    if (open && window.gravityAPI.getProviderKeyStatus) {
      window.gravityAPI
        .getProviderKeyStatus()
        .then((res: any) => {
          if (res) setProviderKeyStatus(res);
        })
        .catch(() => {});
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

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
      setProviderKeyStatus((prev) => ({ ...prev, [providerId]: true }));
      setSavedMsg((prev) => ({ ...prev, [providerId]: 'Saved to Windows profile & engine restarted.' }));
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
    { key: 'visual', label: 'Visual / Browser QA', hint: 'Inspects UI screenshots & web pages' },
    { key: 'researcher', label: 'Codebase Researcher (Max Team)', hint: 'Explores project files in parallel during deep runs' }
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
              Settings
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              Customize appearance, specialist AI models, workflow preferences, cloud keys, and backups.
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
                { id: 'appearance', label: 'Appearance', Icon: Palette },
                { id: 'team', label: 'Models & Team', Icon: Users },
                { id: 'workflow', label: 'Workflow & Chat', Icon: Sliders },
                { id: 'accounts', label: 'Cloud Keys', Icon: KeyRound },
                { id: 'backup', label: 'Data & Backup', Icon: Download }
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                data-testid={`settings-tab-${id}`}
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
          {(tab === 'appearance' || q) && settings && onUpdateSettings && (
            <AppearanceSettingsTab
              settings={settings}
              resolvedTheme={resolvedTheme}
              onUpdateSettings={onUpdateSettings}
              searchQuery={q}
              onNotify={onNotify}
            />
          )}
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
                      : status.engine.error
                        ? `Error: ${status.engine.error}`
                        : 'Starting up...'}
                  </div>
                </div>

                <div className="m3-card" style={{ padding: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}>
                    <CheckCircle2
                      size={16}
                      color={status.ollama.ok ? 'var(--md-sys-color-tertiary)' : 'var(--md-sys-color-error)'}
                    />
                    Local Models (Ollama)
                  </div>
                  <div style={{ fontSize: 12, marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {status.ollama.ok
                      ? status.ollama.models.length > 0
                        ? `Ready (${status.ollama.models.join(', ')})`
                        : 'Running (no models installed)'
                      : 'Not reachable on localhost:11434'}
                  </div>
                </div>
              </div>

              <div className="m3-card" style={{ padding: 14, marginBottom: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14 }}>
                    <Users size={16} color="var(--md-sys-color-primary)" />
                    Workflow Model Assignments
                  </div>
                  {selectedModelKey && selectedModelKey !== 'gravity/auto' && (
                    <button
                      type="button"
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                      onClick={() => {
                        onUpdateSettings?.({ builderFollowsChatModel: true });
                        onUpdateOrchestrationModels({
                          planner: selectedModelKey,
                          builder: selectedModelKey,
                          reviewer: selectedModelKey,
                          visual: selectedModelKey,
                          researcher: selectedModelKey
                        });
                        onNotify?.('Matched all workflow roles to your active chat model.');
                      }}
                    >
                      Match All to Chat Model
                    </button>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 12 }}>
                  Fast uses the model selected in the chat composer. Plan &amp; Build and Max Team use these role assignments. The Build role follows your chat model by default; you can give it a separate model below.
                </div>
                {onUpdateSettings && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 12 }}>
                    <input
                      type="checkbox"
                      checked={settings?.builderFollowsChatModel !== false}
                      onChange={(e) => onUpdateSettings({ builderFollowsChatModel: e.target.checked })}
                    />
                    <span>
                      Build follows the chat model
                      <span style={{ display: 'block', color: 'var(--md-sys-color-on-surface-variant)', marginTop: 2 }}>
                        Current chat model: {models.find((m) => m.key === selectedModelKey)?.name || selectedModelKey}
                      </span>
                    </span>
                  </label>
                )}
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
                          value={
                            r.key === 'builder' && settings?.builderFollowsChatModel !== false
                              ? '__follow-chat-model__'
                              : orchestrationModels[r.key]
                          }
                          onChange={(e) => {
                            if (r.key === 'builder') {
                              if (e.target.value === '__follow-chat-model__') {
                                onUpdateSettings?.({ builderFollowsChatModel: true });
                                return;
                              }
                              onUpdateSettings?.({ builderFollowsChatModel: false });
                            }
                            onUpdateOrchestrationModels({
                              ...orchestrationModels,
                              [r.key]: e.target.value
                            });
                          }}
                        >
                          {r.key === 'builder' && (
                            <option value="__follow-chat-model__">
                              Follow chat model ({models.find((m) => m.key === selectedModelKey)?.name || selectedModelKey})
                            </option>
                          )}
                          {orchestrationModels[r.key] &&
                            !models.some((m) => m.key === orchestrationModels[r.key]) && (
                              <option value={orchestrationModels[r.key]}>
                                {orchestrationModels[r.key]} (unavailable)
                              </option>
                            )}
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
              {(!q || 'google gemini api keys free paid tier'.includes(q)) && (
                <div data-testid="gemini-keys-manager" className="m3-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <KeyRound size={15} color="var(--md-sys-color-primary)" />
                      <span style={{ fontWeight: 600, fontSize: 13.5 }}>Google Gemini API Keys (Free First · Paid Protected)</span>
                      {geminiVault?.activeTier && (
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: '2px 8px',
                            borderRadius: 9999,
                            background: geminiVault.activeTier === 'paid' ? 'var(--ag-status-warn-bg)' : 'var(--ag-status-ok-bg)',
                            color: geminiVault.activeTier === 'paid' ? 'var(--ag-status-warn-fg)' : 'var(--ag-status-ok-fg)',
                            border: `1px solid ${geminiVault.activeTier === 'paid' ? 'var(--ag-status-warn-border)' : 'var(--ag-status-ok-border)'}`
                          }}
                        >
                          {geminiVault.activeTier === 'paid' ? 'PAID ACTIVE' : 'FREE ACTIVE'}
                        </span>
                      )}
                    </div>
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                      onClick={() => window.gravityAPI.openExternal('https://aistudio.google.com/apikey')}
                    >
                      Get Gemini Key <ExternalLink size={12} />
                    </button>
                  </div>

                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    Free-tier keys always run first. Save your Paid key once below — it stays locked out of automatic rotation unless you click <strong>Use Now</strong>.
                  </div>

                  {/* Saved Keys List (Free first, Paid last) */}
                  {(geminiVault?.keys || []).length > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {(geminiVault?.keys || []).map((k) => {
                        const isCooling = Boolean(k.cooldownUntil && k.cooldownUntil > Date.now());
                        return (
                          <div
                            key={k.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              padding: '8px 10px',
                              borderRadius: 10,
                              border: k.isActive
                                ? '1px solid var(--md-sys-color-primary)'
                                : '1px solid var(--md-sys-color-outline-variant)',
                              background: k.isActive
                                ? 'var(--md-sys-color-surface-container)'
                                : 'var(--md-sys-color-surface-container-low)'
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: '2px 7px',
                                  borderRadius: 9999,
                                  flexShrink: 0,
                                  background: k.tier === 'paid' ? 'var(--ag-status-warn-bg)' : 'var(--ag-status-ok-bg)',
                                  color: k.tier === 'paid' ? 'var(--ag-status-warn-fg)' : 'var(--ag-status-ok-fg)',
                                  border: `1px solid ${k.tier === 'paid' ? 'var(--ag-status-warn-border)' : 'var(--ag-status-ok-border)'}`
                                }}
                              >
                                {k.tier === 'paid' ? 'PAID' : 'FREE'}
                              </span>
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  {k.label}
                                </div>
                                <div style={{ fontSize: 11, fontFamily: 'var(--md-font-mono)', color: 'var(--md-sys-color-on-surface-variant)' }}>
                                  {k.maskedKey}{isCooling ? ' · cooling down (limit hit)' : ''}
                                </div>
                              </div>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              {k.isActive ? (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    fontSize: 11,
                                    fontWeight: 600,
                                    color: 'var(--md-sys-color-primary)',
                                    padding: '0 6px'
                                  }}
                                >
                                  <CheckCircle2 size={13} /> Active
                                </span>
                              ) : (
                                <button
                                  className="m3-btn m3-btn-tonal"
                                  style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                                  disabled={switchingGeminiKey}
                                  onClick={() => onActivateGeminiKey?.(k.id)}
                                >
                                  {switchingGeminiKey ? 'Applying...' : 'Use Now'}
                                </button>
                              )}
                              <button
                                className="m3-icon-btn"
                                style={{ width: 26, height: 26, color: 'var(--md-sys-color-error)' }}
                                title="Remove saved key"
                                disabled={switchingGeminiKey}
                                onClick={() => onRemoveGeminiKey?.(k.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Quick-Add New Free or Paid Key */}
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 12,
                      background: 'var(--md-sys-color-surface-container-low)',
                      border: '1px solid var(--md-sys-color-outline-variant)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8
                    }}
                  >
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        type="button"
                        className={`m3-chip ${newGeminiTier === 'free' ? 'active' : ''}`}
                        style={{ flex: 1, height: 29, justifyContent: 'center', fontSize: 11.5 }}
                        onClick={() => setNewGeminiTier('free')}
                      >
                        Free Tier (Used First)
                      </button>
                      <button
                        type="button"
                        className={`m3-chip ${newGeminiTier === 'paid' ? 'active' : ''}`}
                        style={{ flex: 1, height: 29, justifyContent: 'center', fontSize: 11.5 }}
                        onClick={() => setNewGeminiTier('paid')}
                      >
                        Paid Tier (Used Last)
                      </button>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.6fr', gap: 8 }}>
                      <input
                        className="m3-input"
                        placeholder={newGeminiTier === 'paid' ? 'Label (e.g. Gemini Paid)' : 'Label (e.g. Free Key #2)'}
                        value={newGeminiLabel}
                        onChange={(e) => setNewGeminiLabel(e.target.value)}
                      />
                      <input
                        type="password"
                        className="m3-input"
                        placeholder="Paste AIza... Gemini API key"
                        value={newGeminiKey}
                        onChange={(e) => setNewGeminiKey(e.target.value)}
                      />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        className="m3-btn m3-btn-outlined"
                        style={{ height: 32, fontSize: 12 }}
                        disabled={geminiSaving || newGeminiKey.trim().length < 10}
                        onClick={async () => {
                          if (!onAddGeminiKey) return;
                          setGeminiSaving(true);
                          setGeminiMsg(null);
                          try {
                            await onAddGeminiKey({
                              key: newGeminiKey.trim(),
                              label: newGeminiLabel.trim() || undefined,
                              tier: newGeminiTier,
                              activateNow: false
                            });
                            setNewGeminiKey('');
                            setNewGeminiLabel('');
                            setGeminiMsg(
                              newGeminiTier === 'paid'
                                ? 'Saved Paid key safely on standby — active Free key remains first.'
                                : 'Saved Free key cleanly!'
                            );
                          } catch (err: any) {
                            setGeminiMsg(`Could not save: ${err?.message || 'Unknown error'}`);
                          } finally {
                            setGeminiSaving(false);
                          }
                        }}
                      >
                        Save Key
                      </button>
                      <button
                        className="m3-btn m3-btn-filled"
                        style={{ height: 32, fontSize: 12 }}
                        disabled={geminiSaving || newGeminiKey.trim().length < 10}
                        onClick={async () => {
                          if (!onAddGeminiKey) return;
                          setGeminiSaving(true);
                          setGeminiMsg(null);
                          try {
                            await onAddGeminiKey({
                              key: newGeminiKey.trim(),
                              label: newGeminiLabel.trim() || undefined,
                              tier: newGeminiTier,
                              activateNow: true
                            });
                            setNewGeminiKey('');
                            setNewGeminiLabel('');
                            setGeminiMsg(
                              newGeminiTier === 'paid'
                                ? 'Paid Gemini key saved & activated. Paid-tier models require active billing in Google AI Studio.'
                                : 'Free Gemini key saved & activated!'
                            );
                          } catch (err: any) {
                            setGeminiMsg(`Could not save: ${err?.message || 'Unknown error'}`);
                          } finally {
                            setGeminiSaving(false);
                          }
                        }}
                      >
                        {geminiSaving
                          ? 'Applying...'
                          : newGeminiTier === 'paid'
                            ? 'Save & Use Paid Now'
                            : 'Save & Use Now'}
                      </button>
                    </div>
                  </div>

                  {/* Billing Protection Toggles */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, gap: 10 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <ShieldCheck size={13} color="var(--md-sys-color-primary)" />
                        Always reset to Free key when Gravity Studio opens
                      </span>
                      <input
                        type="checkbox"
                        checked={geminiVault?.alwaysResetToFreeOnLaunch ?? true}
                        onChange={(e) => onUpdateGeminiPolicy?.({ alwaysResetToFreeOnLaunch: e.target.checked })}
                      />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, gap: 10 }}>
                      <span>Auto-use Paid key as last resort only after all Free keys &amp; free cloud fail</span>
                      <input
                        type="checkbox"
                        checked={geminiVault?.paidAutoFallback ?? false}
                        onChange={(e) => onUpdateGeminiPolicy?.({ paidAutoFallback: e.target.checked })}
                      />
                    </label>
                  </div>

                  {geminiMsg && (
                    <div style={{ fontSize: 12, color: 'var(--md-sys-color-tertiary)' }}>{geminiMsg}</div>
                  )}
                </div>
              )}

              {PROVIDERS.filter(
                (p) => p.id !== 'google' && (!q || p.name.toLowerCase().includes(q) || p.benefit.toLowerCase().includes(q))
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
                      {(providerKeyStatus as any)[p.id] && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: '2px 7px',
                            borderRadius: 9999,
                            background: 'var(--ag-status-ok-bg)',
                            color: 'var(--ag-status-ok-fg)',
                            border: '1px solid var(--ag-status-ok-border)'
                          }}
                        >
                          Key saved
                        </span>
                      )}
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
