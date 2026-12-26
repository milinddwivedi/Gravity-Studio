import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  GitBranch,
  Loader2,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  XCircle
} from 'lucide-react';
import type { CustomAgent, SideAgentRecord, SwarmRecord, WorktreeInfo } from '../types';
import { SwarmBoardCard } from './SwarmBoardCard';

interface SideAgentsPanelProps {
  projectDir: string;
  agents: CustomAgent[];
  sideAgents: SideAgentRecord[];
  swarms?: SwarmRecord[];
  onMessageSwarm?: (swarmId: string, target: string, text: string) => void;
  onAddSwarmWorker?: (swarmId: string, payload: { name: string; role: string; brief: string; canEdit: boolean }) => void;
  onStopSwarmWorker?: (swarmId: string, workerName: string) => void;
  onStopSwarm?: (swarmId: string) => void;
  onSpawnSideAgent: (agent: CustomAgent, taskText: string, useWorktree?: boolean) => void;
  onMessageSideAgent: (sideAgentId: string, text: string) => void;
  onStopSideAgent?: (sideAgentId: string) => void;
  onClearSideAgents: () => void;
  onSendReportToChat: (record: SideAgentRecord) => void;
  onWorktreeApplied?: () => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

export const SideAgentsPanel: React.FC<SideAgentsPanelProps> = ({
  projectDir,
  agents,
  sideAgents,
  swarms = [],
  onMessageSwarm,
  onAddSwarmWorker,
  onStopSwarmWorker,
  onStopSwarm,
  onSpawnSideAgent,
  onMessageSideAgent,
  onStopSideAgent,
  onClearSideAgents,
  onSendReportToChat,
  onWorktreeApplied,
  onNotify
}) => {
  const [selectedAgentId, setSelectedAgentId] = useState(
    agents.find((a) => a.id === 'codebase-researcher')?.id || agents[0]?.id || ''
  );
  const [taskText, setTaskText] = useState('');
  const [useWorktree, setUseWorktree] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'running' | 'done' | 'error' | 'cancelled' | 'interrupted'>('all');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [followups, setFollowups] = useState<Record<string, string>>({});
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [showWorktrees, setShowWorktrees] = useState(false);
  const [showSpawnForm, setShowSpawnForm] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [worktreeDiff, setWorktreeDiff] = useState<{ name: string; text: string } | null>(null);
  const [applyingWtPath, setApplyingWtPath] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [copiedSaId, setCopiedSaId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const nonSideQuestionAgents = sideAgents.filter((sa) => (sa.role || '').toLowerCase() !== 'side question' && (sa.role || '').toLowerCase() !== 'side-question');
  const hasRunningSa = nonSideQuestionAgents.some((sa) => sa.status === 'running');
  useEffect(() => {
    if (!hasRunningSa) return;
    const t = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [hasRunningSa]);

  useEffect(() => {
    if (agents.length > 0 && !agents.some((a) => a.id === selectedAgentId)) {
      setSelectedAgentId(
        agents.find((a) => a.id === 'codebase-researcher')?.id || agents[0]?.id || ''
      );
    }
  }, [agents, selectedAgentId]);

  const selectedAgent = agents.find((a) => a.id === selectedAgentId) || agents[0];

  const loadWorktrees = async () => {
    if (!projectDir) {
      setWorktrees([]);
      return;
    }
    try {
      const list = await window.gravityAPI.listWorktrees(projectDir);
      setWorktrees(Array.isArray(list) ? list : []);
    } catch {
      setWorktrees([]);
    }
  };

  useEffect(() => {
    loadWorktrees();
  }, [projectDir, sideAgents.length, showWorktrees]);

  const handleLaunch = () => {
    if (!projectDir || !selectedAgent || !taskText.trim()) return;
    onSpawnSideAgent(selectedAgent, taskText.trim(), useWorktree);
    setTaskText('');
  };

  const filtered = nonSideQuestionAgents.filter((sa) => statusFilter === 'all' || sa.status === statusFilter);
  const gravityWorktrees = worktrees.filter((w) => w.isGravity);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 10, gap: 8, overflowY: 'auto' }}>
      {swarms.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Active Swarms ({swarms.length})
          </div>
          {swarms.slice(0, 3).map((sw) => (
            <SwarmBoardCard
              key={sw.id}
              swarm={sw}
              compact
              onMessageSwarm={onMessageSwarm}
              onAddWorker={onAddSwarmWorker}
              onStopWorker={onStopSwarmWorker}
              onStopSwarm={onStopSwarm}
            />
          ))}
        </div>
      )}
      {/* Spawn Background Helper Box (collapsed by default for clean UI) */}
      <div className="m3-card" style={{ padding: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: showSpawnForm ? 8 : 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
            <Sparkles size={14} color="var(--md-sys-color-primary)" />
            Background Helpers
          </div>
          <button
            type="button"
            className={`m3-chip ${showSpawnForm ? 'active' : ''}`}
            style={{ height: 24, fontSize: 11, padding: '0 9px', borderRadius: 9999 }}
            onClick={() => setShowSpawnForm((v) => !v)}
          >
            {showSpawnForm ? 'Close' : '+ New Helper'}
          </button>
        </div>

        {showSpawnForm && (
        <>
        <select
          className="m3-input"
          style={{ height: 30, padding: '2px 9px', fontSize: 12, marginBottom: 6 }}
          value={selectedAgentId}
          onChange={(e) => setSelectedAgentId(e.target.value)}
        >
          {agents.map((ag) => (
            <option key={ag.id} value={ag.id}>
              {ag.name}{ag.recommendedModel && ag.recommendedModel !== 'auto' ? ` (${ag.recommendedModel.split('/').pop()})` : ''}
            </option>
          ))}
        </select>

        <div style={{ display: 'flex', gap: 5, marginBottom: 6 }}>
          <input
            className="m3-input"
            style={{ height: 30, fontSize: 12, padding: '2px 10px' }}
            disabled={!projectDir}
            placeholder={projectDir ? 'Give a helper a task to run in the background...' : 'Open a project folder first...'}
            value={taskText}
            onChange={(e) => setTaskText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleLaunch();
            }}
          />
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 30, padding: '0 11px', fontSize: 12 }}
            disabled={!projectDir || !taskText.trim()}
            onClick={handleLaunch}
          >
            <Plus size={13} /> Run
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <button
            onClick={() => setShowAdvanced((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              border: 'none',
              background: 'transparent',
              padding: 0,
              fontSize: 11,
              color: 'var(--md-sys-color-on-surface-variant)',
              cursor: 'pointer'
            }}
          >
            {showAdvanced ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            Advanced (Git isolation){useWorktree ? ' · ON' : ''}
          </button>
          {gravityWorktrees.length > 0 && !showAdvanced && (
            <button
              className="m3-chip"
              style={{ height: 22, fontSize: 10.5, borderRadius: 9999, padding: '0 8px' }}
              onClick={() => {
                setShowAdvanced(true);
                setShowWorktrees((v) => !v);
              }}
            >
              Worktrees ({gravityWorktrees.length})
            </button>
          )}
        </div>
        </>
        )}

        {showAdvanced && (
          <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--md-sys-color-outline-variant)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={useWorktree}
                onChange={(e) => setUseWorktree(e.target.checked)}
              />
              <GitBranch size={12} color="var(--md-sys-color-primary)" />
              <span>Isolate in Git Worktree</span>
            </label>

            <button
              className="m3-chip"
              style={{ height: 22, fontSize: 10.5, borderRadius: 9999 }}
              onClick={() => setShowWorktrees((v) => !v)}
            >
              Worktrees ({gravityWorktrees.length})
            </button>
          </div>
        )}

        {showWorktrees && (
          <div
            style={{
              marginTop: 8,
              paddingTop: 8,
              borderTop: '1px solid var(--md-sys-color-outline-variant)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6
            }}
          >
            {gravityWorktrees.length === 0 ? (
              <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                No isolated agent worktrees active right now.
              </div>
            ) : (
              gravityWorktrees.map((wt) => (
                <div
                  key={wt.path}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 6,
                    fontSize: 11.5,
                    background: 'var(--md-sys-color-surface-container)',
                    padding: '5px 8px',
                    borderRadius: 8
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: 'var(--md-font-mono)' }}>
                    {wt.path.split(/[\\/]/).pop()} ({wt.head})
                  </span>
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    <button
                      className="m3-chip"
                      style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                      onClick={async () => {
                        try {
                          const d = await window.gravityAPI.getWorktreeDiff(wt.path);
                          const name = wt.path.split(/[\\/]/).pop() || wt.path;
                          setWorktreeDiff({
                            name,
                            text: d?.diff || (d?.changedFiles?.length ? d.changedFiles.join('\n') : 'No changes in this worktree yet.')
                          });
                        } catch (err: any) {
                          onNotify?.(err?.message || 'Could not load worktree diff', 'error');
                        }
                      }}
                    >
                      Diff
                    </button>
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 22, fontSize: 10.5, padding: '0 8px' }}
                      disabled={applyingWtPath === wt.path}
                      title="Apply changed files from this worktree into the main project"
                      onClick={async () => {
                        setApplyingWtPath(wt.path);
                        try {
                          const res = await window.gravityAPI.applyWorktree({ projectDir, worktreePath: wt.path });
                          if (res?.ok) {
                            onNotify?.(res.message || 'Applied worktree changes to project.', 'success');
                            setWorktreeDiff(null);
                            await loadWorktrees();
                            onWorktreeApplied?.();
                          } else {
                            onNotify?.(res?.message || 'Nothing to apply from worktree.', 'info');
                          }
                        } catch (err: any) {
                          onNotify?.(err?.message || 'Failed to apply worktree', 'error');
                        } finally {
                          setApplyingWtPath(null);
                        }
                      }}
                    >
                      {applyingWtPath === wt.path ? '...' : 'Apply'}
                    </button>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 22, height: 22 }}
                      title="Remove isolated worktree"
                      onClick={async () => {
                        try {
                          await window.gravityAPI.removeWorktree({ projectDir, worktreePath: wt.path });
                          setWorktreeDiff(null);
                          await loadWorktrees();
                          onNotify?.('Removed worktree cleanly.', 'info');
                        } catch (err: any) {
                          onNotify?.(err?.message || 'Could not remove worktree', 'error');
                        }
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              ))
            )}
            {worktreeDiff && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  <span>Worktree Diff · <code>{worktreeDiff.name}</code></span>
                  <button
                    className="m3-btn m3-btn-text"
                    style={{ height: 18, padding: '0 6px', fontSize: 10.5 }}
                    onClick={() => setWorktreeDiff(null)}
                  >
                    Close
                  </button>
                </div>
                <pre
                  style={{
                    margin: 0,
                    padding: 8,
                    borderRadius: 8,
                    background: 'var(--md-sys-color-surface)',
                    fontSize: 10.5,
                    maxHeight: 110,
                    overflowY: 'auto'
                  }}
                >
                  {worktreeDiff.text}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filter & Clear Controls (only shown once helpers exist) */}
      {sideAgents.length > 0 && (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
          {(['all', 'running', 'done', 'error', 'cancelled', 'interrupted'] as const)
            .filter((st) => st === 'all' || sideAgents.some((sa) => sa.status === st))
            .map((st) => {
              const count = st === 'all' ? sideAgents.length : sideAgents.filter((sa) => sa.status === st).length;
              return (
                <button
                  key={st}
                  className={`m3-chip ${statusFilter === st ? 'active' : ''}`}
                  style={{ height: 22, fontSize: 10.5, borderRadius: 9999, padding: '0 8px', textTransform: 'capitalize' }}
                  onClick={() => setStatusFilter(st)}
                >
                  {st} ({count})
                </button>
              );
            })}
        </div>
        {sideAgents.length > 0 && (
          confirmClearAll ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button
                className="m3-btn"
                style={{
                  height: 24,
                  padding: '0 8px',
                  fontSize: 10.5,
                  background: 'var(--md-sys-color-error)',
                  color: 'var(--md-sys-color-on-error)'
                }}
                onClick={() => {
                  setConfirmClearAll(false);
                  onClearSideAgents();
                }}
              >
                Confirm Clear ({sideAgents.length})
              </button>
              <button
                className="m3-btn m3-btn-text"
                style={{ height: 24, padding: '0 6px', fontSize: 10.5 }}
                onClick={() => setConfirmClearAll(false)}
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              className="m3-btn m3-btn-text"
              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
              onClick={() => setConfirmClearAll(true)}
            >
              Clear ({sideAgents.length})
            </button>
          )
        )}
      </div>
      )}

      <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.length === 0 ? (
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
              No Matching Side Agents
            </div>
            Use <strong>Plan &amp; Build</strong> or <strong>Max Team</strong> mode in chat to
            automatically coordinate agents — or launch one above!
          </div>
        ) : (
          filtered.map((sa) => {
            const isOpen = Boolean(expanded[sa.id]);
            const followText = followups[sa.id] || '';
            const secs =
              sa.completedAt && sa.createdAt
                ? (() => {
                    const total = Math.max(1, Math.round((sa.completedAt! - sa.createdAt) / 1000));
                    return total >= 3600 ? `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m` : total >= 60 ? `${Math.floor(total / 60)}m ${total % 60}s` : `${total}s`;
                  })()
                : null;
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
                    ) : sa.status === 'cancelled' ? (
                      <Square size={12} color="var(--md-sys-color-on-surface-variant)" />
                    ) : sa.status === 'interrupted' ? (
                      <Square size={12} color="var(--md-sys-color-error)" />
                    ) : (
                      <CheckCircle2 size={14} color="var(--md-sys-color-tertiary)" />
                    )}
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{sa.agentName}</span>
                    <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      {sa.status === 'running' ? 'Working' : sa.status === 'done' ? 'Finished' : sa.status === 'cancelled' ? 'Stopped' : sa.status === 'interrupted' ? 'Interrupted when app closed' : 'Needs attention'}
                    </span>
                    {secs && (
                      <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                        · {secs}
                      </span>
                    )}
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
                {sa.status === 'running' && (() => {
                  const elapsedMs = Math.max(0, sa.progress?.elapsedMs || (nowTick - (sa.startedAt || sa.createdAt)));
                  const mins = Math.floor(elapsedMs / 60000);
                  const secsLive = Math.floor((elapsedMs % 60000) / 1000);
                  return (
                    <div style={{ fontSize: 11, color: 'var(--md-sys-color-primary)', marginBottom: 8 }}>
                      {sa.activities?.[sa.activities.length - 1]?.title || sa.summary || 'Starting the task'}
                      {elapsedMs >= 1000 ? ` · ${mins > 0 ? `${mins}m ` : ''}${secsLive}s` : ''}
                    </div>
                  );
                })()}
                {sa.error && (
                  <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-error)', marginBottom: 8 }}>
                    Could not finish: {sa.error}
                  </div>
                )}

                {sa.worktreePath && (
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 10.5,
                      padding: '1px 7px',
                      borderRadius: 9999,
                      marginBottom: 8,
                      background: 'var(--md-sys-color-surface-container)',
                      color: 'var(--md-sys-color-on-surface-variant)',
                      fontFamily: 'var(--md-font-mono)'
                    }}
                  >
                    <GitBranch size={10} color="var(--md-sys-color-primary)" />
                    {sa.worktreePath.split(/[\\/]/).pop()}
                  </div>
                )}

                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <button
                    className="m3-chip"
                    style={{ height: 25, fontSize: 11, borderRadius: 9999 }}
                    onClick={() => setExpanded((prev) => ({ ...prev, [sa.id]: !prev[sa.id] }))}
                  >
                    {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    {isOpen ? 'Hide' : 'Report'}
                  </button>

                  {sa.status === 'running' && onStopSideAgent && (
                    <button
                      className="m3-chip"
                      style={{ height: 25, fontSize: 11, borderRadius: 9999, color: 'var(--md-sys-color-error)' }}
                      onClick={() => onStopSideAgent(sa.id)}
                      title="Stop running side agent"
                    >
                      <Square size={10} /> Stop
                    </button>
                  )}

                  {sa.status === 'done' && (
                    <>
                      <button
                        className="m3-chip"
                        style={{ height: 25, fontSize: 11, borderRadius: 9999 }}
                        onClick={() => {
                          navigator.clipboard.writeText(sa.fullOutput || sa.summary).catch(() => {});
                          setCopiedSaId(sa.id);
                          setTimeout(() => setCopiedSaId((c) => (c === sa.id ? null : c)), 1400);
                          onNotify?.(`Copied ${sa.agentName} report`, 'success');
                        }}
                      >
                        <Copy size={11} /> {copiedSaId === sa.id ? 'Copied' : 'Copy'}
                      </button>
                      <button
                        className="m3-btn m3-btn-tonal"
                        style={{ height: 25, padding: '0 9px', fontSize: 11 }}
                        onClick={() => onSendReportToChat(sa)}
                      >
                        <Send size={11} /> Use in Chat
                      </button>
                    </>
                  )}
                </div>

                {isOpen && (
                  <div style={{ marginTop: 10 }}>
                    {sa.activities?.length ? (
                      <div style={{ marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <div style={{ fontSize: 11, fontWeight: 650 }}>What this agent did</div>
                        {sa.activities.slice(-8).map((activity) => (
                          <details key={activity.id} style={{ fontSize: 11.5 }}>
                            <summary style={{ cursor: 'pointer' }}>
                              {activity.status === 'error' ? 'Needs attention' : activity.status === 'running' ? 'In progress' : activity.status === 'interrupted' ? 'Interrupted when app closed' : 'Completed'}: {activity.title}
                            </summary>
                            <div style={{ margin: '5px 0 0 14px', color: 'var(--md-sys-color-on-surface-variant)' }}>
                              {activity.target && <div>File or page: {activity.target}</div>}
                              {activity.result && <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 140, overflow: 'auto' }}>{activity.result}</pre>}
                              {activity.technicalDetails && <details><summary style={{ cursor: 'pointer' }}>Technical details</summary><pre style={{ whiteSpace: 'pre-wrap', maxHeight: 140, overflow: 'auto' }}>{activity.technicalDetails}</pre></details>}
                            </div>
                          </details>
                        ))}
                      </div>
                    ) : null}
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
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          a: ({ href, children }) => (
                            <a
                              href={href}
                              onClick={(e) => {
                                e.preventDefault();
                                if (href && /^https?:\/\//i.test(href)) {
                                  window.gravityAPI.openExternal(href);
                                }
                              }}
                              style={{ color: 'var(--md-sys-color-primary)', cursor: 'pointer' }}
                            >
                              {children}
                            </a>
                          )
                        }}
                      >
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
                            if (e.key === 'Enter' && !e.nativeEvent.isComposing && followText.trim()) {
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
