import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  Send,
  Sparkles,
  XCircle
} from 'lucide-react';
import type { CustomAgent, SideAgentRecord } from '../types';

interface SideAgentsPanelProps {
  agents: CustomAgent[];
  sideAgents: SideAgentRecord[];
  onSpawnSideAgent: (agent: CustomAgent, taskText: string) => void;
  onMessageSideAgent: (sideAgentId: string, text: string) => void;
  onSendReportToChat: (record: SideAgentRecord) => void;
}

export const SideAgentsPanel: React.FC<SideAgentsPanelProps> = ({
  agents,
  sideAgents,
  onSpawnSideAgent,
  onMessageSideAgent,
  onSendReportToChat
}) => {
  const [selectedAgentId, setSelectedAgentId] = useState(
    agents.find((a) => a.id === 'codebase-researcher')?.id || agents[0]?.id || ''
  );
  const [taskText, setTaskText] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [followups, setFollowups] = useState<Record<string, string>>({});

  const selectedAgent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  const handleLaunch = () => {
    if (!selectedAgent || !taskText.trim()) return;
    onSpawnSideAgent(selectedAgent, taskText.trim());
    setTaskText('');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 14, gap: 12 }}>
      {/* Spawn Parallel Side Agent Box */}
      <div className="m3-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5, marginBottom: 6 }}>
          <Sparkles size={15} color="var(--md-sys-color-primary)" />
          Launch a Parallel Side Agent
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 8 }}>
          Runs in the background without blocking your main chat — just like Antigravity.
        </div>

        <select
          className="m3-input"
          style={{ height: 34, padding: '4px 10px', fontSize: 12.5, marginBottom: 8 }}
          value={selectedAgentId}
          onChange={(e) => setSelectedAgentId(e.target.value)}
        >
          {agents.map((ag) => (
            <option key={ag.id} value={ag.id}>
              {ag.name} ({ag.recommendedModel.split('/').pop()})
            </option>
          ))}
        </select>

        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="m3-input"
            style={{ height: 34, fontSize: 12.5, padding: '4px 12px' }}
            placeholder="Ask side agent to research, review, or audit..."
            value={taskText}
            onChange={(e) => setTaskText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleLaunch();
            }}
          />
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 34, padding: '0 12px', fontSize: 12.5 }}
            disabled={!taskText.trim()}
            onClick={handleLaunch}
          >
            <Plus size={14} /> Run
          </button>
        </div>
      </div>

      {/* Active & Past Side Agents */}
      <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Team Activity ({sideAgents.length})
      </div>

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {sideAgents.length === 0 ? (
          <div
            className="m3-card"
            style={{
              padding: 18,
              textAlign: 'center',
              fontSize: 12.5,
              color: 'var(--md-sys-color-on-surface-variant)',
              lineHeight: 1.55
            }}
          >
            <Bot size={26} style={{ marginBottom: 8, opacity: 0.7 }} />
            <div style={{ fontWeight: 600, color: 'var(--md-sys-color-on-surface)', marginBottom: 4 }}>
              No Side Agents Running Yet
            </div>
            Use <strong>Plan &amp; Build</strong> or <strong>Max Team</strong> mode in chat to
            automatically coordinate Planner, Builder, and Reviewer agents — or launch one above!
          </div>
        ) : (
          sideAgents.map((sa) => {
            const isOpen = Boolean(expanded[sa.id]);
            const followText = followups[sa.id] || '';
            return (
              <div key={sa.id} className="m3-card" style={{ padding: 12 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginBottom: 6
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    {sa.status === 'running' ? (
                      <Loader2 size={14} className="pulse-dot" color="var(--md-sys-color-primary)" />
                    ) : sa.status === 'error' ? (
                      <XCircle size={14} color="var(--md-sys-color-error)" />
                    ) : (
                      <CheckCircle2 size={14} color="var(--md-sys-color-tertiary)" />
                    )}
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{sa.agentName}</span>
                  </div>

                  <span
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 9999,
                      background: 'var(--md-sys-color-secondary-container)',
                      color: 'var(--md-sys-color-on-secondary-container)',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {sa.model.split('/').pop()}
                  </span>
                </div>

                <div
                  style={{
                    fontSize: 12,
                    color: 'var(--md-sys-color-on-surface-variant)',
                    marginBottom: 8
                  }}
                >
                  {sa.prompt}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    className="m3-chip"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={() => setExpanded((prev) => ({ ...prev, [sa.id]: !prev[sa.id] }))}
                  >
                    {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    {isOpen ? 'Hide Report' : 'View Report'}
                  </button>

                  {sa.status === 'done' && (
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 26, padding: '0 10px', fontSize: 11 }}
                      onClick={() => onSendReportToChat(sa)}
                    >
                      <Send size={11} /> Use in Main Chat
                    </button>
                  )}
                </div>

                {isOpen && (
                  <div style={{ marginTop: 10 }}>
                    <div
                      className="md-prose"
                      style={{
                        padding: 10,
                        borderRadius: 10,
                        background: 'var(--md-sys-color-surface-container)',
                        fontSize: 12.5,
                        maxHeight: 240,
                        overflowY: 'auto'
                      }}
                    >
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {sa.fullOutput || sa.summary}
                      </ReactMarkdown>
                    </div>

                    {sa.sessionID && sa.status !== 'running' && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                        <input
                          className="m3-input"
                          style={{ height: 30, fontSize: 12, padding: '4px 10px' }}
                          placeholder="Ask this side agent a follow-up..."
                          value={followText}
                          onChange={(e) =>
                            setFollowups((prev) => ({ ...prev, [sa.id]: e.target.value }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && followText.trim()) {
                              onMessageSideAgent(sa.id, followText.trim());
                              setFollowups((prev) => ({ ...prev, [sa.id]: '' }));
                            }
                          }}
                        />
                        <button
                          className="m3-btn m3-btn-filled"
                          style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                          disabled={!followText.trim()}
                          onClick={() => {
                            onMessageSideAgent(sa.id, followText.trim());
                            setFollowups((prev) => ({ ...prev, [sa.id]: '' }));
                          }}
                        >
                          Ask
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
