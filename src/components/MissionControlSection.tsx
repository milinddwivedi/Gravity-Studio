import React, { useEffect, useState } from 'react';
import {
  Activity,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  Trash2,
  Users
} from 'lucide-react';
import type { OrchestrationStatus, ProjectItem, SideAgentRecord, SwarmRecord } from '../types';

interface ScheduleItem {
  id: string;
  title: string;
  prompt: string;
  projectDir: string;
  kind: 'once' | 'interval' | 'daily' | 'weekly';
  everyMinutes?: number;
  dailyTime?: string;
  mode?: 'auto' | 'fast' | 'orchestrated';
  permissionPreset?: 'review' | 'auto';
  enabled: boolean;
  isRunning?: boolean;
  lastRunAt?: number | null;
  nextRunAt?: number | null;
  logs?: Array<{ at: number; ok: boolean; durationMs: number; summary: string }>;
}

interface MissionControlSectionProps {
  mode: 'mission-control' | 'schedules';
  projects: ProjectItem[];
  activeProjectDir: string;
  swarms: SwarmRecord[];
  sideAgents: SideAgentRecord[];
  onJumpToSession: (sessionID: string, projectDir?: string) => void;
  onStopRun?: (runId: string) => void;
  onStopSwarm?: (swarmId: string) => void;
  onNotify: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

function fmtTime(ts?: number | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export const MissionControlSection: React.FC<MissionControlSectionProps> = ({
  mode,
  projects,
  activeProjectDir,
  swarms,
  sideAgents,
  onJumpToSession,
  onStopRun,
  onStopSwarm,
  onNotify
}) => {
  const [runs, setRuns] = useState<OrchestrationStatus[]>([]);
  const [schedules, setSchedules] = useState<ScheduleItem[]>([]);
  const [loading, setLoading] = useState(false);

  // Create schedule form
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [projDir, setProjDir] = useState(activeProjectDir);
  const [kind, setKind] = useState<'interval' | 'daily' | 'weekly' | 'once'>('daily');
  const [everyMinutes, setEveryMinutes] = useState(60);
  const [dailyTime, setDailyTime] = useState('09:00');

  const refresh = async () => {
    setLoading(true);
    try {
      const [allRuns, allScheds] = await Promise.all([
        window.gravityAPI?.listOrchestrationRuns?.('') || Promise.resolve([]),
        window.gravityAPI?.listSchedules?.('') || Promise.resolve([])
      ]);
      setRuns(Array.isArray(allRuns) ? allRuns : []);
      setSchedules(Array.isArray(allScheds) ? allScheds : []);
    } catch {
      onNotify('Could not refresh activity status.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, [mode]);

  useEffect(() => {
    if (!projDir && activeProjectDir) setProjDir(activeProjectDir);
  }, [activeProjectDir]);

  const handleCreateSchedule = async () => {
    if (!title.trim() || !prompt.trim()) {
      onNotify('Please enter a title and task prompt.', 'info');
      return;
    }
    const res = await window.gravityAPI?.createSchedule?.({
      title: title.trim(),
      prompt: prompt.trim(),
      projectDir: projDir || activeProjectDir,
      kind,
      everyMinutes,
      dailyTime
    });
    if (res?.ok) {
      setTitle('');
      setPrompt('');
      setShowCreate(false);
      onNotify('Scheduled task created.', 'success');
      refresh();
    } else {
      onNotify(res?.error || 'Could not create schedule.', 'error');
    }
  };

  if (mode === 'schedules') {
    return (
      <div data-testid="scheduled-tasks-section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <div style={{ fontWeight: 650, fontSize: 15 }}>Scheduled Tasks &amp; Automations</div>
            <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
              Run recurring checks, audits, or reports automatically while Gravity Studio is open.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="m3-btn m3-btn-outlined" style={{ height: 32, fontSize: 12 }} onClick={refresh}>
              <RefreshCw size={13} />
              Refresh
            </button>
            <button className="m3-btn m3-btn-filled" style={{ height: 32, fontSize: 12 }} onClick={() => setShowCreate((v) => !v)}>
              <Plus size={14} />
              New Schedule
            </button>
          </div>
        </div>

        {showCreate && (
          <div className="m3-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input
                className="m3-input"
                placeholder="Schedule title (e.g. Daily repo health)"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <select className="m3-input" value={projDir} onChange={(e) => setProjDir(e.target.value)}>
                {projects.map((p) => (
                  <option key={p.id} value={p.path}>{p.name}</option>
                ))}
              </select>
            </div>
            <textarea
              className="m3-textarea"
              rows={2}
              placeholder="What should the agent do when triggered?"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <select className="m3-input" style={{ width: 140 }} value={kind} onChange={(e) => setKind(e.target.value as any)}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="interval">Every N min</option>
                <option value="once">One-time</option>
              </select>
              {kind === 'interval' ? (
                <input
                  type="number"
                  min={1}
                  className="m3-input"
                  style={{ width: 110 }}
                  value={everyMinutes}
                  onChange={(e) => setEveryMinutes(Number(e.target.value) || 60)}
                />
              ) : (kind === 'daily' || kind === 'weekly') ? (
                <input
                  type="time"
                  className="m3-input"
                  style={{ width: 120 }}
                  value={dailyTime}
                  onChange={(e) => setDailyTime(e.target.value)}
                />
              ) : null}
              <div style={{ flex: 1 }} />
              <button className="m3-btn m3-btn-text" style={{ height: 30, fontSize: 12 }} onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button className="m3-btn m3-btn-filled" style={{ height: 30, fontSize: 12 }} onClick={handleCreateSchedule}>
                Save Schedule
              </button>
            </div>
          </div>
        )}

        {schedules.length === 0 ? (
          <div className="m3-card" style={{ padding: 24, textAlign: 'center', color: 'var(--md-sys-color-on-surface-variant)', fontSize: 13 }}>
            <CalendarClock size={24} style={{ opacity: 0.5, marginBottom: 6 }} />
            <div>No scheduled tasks yet. Click <strong>New Schedule</strong> to automate a recurring check.</div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {schedules.map((s) => (
              <div key={s.id} className="m3-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CalendarClock size={14} color={s.enabled ? 'var(--md-sys-color-primary)' : undefined} />
                    <strong style={{ fontSize: 13 }}>{s.title}</strong>
                    <span className="ag-stage-mini-pill">{s.kind === 'interval' ? `Every ${s.everyMinutes}m` : s.dailyTime || s.kind}</span>
                    {!s.enabled && <span className="ag-stage-mini-pill">Paused</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                      disabled={Boolean(s.isRunning)}
                      onClick={async () => {
                        await window.gravityAPI?.runScheduleNow?.(s.id);
                        refresh();
                      }}
                    >
                      <Play size={11} /> {s.isRunning ? 'Running…' : 'Run Now'}
                    </button>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 26, height: 26 }}
                      title={s.enabled ? 'Pause' : 'Resume'}
                      onClick={async () => {
                        await window.gravityAPI?.toggleSchedule?.({ id: s.id, enabled: !s.enabled });
                        refresh();
                      }}
                    >
                      {s.enabled ? <Pause size={13} /> : <Play size={13} />}
                    </button>
                    <button
                      className="m3-icon-btn"
                      style={{ width: 26, height: 26, color: 'var(--md-sys-color-error)' }}
                      title="Delete schedule"
                      onClick={async () => {
                        await window.gravityAPI?.deleteSchedule?.(s.id);
                        refresh();
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>{s.prompt}</div>
                <div style={{ fontSize: 11, opacity: 0.72, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>Next: {fmtTime(s.nextRunAt)}</span>
                  <span>Last: {fmtTime(s.lastRunAt)}</span>
                  {s.logs?.[0] && (
                    <span style={{ color: s.logs[0].ok ? 'var(--md-sys-color-tertiary)' : 'var(--md-sys-color-error)' }}>
                      {s.logs[0].ok ? 'OK' : 'ERR'}: {s.logs[0].summary.slice(0, 60)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Mission Control — Cross-project runs, swarms, and background agents
  const activeRuns = runs.filter((r) => !r.completedAt && !['done', 'done_with_issues', 'error', 'cancelled', 'interrupted'].includes(r.stage));
  const needsInputRuns = runs.filter((r) => r.stage === 'awaiting_approval');
  const recentRuns = runs.filter((r) => r.completedAt || ['done', 'done_with_issues', 'error', 'cancelled', 'interrupted'].includes(r.stage)).slice(0, 15);
  const activeSwarms = swarms.filter((s) => s.status === 'running' || s.status === 'planning' || s.status === 'synthesizing');
  const runningHelpers = sideAgents.filter((a) => a.status === 'running' && a.role !== 'side-question');

  return (
    <div data-testid="mission-control-section" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div>
          <div style={{ fontWeight: 650, fontSize: 15 }}>Mission Control — All Projects</div>
          <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Live overview of active runs, swarms, approvals, and recent history across every workspace.
          </div>
        </div>
        <button className="m3-btn m3-btn-outlined" style={{ height: 32, fontSize: 12 }} onClick={refresh} disabled={loading}>
          <RefreshCw size={13} />
          Refresh
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <div className="m3-card" style={{ padding: '10px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>Active Runs</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{activeRuns.length + activeSwarms.length + runningHelpers.length}</div>
        </div>
        <div className="m3-card" style={{ padding: '10px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>Needs Input</div>
          <div style={{ fontSize: 20, fontWeight: 700, color: needsInputRuns.length ? 'var(--ag-status-warn-fg, #b45309)' : undefined }}>{needsInputRuns.length}</div>
        </div>
        <div className="m3-card" style={{ padding: '10px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>Recent Finished</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{recentRuns.length}</div>
        </div>
        <div className="m3-card" style={{ padding: '10px 12px' }}>
          <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>Active Schedules</div>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{schedules.filter((s) => s.enabled).length}</div>
        </div>
      </div>

      {(activeRuns.length > 0 || activeSwarms.length > 0) && (
        <div className="m3-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12.5, fontWeight: 650, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Activity size={13} /> Running Now
          </div>
          {activeRuns.map((r) => (
            <div key={r.runId} className="ag-timeline-row" style={{ cursor: 'default' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 12 }}>{r.focusText || r.stage}</div>
                <div style={{ fontSize: 10.5, opacity: 0.7 }}>{r.projectDir?.split(/[\\/]/).pop() || 'Quick Chat'} · {r.userPrompt?.slice(0, 70)}</div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button className="m3-btn m3-btn-tonal" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => onJumpToSession(r.sessionID, r.projectDir)}>
                  <ExternalLink size={11} /> Open
                </button>
                {onStopRun && (
                  <button className="m3-icon-btn" style={{ width: 24, height: 24 }} title="Stop run" onClick={() => onStopRun(r.runId)}>
                    <Square size={11} />
                  </button>
                )}
              </div>
            </div>
          ))}
          {activeSwarms.map((sw) => (
            <div key={sw.id} className="ag-timeline-row" style={{ cursor: 'default' }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Users size={12} /> Swarm: {sw.goal.slice(0, 60)}
                </div>
                <div style={{ fontSize: 10.5, opacity: 0.7 }}>{sw.domain} · {sw.workers.filter((w) => w.status === 'done').length}/{sw.workers.length} done</div>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                {sw.sessionID && (
                  <button className="m3-btn m3-btn-tonal" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => onJumpToSession(sw.sessionID!, sw.projectDir)}>
                    Open
                  </button>
                )}
                {onStopSwarm && (
                  <button className="m3-icon-btn" style={{ width: 24, height: 24 }} title="Stop swarm" onClick={() => onStopSwarm(sw.id)}>
                    <Square size={11} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="m3-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={{ fontSize: 12.5, fontWeight: 650 }}>Recent Runs Across Workspaces</div>
        {recentRuns.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', padding: '8px 0' }}>
            No completed runs recorded yet.
          </div>
        ) : (
          recentRuns.map((r) => {
            const ok = r.stage === 'done';
            return (
              <div key={r.runId} className="ag-timeline-row" style={{ cursor: 'default' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                  {ok ? <CheckCircle2 size={13} color="var(--md-sys-color-tertiary)" /> : <ShieldAlert size={13} color="var(--md-sys-color-error)" />}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 12, fontWeight: 550, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.userPrompt?.slice(0, 72) || r.focusText}
                    </div>
                    <div style={{ fontSize: 10.5, opacity: 0.68 }}>
                      {r.projectDir?.split(/[\\/]/).pop() || 'Quick Chat'} · {r.stage} · {fmtTime(r.completedAt || r.startedAt)}
                    </div>
                  </div>
                </div>
                <button className="m3-btn m3-btn-text" style={{ height: 24, padding: '0 8px', fontSize: 11 }} onClick={() => onJumpToSession(r.sessionID, r.projectDir)}>
                  Open Chat
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
