import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Square,
  Users,
  XCircle
} from 'lucide-react';
import type { SwarmRecord, SwarmWorker } from '../types';

interface SwarmBoardCardProps {
  swarm: SwarmRecord;
  compact?: boolean;
  defaultExpanded?: boolean;
  onMessageSwarm?: (swarmId: string, target: string, text: string) => void;
  onAddWorker?: (swarmId: string, payload: { name: string; role: string; brief: string; canEdit: boolean }) => void;
  onStopWorker?: (swarmId: string, workerName: string) => void;
  onStopSwarm?: (swarmId: string) => void;
}

const SWARM_STATUS_META: Record<string, { label: string; bg: string; fg: string; border: string }> = {
  planning: { label: 'Planning', bg: 'var(--md-sys-color-primary-container)', fg: 'var(--md-sys-color-on-primary-container)', border: 'transparent' },
  running: { label: 'Running', bg: 'var(--md-sys-color-primary-container)', fg: 'var(--md-sys-color-on-primary-container)', border: 'transparent' },
  synthesizing: { label: 'Combining', bg: 'var(--md-sys-color-primary-container)', fg: 'var(--md-sys-color-on-primary-container)', border: 'transparent' },
  done: { label: 'Done', bg: 'var(--ag-status-ok-bg)', fg: 'var(--ag-status-ok-fg)', border: 'var(--ag-status-ok-border)' },
  done_with_issues: { label: 'Done with notes', bg: 'var(--ag-status-warn-bg)', fg: 'var(--ag-status-warn-fg)', border: 'var(--ag-status-warn-border)' },
  error: { label: 'Failed', bg: 'var(--md-sys-color-error-container)', fg: 'var(--md-sys-color-on-error-container)', border: 'transparent' },
  cancelled: { label: 'Stopped', bg: 'var(--md-sys-color-surface-container-highest)', fg: 'var(--md-sys-color-on-surface-variant)', border: 'var(--md-sys-color-outline-variant)' },
  interrupted: { label: 'Interrupted', bg: 'var(--ag-status-warn-bg)', fg: 'var(--ag-status-warn-fg)', border: 'var(--ag-status-warn-border)' }
};

function renderWorkerIcon(status: SwarmWorker['status']) {
  if (status === 'working') return <Loader2 size={13} className="spin" color="var(--md-sys-color-primary)" />;
  if (status === 'done') return <CheckCircle2 size={13} color="var(--ag-status-ok-fg)" />;
  if (status === 'error') return <XCircle size={13} color="var(--md-sys-color-error)" />;
  if (status === 'cancelled' || status === 'interrupted') return <AlertTriangle size={13} color="var(--ag-status-warn-fg)" />;
  return <Clock size={13} color="var(--md-sys-color-on-surface-variant)" />;
}

function formatDuration(startMs?: number | null, endMs?: number | null, nowTick?: number): string {
  if (!startMs) return '';
  const end = endMs || nowTick || Date.now();
  const secs = Math.max(0, Math.floor((end - startMs) / 1000));
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

export const SwarmBoardCard: React.FC<SwarmBoardCardProps> = ({
  swarm,
  compact = false,
  defaultExpanded,
  onMessageSwarm,
  onAddWorker,
  onStopWorker,
  onStopSwarm
}) => {
  const isActive = swarm.status === 'planning' || swarm.status === 'running' || swarm.status === 'synthesizing';
  const [expanded, setExpanded] = useState(defaultExpanded ?? isActive);
  const [showBoard, setShowBoard] = useState(isActive);
  const [selectedWorker, setSelectedWorker] = useState<string | null>(null);
  const [target, setTarget] = useState<string>('all');
  const [messageText, setMessageText] = useState('');
  const [showAddWorker, setShowAddWorker] = useState(false);
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('');
  const [newBrief, setNewBrief] = useState('');
  const [newCanEdit, setNewCanEdit] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    if (!isActive) return;
    setExpanded(true);
    setShowBoard(true);
    const t = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [isActive]);

  const doneCount = swarm.workers.filter((w) => w.status === 'done').length;
  const meta = SWARM_STATUS_META[swarm.status] || SWARM_STATUS_META.done;
  const domainLabel = swarm.domain === 'video' ? 'Video' : swarm.domain === 'research' ? 'Research' : 'Code';
  const activeWorkerObj = selectedWorker ? swarm.workers.find((w) => w.name === selectedWorker) : null;

  const handleSendFollowUp = () => {
    const clean = messageText.trim();
    if (!clean || !onMessageSwarm) return;
    onMessageSwarm(swarm.id, target, clean);
    setMessageText('');
  };

  const handleAddWorkerSubmit = () => {
    if (!newBrief.trim() || !onAddWorker) return;
    onAddWorker(swarm.id, {
      name: newName.trim() || newRole.trim() || 'specialist',
      role: newRole.trim() || 'Specialist',
      brief: newBrief.trim(),
      canEdit: newCanEdit
    });
    setNewName('');
    setNewRole('');
    setNewBrief('');
    setNewCanEdit(false);
    setShowAddWorker(false);
  };

  return (
    <div
      data-testid="swarm-board-card"
      className="m3-card"
      style={{
        padding: compact ? '9px 11px' : '12px 14px',
        borderRadius: 16,
        border: '1px solid var(--md-sys-color-outline-variant)',
        background: 'var(--md-sys-color-surface-container-low)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10
      }}
    >
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flex: '1 1 220px',
            minWidth: 0,
            border: 'none',
            background: 'transparent',
            padding: 0,
            cursor: 'pointer',
            color: 'var(--md-sys-color-on-surface)',
            textAlign: 'left'
          }}
        >
          {expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          <Users size={15} color="var(--md-sys-color-primary)" />
          <span
            style={{
              fontWeight: 600,
              fontSize: compact ? 12.5 : 13,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            }}
            title={swarm.goal}
          >
            {swarm.goal}
          </span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              padding: '2px 8px',
              borderRadius: 9999,
              background: 'var(--md-sys-color-surface-container-highest)',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          >
            {domainLabel}
          </span>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              fontSize: 10.5,
              fontWeight: 700,
              padding: '2px 9px',
              borderRadius: 9999,
              background: meta.bg,
              color: meta.fg,
              border: `1px solid ${meta.border}`
            }}
          >
            {isActive && <Loader2 size={11} className="spin" />}
            {meta.label}
          </span>
          <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {doneCount}/{swarm.workers.length} done
          </span>
          <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {formatDuration(swarm.createdAt, swarm.completedAt, nowTick)}
          </span>
          {isActive && onStopSwarm && (
            <button
              type="button"
              className="m3-chip"
              data-testid="swarm-stop-btn"
              style={{
                height: 24,
                fontSize: 11,
                padding: '0 8px',
                color: 'var(--md-sys-color-error)',
                borderColor: 'var(--md-sys-color-error)'
              }}
              onClick={() => onStopSwarm(swarm.id)}
              title="Stop all active swarm workers"
            >
              <Square size={10} /> Stop
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <>
          {/* Worker Roster */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: compact ? '1fr' : 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: 8
            }}
          >
            {swarm.workers.map((w) => {
              const isSelected = selectedWorker === w.name;
              const shortModel = w.model ? w.model.split('/').pop() : '';
              return (
                <div
                  key={w.name}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 12,
                    border: `1px solid ${isSelected ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)'}`,
                    background: isSelected ? 'var(--md-sys-color-surface-container)' : 'var(--md-sys-color-surface-container-lowest)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                    cursor: 'pointer'
                  }}
                  onClick={() => setSelectedWorker((cur) => (cur === w.name ? null : w.name))}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
                      {renderWorkerIcon(w.status)}
                      <span>@{w.name}</span>
                    </span>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <span
                        style={{
                          fontSize: 9.5,
                          padding: '1px 6px',
                          borderRadius: 9999,
                          background: w.canEdit ? 'var(--ag-status-warn-bg)' : 'var(--md-sys-color-surface-container-highest)',
                          color: w.canEdit ? 'var(--ag-status-warn-fg)' : 'var(--md-sys-color-on-surface-variant)'
                        }}
                      >
                        {w.canEdit ? 'Writer' : 'Read-only'}
                      </span>
                      {w.status === 'working' && onStopWorker && (
                        <button
                          type="button"
                          className="m3-icon-btn"
                          style={{ width: 20, height: 20 }}
                          title={`Stop @${w.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onStopWorker(swarm.id, w.name);
                          }}
                        >
                          <Square size={9} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span>{w.role}</span>
                    {shortModel && (
                      <span style={{ opacity: 0.8, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 110 }}>
                        {shortModel}
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 11.5,
                      color: 'var(--md-sys-color-on-surface)',
                      opacity: 0.88,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden'
                    }}
                  >
                    {w.summary || w.brief}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected Worker Full Output */}
          {activeWorkerObj && activeWorkerObj.fullOutput && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                maxHeight: 240,
                overflowY: 'auto',
                fontSize: 12.5
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <strong style={{ fontSize: 12 }}>
                  @{activeWorkerObj.name} · {activeWorkerObj.role}
                </strong>
                <button
                  type="button"
                  className="m3-chip"
                  style={{ height: 22, fontSize: 10.5, padding: '0 8px' }}
                  onClick={() => setSelectedWorker(null)}
                >
                  Close
                </button>
              </div>
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{activeWorkerObj.fullOutput}</ReactMarkdown>
            </div>
          )}

          {/* Shared Board Toggle & Posts */}
          <div>
            <button
              type="button"
              onClick={() => setShowBoard((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                border: 'none',
                background: 'transparent',
                padding: 0,
                cursor: 'pointer',
                fontSize: 11.5,
                fontWeight: 600,
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            >
              {showBoard ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <MessageSquare size={12} />
              Shared board ({swarm.board.length} posts)
            </button>

            {showBoard && (
              <div
                style={{
                  marginTop: 6,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                  maxHeight: compact ? 180 : 220,
                  overflowY: 'auto',
                  padding: '8px 10px',
                  borderRadius: 12,
                  background: 'var(--md-sys-color-surface-container-lowest)',
                  border: '1px solid var(--md-sys-color-outline-variant)'
                }}
              >
                {swarm.board.map((post) => (
                  <div
                    key={post.id}
                    style={{
                      fontSize: 11.5,
                      paddingBottom: 6,
                      borderBottom: '1px solid var(--md-sys-color-outline-variant)'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 2 }}>
                      <strong style={{ color: post.author === 'user' ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface)' }}>
                        {post.author === 'user' ? 'You' : `@${post.author}`}
                      </strong>
                      {post.mentions.map((m) => (
                        <span
                          key={m}
                          style={{
                            fontSize: 10,
                            padding: '0px 5px',
                            borderRadius: 6,
                            background: 'var(--md-sys-color-primary-container)',
                            color: 'var(--md-sys-color-on-primary-container)'
                          }}
                        >
                          {m}
                        </span>
                      ))}
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.4, opacity: 0.92 }}>
                      {post.text.length > 500 ? `${post.text.slice(0, 500)}…` : post.text}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Final Synthesis */}
          {swarm.finalSynthesis && !isActive && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 12,
                background: 'var(--md-sys-color-surface-container-lowest)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                fontSize: 12.5
              }}
            >
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{swarm.finalSynthesis}</ReactMarkdown>
            </div>
          )}

          {/* Interactive Message & Add Worker Bar */}
          {(onMessageSwarm || onAddWorker) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {onMessageSwarm && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <select
                    className="m3-input"
                    style={{ width: 130, height: 30, fontSize: 11.5, padding: '0 8px' }}
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    aria-label="Target swarm worker"
                  >
                    <option value="all">@all workers</option>
                    {swarm.workers.map((w) => (
                      <option key={w.name} value={w.name}>
                        @{w.name}
                      </option>
                    ))}
                  </select>
                  <input
                    className="m3-input"
                    style={{ flex: 1, minWidth: 150, height: 30, fontSize: 12, padding: '0 10px' }}
                    placeholder={`Message ${target === 'all' ? 'the whole swarm' : `@${target}`}...`}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleSendFollowUp();
                    }}
                  />
                  <button
                    type="button"
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
                    disabled={!messageText.trim()}
                    onClick={handleSendFollowUp}
                  >
                    <Send size={12} /> Send
                  </button>
                  {onAddWorker && (
                    <button
                      type="button"
                      className="m3-chip"
                      style={{ height: 30, padding: '0 9px', fontSize: 11.5 }}
                      onClick={() => setShowAddWorker((v) => !v)}
                    >
                      <Plus size={12} /> Worker
                    </button>
                  )}
                </div>
              )}

              {showAddWorker && onAddWorker && (
                <div
                  style={{
                    padding: 8,
                    borderRadius: 10,
                    background: 'var(--md-sys-color-surface-container)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6
                  }}
                >
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <input
                      className="m3-input"
                      style={{ width: 120, height: 28, fontSize: 11.5, padding: '0 8px' }}
                      placeholder="Handle (e.g. tester)"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                    />
                    <input
                      className="m3-input"
                      style={{ width: 150, height: 28, fontSize: 11.5, padding: '0 8px' }}
                      placeholder="Role (e.g. QA Tester)"
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value)}
                    />
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, cursor: 'pointer' }}>
                      <input type="checkbox" checked={newCanEdit} onChange={(e) => setNewCanEdit(e.target.checked)} />
                      Can edit files
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="m3-input"
                      style={{ flex: 1, height: 28, fontSize: 11.5, padding: '0 8px' }}
                      placeholder="What should this worker focus on?"
                      value={newBrief}
                      onChange={(e) => setNewBrief(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleAddWorkerSubmit();
                      }}
                    />
                    <button
                      type="button"
                      className="m3-btn m3-btn-filled"
                      style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
                      disabled={!newBrief.trim()}
                      onClick={handleAddWorkerSubmit}
                    >
                      Add &amp; Run
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
