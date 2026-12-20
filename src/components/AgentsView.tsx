import React, { useState } from 'react';
import { Bot, Check, Code2, Globe, Layers, Lightbulb, Palette, Plus, Sparkles, Trash2 } from 'lucide-react';
import type { CustomAgent, ModelInfo } from '../types';

interface AgentsViewProps {
  agents: CustomAgent[];
  activeAgentId: string;
  models: ModelInfo[];
  onSelectAgent: (agent: CustomAgent) => void;
  onSaveAgents: (next: CustomAgent[]) => void;
}

const ICON_MAP: Record<string, React.FC<{ size?: number }>> = {
  code: Code2,
  layers: Layers,
  globe: Globe,
  palette: Palette,
  lightbulb: Lightbulb,
  sparkles: Sparkles,
  bot: Bot
};

export const AgentsView: React.FC<AgentsViewProps> = ({
  agents,
  activeAgentId,
  models,
  onSelectAgent,
  onSaveAgents
}) => {
  const [editing, setEditing] = useState<CustomAgent | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const startCreate = () => {
    setEditing({
      id: 'agent-' + Date.now(),
      name: 'New Specialist Agent',
      tagline: 'Describe what this helper focuses on.',
      icon: 'bot',
      recommendedModel: 'opencode/deepseek-v4.1-flash-free',
      systemPrompt: 'You are a helpful specialist assistant. Explain clearly and keep code clean.'
    });
  };

  const handleSave = () => {
    if (!editing || !editing.name.trim()) return;
    const exists = agents.some((a) => a.id === editing.id);
    const next = exists
      ? agents.map((a) => (a.id === editing.id ? editing : a))
      : [...agents, editing];
    onSaveAgents(next);
    setEditing(null);
  };

  const handleDelete = (id: string) => {
    if (agents.length <= 1) return;
    if (confirmDeleteId !== id) {
      setConfirmDeleteId(id);
      setTimeout(() => setConfirmDeleteId((cur) => (cur === id ? null : cur)), 3500);
      return;
    }
    setConfirmDeleteId(null);
    onSaveAgents(agents.filter((a) => a.id !== id));
  };

  return (
    <main className="center-stage" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 18,
          gap: 12
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 22, margin: '0 0 4px' }}>
            AI Agents Studio
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Pick a specialist for your task — or create your own custom AI teammate.
          </div>
        </div>
        <button className="m3-btn m3-btn-filled" onClick={startCreate}>
          <Plus size={16} />
          Create Custom Agent
        </button>
      </div>

      {editing && (
        <div className="m3-card" style={{ padding: 18, marginBottom: 20 }}>
          <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 12 }}>Configure Agent</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Agent Name</label>
              <input
                className="m3-input"
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>Model for delegated tasks</label>
              <select
                className="m3-input"
                value={editing.recommendedModel}
                onChange={(e) => setEditing({ ...editing, recommendedModel: e.target.value })}
              >
                {editing.recommendedModel &&
                  !models.some((m) => m.key === editing.recommendedModel) && (
                    <option value={editing.recommendedModel}>
                      {editing.recommendedModel} (unavailable)
                    </option>
                  )}
                {models.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.name}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 4 }}>
                Choosing this agent keeps your chat model unchanged. This model is used when the agent runs a separate delegated task.
              </div>
            </div>
          </div>
          <div style={{ marginBottom: 10 }}>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Short Description</label>
            <input
              className="m3-input"
              value={editing.tagline}
              onChange={(e) => setEditing({ ...editing, tagline: e.target.value })}
            />
          </div>
          <div style={{ marginBottom: 12 }}>
            <label style={{ fontSize: 12, fontWeight: 600 }}>Agent Instructions</label>
            <textarea
              className="m3-textarea"
              rows={4}
              value={editing.systemPrompt}
              onChange={(e) => setEditing({ ...editing, systemPrompt: e.target.value })}
            />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="m3-btn m3-btn-filled" onClick={handleSave}>
              Save Agent
            </button>
            <button className="m3-btn m3-btn-outlined" onClick={() => setEditing(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(235px, 1fr))',
          gap: 12
        }}
      >
        <div
          className="m3-card"
          style={{
            padding: 16,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            gap: 12,
            border:
              activeAgentId === 'auto'
                ? '2px solid var(--md-sys-color-primary)'
                : '1px solid var(--md-sys-color-outline-variant)',
            background:
              activeAgentId === 'auto'
                ? 'var(--md-sys-color-surface-container-low)'
                : 'var(--md-sys-color-surface-container-lowest)'
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                  background: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Sparkles size={19} />
              </div>
              <span
                style={{
                  fontSize: 10.5,
                  padding: '2px 8px',
                  borderRadius: 9999,
                  background: 'var(--md-sys-color-tertiary-container)',
                  color: 'var(--md-sys-color-on-tertiary-container)',
                  fontWeight: 600
                }}
              >
                Recommended
              </span>
            </div>
            <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 4 }}>Auto (Smart Router)</div>
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.45 }}>
              Just like Antigravity — automatically selects Browser QA, UI Designer, Reviewer, Researcher, or Coder for every prompt.
            </div>
          </div>

          <button
            className={`m3-btn ${activeAgentId === 'auto' ? 'm3-btn-tonal' : 'm3-btn-filled'}`}
            onClick={() =>
              onSelectAgent({
                id: 'auto',
                name: 'Auto (Smart Router)',
                tagline: 'Automatically picks the best specialist for each prompt.',
                icon: 'sparkles',
                recommendedModel: 'opencode/deepseek-v4.1-flash-free',
                systemPrompt: ''
              })
            }
          >
            {activeAgentId === 'auto' ? (
              <>
                <Check size={14} /> Active in Chat
              </>
            ) : (
              'Enable Auto Router'
            )}
          </button>
        </div>

        {agents.map((ag) => {
          const IconComp = ICON_MAP[ag.icon] || Bot;
          const isActive = ag.id === activeAgentId;
          return (
            <div
              key={ag.id}
              className="m3-card"
              style={{
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 12,
                border: isActive
                  ? '2px solid var(--md-sys-color-primary)'
                  : '1px solid var(--md-sys-color-outline-variant)',
                background: isActive
                  ? 'var(--md-sys-color-surface-container-low)'
                  : 'var(--md-sys-color-surface-container-lowest)'
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 12,
                      background: 'var(--md-sys-color-primary-container)',
                      color: 'var(--md-sys-color-on-primary-container)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <IconComp size={19} />
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className="m3-btn m3-btn-text"
                      style={{ height: 28, padding: '0 8px', fontSize: 12 }}
                      onClick={() => setEditing(ag)}
                    >
                      Edit
                    </button>
                    {agents.length > 1 && (
                      <button
                        className={confirmDeleteId === ag.id ? 'm3-btn m3-btn-tonal' : 'm3-icon-btn'}
                        style={
                          confirmDeleteId === ag.id
                            ? { height: 28, padding: '0 8px', fontSize: 11, color: 'var(--md-sys-color-error)' }
                            : { width: 28, height: 28 }
                        }
                        title={confirmDeleteId === ag.id ? 'Click again to delete agent' : 'Delete agent'}
                        onClick={() => handleDelete(ag.id)}
                      >
                        {confirmDeleteId === ag.id ? 'Confirm?' : <Trash2 size={14} />}
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 4 }}>{ag.name}</div>
                <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.45 }}>
                  {ag.tagline}
                </div>
              </div>

              <button
                className={`m3-btn ${isActive ? 'm3-btn-tonal' : 'm3-btn-filled'}`}
                onClick={() => onSelectAgent(ag)}
              >
                {isActive ? (
                  <>
                    <Check size={14} /> Active in Chat
                  </>
                ) : (
                  'Use This Agent'
                )}
              </button>
            </div>
          );
        })}
      </div>
    </main>
  );
};
