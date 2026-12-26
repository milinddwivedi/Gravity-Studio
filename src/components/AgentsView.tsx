import React, { useEffect, useState } from 'react';
import {
  Bot,
  Bug,
  Check,
  Cloud,
  Code2,
  FileText,
  Globe,
  HelpCircle,
  Layers,
  Lightbulb,
  Palette,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import type { CustomAgent, ModelInfo, ProjectItem, SideAgentRecord, SwarmRecord } from '../types';
import { MissionControlSection } from './MissionControlSection';

interface AgentsViewProps {
  agents: CustomAgent[];
  activeAgentId: string;
  models: ModelInfo[];
  projects?: ProjectItem[];
  activeProjectDir?: string;
  swarms?: SwarmRecord[];
  sideAgents?: SideAgentRecord[];
  onJumpToSession?: (sessionID: string, projectDir?: string) => void;
  onStopRun?: (runId: string) => void;
  onStopSwarm?: (swarmId: string) => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
  onSelectAgent: (agent: CustomAgent) => void;
  onSaveAgents: (next: CustomAgent[]) => void;
}

const ICON_MAP: Record<string, React.FC<{ size?: number }>> = {
  code: Code2,
  bug: Bug,
  cloud: Cloud,
  'file-text': FileText,
  layers: Layers,
  shield: Shield,
  globe: Globe,
  search: Search,
  palette: Palette,
  help: HelpCircle,
  zap: Zap,
  lightbulb: Lightbulb,
  sparkles: Sparkles,
  bot: Bot
};

export const AgentsView: React.FC<AgentsViewProps> = ({
  agents,
  activeAgentId,
  models,
  projects = [],
  activeProjectDir = '',
  swarms = [],
  sideAgents = [],
  onJumpToSession,
  onStopRun,
  onStopSwarm,
  onNotify = () => {},
  onSelectAgent,
  onSaveAgents
}) => {
  const [sectionTab, setSectionTab] = useState<'mission-control' | 'specialists' | 'schedules'>('specialists');
  const [editing, setEditing] = useState<CustomAgent | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEditing(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  const startCreate = () => {
    setEditing({
      id: 'agent-' + Date.now(),
      name: 'New Specialist Agent',
      tagline: 'Describe what this helper focuses on.',
      icon: 'bot',
      recommendedModel: 'auto',
      systemPrompt: 'You are a helpful specialist assistant. Explain clearly and keep code clean.'
    });
  };

  const handleSave = () => {
    if (!editing || !editing.name.trim()) return;
    const cleanWhen = String(editing.whenToUse || '').trim();
    const cleanNot = String(editing.notFor || '').trim();
    const sanitized: CustomAgent = {
      ...editing,
      name: editing.name.trim(),
      tagline: editing.tagline.trim(),
      ...(cleanWhen ? { whenToUse: cleanWhen } : { whenToUse: undefined }),
      ...(cleanNot ? { notFor: cleanNot } : { notFor: undefined })
    };
    const exists = agents.some((a) => a.id === sanitized.id);
    const next = exists
      ? agents.map((a) => (a.id === sanitized.id ? sanitized : a))
      : [...agents, sanitized];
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
      <div style={{ display: 'flex', gap: 6, marginBottom: 14, flexWrap: 'wrap' }}>
        <button
          data-testid="agents-tab-mission"
          className={`m3-chip ${sectionTab === 'mission-control' ? 'active' : ''}`}
          onClick={() => setSectionTab('mission-control')}
        >
          Mission Control
        </button>
        <button
          data-testid="agents-tab-specialists"
          className={`m3-chip ${sectionTab === 'specialists' ? 'active' : ''}`}
          onClick={() => setSectionTab('specialists')}
        >
          Specialists ({agents.length})
        </button>
        <button
          data-testid="agents-tab-schedules"
          className={`m3-chip ${sectionTab === 'schedules' ? 'active' : ''}`}
          onClick={() => setSectionTab('schedules')}
        >
          Scheduled Tasks
        </button>
      </div>

      {sectionTab !== 'specialists' ? (
        <MissionControlSection
          mode={sectionTab}
          projects={projects}
          activeProjectDir={activeProjectDir}
          swarms={swarms}
          sideAgents={sideAgents}
          onJumpToSession={(sid, pd) => onJumpToSession?.(sid, pd)}
          onStopRun={onStopRun}
          onStopSwarm={onStopSwarm}
          onNotify={onNotify}
        />
      ) : (
      <>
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
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 21, margin: '0 0 3px' }}>
            AI Agents
          </h2>
          <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Leave <strong>Auto</strong> on and Gravity Studio picks the right specialist for every message automatically.
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {agents.length > 6 && (
            <div style={{ position: 'relative', width: 200 }}>
              <Search
                size={13}
                style={{
                  position: 'absolute',
                  left: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--md-sys-color-on-surface-variant)'
                }}
              />
              <input
                className="m3-input"
                style={{ height: 32, paddingLeft: 29, paddingRight: search ? 26 : 10, borderRadius: 9999, fontSize: 12 }}
                placeholder="Filter agents..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  className="m3-icon-btn"
                  style={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', width: 20, height: 20 }}
                  onClick={() => setSearch('')}
                  aria-label="Clear filter"
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )}
          <button className="m3-btn m3-btn-filled" style={{ height: 34, fontSize: 12.5 }} onClick={startCreate}>
            <Plus size={15} />
            Create Agent
          </button>
        </div>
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
                value={editing.recommendedModel || 'auto'}
                onChange={(e) => setEditing({ ...editing, recommendedModel: e.target.value })}
              >
                <option value="auto">Follow Active Chat Model (Recommended)</option>
                {editing.recommendedModel &&
                  editing.recommendedModel !== 'auto' &&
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
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>
                Auto-pick when user asks about (optional)
              </label>
              <input
                className="m3-input"
                placeholder="e.g. microphone, whisper, audio latency"
                value={editing.whenToUse || ''}
                onChange={(e) => setEditing({ ...editing, whenToUse: e.target.value })}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600 }}>
                Don&apos;t auto-pick for (optional)
              </label>
              <input
                className="m3-input"
                placeholder="e.g. CSS styling, Vercel deploys"
                value={editing.notFor || ''}
                onChange={(e) => setEditing({ ...editing, notFor: e.target.value })}
              />
            </div>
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

      {/* Full-width Auto (Smart Router) Hero Card */}
      <div
        className="m3-card"
        style={{
          padding: '14px 16px',
          marginBottom: 14,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          flexWrap: 'wrap',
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
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 240 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: 'var(--md-sys-color-primary-container)',
              color: 'var(--md-sys-color-on-primary-container)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0
            }}
          >
            <Sparkles size={20} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 2, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, fontSize: 15 }}>Auto (Smart Router)</span>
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
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.4 }}>
              Evaluates all {agents.length} specialists (including custom and newly added agents) on every message using intent, domain match, and boundary rules so it picks the best fit automatically.
            </div>
          </div>
        </div>

        <button
          className={`m3-btn ${activeAgentId === 'auto' ? 'm3-btn-tonal' : 'm3-btn-filled'}`}
          style={{ height: 34, fontSize: 12.5, flexShrink: 0 }}
          onClick={() =>
            onSelectAgent({
              id: 'auto',
              name: 'Auto (Smart Router)',
              tagline: 'Automatically picks the best specialist for each prompt.',
              icon: 'sparkles',
              recommendedModel: 'auto',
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

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))',
          gap: 10
        }}
      >
        {agents
          .filter((ag) => {
            const q = search.trim().toLowerCase();
            if (!q) return true;
            return (
              ag.name.toLowerCase().includes(q) ||
              ag.tagline.toLowerCase().includes(q) ||
              (ag.whenToUse || '').toLowerCase().includes(q) ||
              ag.id.toLowerCase().includes(q)
            );
          })
          .map((ag) => {
          const IconComp = ICON_MAP[ag.icon] || Bot;
          const isActive = ag.id === activeAgentId;
          return (
            <div
              key={ag.id}
              className="m3-card"
              style={{
                padding: 13,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 10,
                border: isActive
                  ? '2px solid var(--md-sys-color-primary)'
                  : '1px solid var(--md-sys-color-outline-variant)',
                background: isActive
                  ? 'var(--md-sys-color-surface-container-low)'
                  : 'var(--md-sys-color-surface-container-lowest)'
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 7 }}>
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      background: 'var(--md-sys-color-primary-container)',
                      color: 'var(--md-sys-color-on-primary-container)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <IconComp size={17} />
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <button
                      className="m3-btn m3-btn-text"
                      style={{ height: 24, padding: '0 6px', fontSize: 11.5 }}
                      onClick={() => setEditing(ag)}
                    >
                      Edit
                    </button>
                    {agents.length > 1 && (
                      <button
                        className={confirmDeleteId === ag.id ? 'm3-btn m3-btn-tonal' : 'm3-icon-btn'}
                        style={
                          confirmDeleteId === ag.id
                            ? { height: 24, padding: '0 6px', fontSize: 10.5, color: 'var(--md-sys-color-error)' }
                            : { width: 24, height: 24 }
                        }
                        title={confirmDeleteId === ag.id ? 'Click again to delete agent' : 'Delete agent'}
                        onClick={() => handleDelete(ag.id)}
                      >
                        {confirmDeleteId === ag.id ? 'Confirm?' : <Trash2 size={12} />}
                      </button>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, fontSize: 13.5 }}>{ag.name}</span>
                  {activeAgentId === 'auto' && (
                    <span
                      style={{
                        fontSize: 9.5,
                        padding: '1px 6px',
                        borderRadius: 9999,
                        background: 'var(--md-sys-color-surface-container)',
                        color: 'var(--md-sys-color-on-surface-variant)',
                        fontWeight: 500
                      }}
                    >
                      Auto-routed
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.4 }}>
                  {ag.tagline}
                </div>
              </div>

              <button
                className={`m3-btn ${isActive ? 'm3-btn-tonal' : 'm3-btn-outlined'}`}
                style={{ height: 30, fontSize: 12 }}
                onClick={() => onSelectAgent(ag)}
              >
                {isActive ? (
                  <>
                    <Check size={13} /> Active in Chat
                  </>
                ) : (
                  'Pin in Chat'
                )}
              </button>
            </div>
          );
        })}
      </div>
      </>
      )}
    </main>
  );
};
