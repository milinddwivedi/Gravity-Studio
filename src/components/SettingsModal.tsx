import React, { useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Server, Users, X } from 'lucide-react';
import type { EngineStatus, ModelInfo, OrchestrationModels } from '../types';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  status: EngineStatus;
  onKeyConnected: () => void;
  models: ModelInfo[];
  orchestrationModels: OrchestrationModels;
  onUpdateOrchestrationModels: (next: OrchestrationModels) => void;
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
  onUpdateOrchestrationModels
}) => {
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [savedMsg, setSavedMsg] = useState<Record<string, string>>({});

  if (!open) return null;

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

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: '18px 22px 14px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between'
          }}
        >
          <div>
            <div style={{ fontFamily: 'var(--md-font-display)', fontSize: 18, fontWeight: 600 }}>
              Accuracy Team &amp; Free Cloud Accounts
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              Customize which free model plays each specialist role, and connect optional backup keys.
            </div>
          </div>
          <button className="m3-icon-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px' }}>
          {/* Live Health Grid */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 10,
              marginBottom: 18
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

            <div className="m3-card" style={{ padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 13 }}>
                <CheckCircle2 size={16} color="var(--md-sys-color-primary)" />
                Built-In Tools
              </div>
              <div style={{ fontSize: 12, marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Context7 Docs · Playwright Browser Agent
              </div>
            </div>
          </div>

          {/* Multi-Model Specialist Roles */}
          <div className="m3-card" style={{ padding: 14, marginBottom: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, marginBottom: 4 }}>
              <Users size={16} color="var(--md-sys-color-primary)" />
              Multi-Model Accuracy Team (100% Free)
            </div>
            <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 12 }}>
              In <strong>Plan &amp; Build</strong> and <strong>Max Team</strong> modes, these models collaborate and cross-check each other for top accuracy.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {roles.map((r) => (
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

          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
            Optional Extra Free Cloud Accounts (No Credit Card Required)
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {PROVIDERS.map((p) => (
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
        </div>
      </div>
    </div>
  );
};
