import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clapperboard,
  ExternalLink,
  Film,
  FileCode2,
  FolderOpen,
  Search,
  ShieldAlert,
  Sparkles,
  Terminal as TerminalIcon,
  Wrench
} from 'lucide-react';
import type { OrchestrationStatus, VerificationResult } from '../types';
import { LocalVideoPlayer } from './LocalVideoPlayer';

export interface TimelineActionItem {
  id: string;
  partIndex: number;
  kind: 'read' | 'search' | 'edit' | 'command' | 'mcp' | 'tool';
  label: string;
  detail?: string;
  filePath?: string;
  lineRange?: string;
  startLine?: number;
  endLine?: number;
  cmdText?: string;
  cmdOutput?: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  errorText?: string;
  isMcp?: boolean;
  isImage?: boolean;
}

export interface TurnProgressTimelineProps {
  turnId: string;
  isActive: boolean;
  conversationSteps?: 'default' | 'verbose';
  durationLabel: string;
  summaryLabel: string;
  modelLabel: string;
  modelTitle?: string;
  reasoningTexts: string[];
  intermediateNotes: string[];
  actions: TimelineActionItem[];
  orchestration?: OrchestrationStatus | null;
  verification?: VerificationResult | null;
  busySeconds?: number;
  activeToolLabel?: string;
  activeStateLabel?: string;
  failureExplanation?: string;
  hasIssues?: boolean;
  isTerminal?: boolean;
  showOutcomeSummary?: boolean;
  projectPath?: string;
  onOpenFile?: (relPath: string, startLine?: number, endLine?: number) => void;
  onOpenImage?: (filePath: string, label: string) => void;
  onOpenReview?: () => void;
  onRetry?: () => void;
  onSwitchModel?: () => void;
  onOpenVideoStudio?: (filePath?: string) => void;
  onHelpTest?: () => void;
}

function toMediaUrl(filePath: string): string {
  return `gravity-media://local/?path=${encodeURIComponent(filePath)}`;
}

export const TurnProgressTimeline: React.FC<TurnProgressTimelineProps> = ({
  isActive,
  conversationSteps = 'default',
  durationLabel,
  summaryLabel,
  modelLabel,
  modelTitle,
  reasoningTexts,
  intermediateNotes,
  actions,
  orchestration,
  verification,
  busySeconds = 0,
  activeToolLabel = '',
  activeStateLabel = '',
  failureExplanation = '',
  hasIssues = false,
  isTerminal = false,
  showOutcomeSummary = false,
  projectPath = '',
  onOpenFile,
  onOpenImage,
  onOpenReview,
  onRetry,
  onSwitchModel,
  onOpenVideoStudio,
  onHelpTest
}) => {
  const [open, setOpen] = useState<boolean>(conversationSteps === 'verbose');
  const [openStages, setOpenStages] = useState<Record<string, boolean>>({});
  const [openCmdIds, setOpenCmdIds] = useState<Record<string, boolean>>({});
  const [expandedSheet, setExpandedSheet] = useState<string | null>(null);
  const [showAllDeliverables, setShowAllDeliverables] = useState(false);

  const toggleStage = (key: string) =>
    setOpenStages((prev) => ({ ...prev, [key]: !prev[key] }));

  const hasThinking = reasoningTexts.length > 0 || intermediateNotes.length > 0;
  const steps = Array.isArray(orchestration?.steps) ? orchestration!.steps : [];
  const hasSteps = steps.length > 0;
  const hasActions = actions.length > 0;
  const checks = verification?.checks || orchestration?.verificationSummary?.checks || [];
  const videoDeliverables = Array.isArray(orchestration?.videoDeliverables) ? orchestration!.videoDeliverables : [];
  const execSummary = orchestration?.executionSummary;
  const restoredFiles = orchestration?.verificationSummary?.restoredFiles || [];
  const unverifiedClaims = execSummary?.unverifiedClaims || [];
  const reviewerSummary = orchestration?.reviewSummary || '';
  const hasOutcomeDetails =
    checks.length > 0 ||
    Boolean(reviewerSummary) ||
    restoredFiles.length > 0 ||
    unverifiedClaims.length > 0 ||
    videoDeliverables.length > 0 ||
    Boolean(failureExplanation) ||
    showOutcomeSummary;

  const totalStages =
    (hasThinking ? 1 : 0) +
    (hasSteps ? 1 : 0) +
    (hasActions ? 1 : 0) +
    (hasOutcomeDetails && isTerminal ? 1 : 0);

  const elapsedDisplay =
    isActive && busySeconds > 0
      ? busySeconds < 60
        ? `${busySeconds}s`
        : `${Math.floor(busySeconds / 60)}m ${busySeconds % 60}s`
      : durationLabel;

  const headerTitle = isActive
    ? activeToolLabel ||
      activeStateLabel ||
      orchestration?.focusText ||
      (hasActions ? `Working · ${actions.length} tool${actions.length === 1 ? '' : 's'}` : 'Thinking…')
    : hasIssues
      ? orchestration?.stage === 'interrupted'
        ? 'Interrupted when app closed'
        : orchestration?.stage === 'cancelled'
          ? 'Stopped'
          : reviewerSummary
            ? 'Needs attention'
            : 'Run failed'
      : execSummary?.authoritativeStatus === 'verified'
        ? `Verified · ${elapsedDisplay}`
        : durationLabel || 'Worked';

  const statusTone = isActive
    ? 'active'
    : hasIssues
      ? orchestration?.stage === 'error' || execSummary?.authoritativeStatus === 'failed' || execSummary?.authoritativeStatus === 'blocked'
        ? 'error'
        : 'warn'
      : 'ok';

  return (
    <div className={`ag-stage-timeline ${statusTone}`}>
      <div className="ag-stage-timeline-head">
        <button
          type="button"
          data-testid="turn-activity-toggle"
          className="ag-turn-activity-btn ag-stage-head-btn"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {isActive ? (
            <span className="ag-dot-matrix" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
          ) : statusTone === 'error' ? (
            <ShieldAlert size={13} color="var(--md-sys-color-error)" />
          ) : statusTone === 'warn' ? (
            <AlertTriangle size={13} color="var(--ag-status-warn-fg, #b45309)" />
          ) : (
            <CheckCircle2 size={13} color="var(--md-sys-color-tertiary)" />
          )}
          <span className="ag-stage-title">{headerTitle}</span>
          {!isActive && !open && summaryLabel && (
            <span className="ag-stage-subsummary">{summaryLabel}</span>
          )}
          {isActive && elapsedDisplay && (
            <span className="ag-stage-elapsed">{elapsedDisplay}</span>
          )}
          {totalStages > 1 && (
            <span className="ag-stage-count">
              {totalStages} stage{totalStages === 1 ? '' : 's'}
            </span>
          )}
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>

        {modelLabel && (
          <span
            data-testid="turn-model-badge"
            title={modelTitle || modelLabel}
            className="ag-stage-model-pill"
          >
            {modelLabel}
          </span>
        )}
      </div>

      {isActive && (
        <div className="ag-live-progress-track" aria-hidden="true">
          <div className="ag-live-progress-bar" />
        </div>
      )}

      {open && (
        <div className="ag-stage-timeline-body">
          {/* Stage 1: Thinking & Observations */}
          {hasThinking && (
            <div className="ag-stage-item">
              <button
                type="button"
                className="ag-stage-header"
                onClick={() => toggleStage('thinking')}
              >
                <span className="ag-stage-header-left">
                  <Sparkles size={12} />
                  <span>Thinking &amp; observations</span>
                </span>
                {openStages.thinking ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              {openStages.thinking && (
                <div className="ag-stage-content">
                  {reasoningTexts.map((txt, idx) => (
                    <pre key={`r-${idx}`} className="ag-stage-pre">
                      {txt}
                    </pre>
                  ))}
                  {intermediateNotes.map((txt, idx) => (
                    <div key={`n-${idx}`} className="ag-stage-note">
                      {txt}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Stage 2: Plan & Orchestration Stages */}
          {hasSteps && (
            <div className="ag-stage-item">
              <button
                type="button"
                className="ag-stage-header"
                onClick={() => toggleStage('steps')}
              >
                <span className="ag-stage-header-left">
                  <CheckCircle2 size={12} />
                  <span>
                    Stages ({steps.filter((s) => s.status === 'done').length}/{steps.length})
                  </span>
                </span>
                {openStages.steps ?? isActive ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              {(openStages.steps ?? isActive) && (
                <div className="ag-stage-content" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {steps.map((s) => (
                    <div key={s.id} className="ag-timeline-row" style={{ cursor: 'default' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        {s.status === 'done' ? (
                          <CheckCircle2 size={12} color="var(--md-sys-color-tertiary)" />
                        ) : s.status === 'error' ? (
                          <ShieldAlert size={12} color="var(--md-sys-color-error)" />
                        ) : s.status === 'in_progress' ? (
                          <span className="ag-dot-matrix"><span /><span /><span /><span /></span>
                        ) : (
                          <Circle size={11} />
                        )}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {s.title}
                        </span>
                      </span>
                      <span style={{ fontSize: 10.5, opacity: 0.65, whiteSpace: 'nowrap' }}>
                        {s.model === 'verifier' ? 'Built-in check' : (s.model || '').split('/').pop()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Stage 3: Tool Actions */}
          {hasActions && (
            <div className="ag-stage-item">
              <button
                type="button"
                className="ag-stage-header"
                onClick={() => toggleStage('tools')}
              >
                <span className="ag-stage-header-left">
                  <Wrench size={12} />
                  <span>Actions ({actions.length})</span>
                </span>
                {openStages.tools ?? true ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              {(openStages.tools ?? true) && (
                <div className="ag-stage-content" style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {actions.map((item) => {
                    const isCmdOpen = Boolean(openCmdIds[item.id]);
                    const Icon =
                      item.kind === 'search'
                        ? Search
                        : item.kind === 'command'
                          ? TerminalIcon
                          : item.kind === 'read' || item.kind === 'edit'
                            ? FileCode2
                            : Wrench;
                    return (
                      <div key={item.id}>
                        <button
                          type="button"
                          data-testid="timeline-action-row"
                          className="ag-timeline-row"
                          onClick={() => {
                            if (item.isImage && item.filePath && onOpenImage) {
                              const abs = /^[A-Za-z]:[\\/]/.test(item.filePath) || !projectPath
                                ? item.filePath
                                : `${projectPath}${projectPath.endsWith('\\') ? '' : '\\'}${item.filePath}`;
                              onOpenImage(abs, item.label);
                            } else if (item.filePath && onOpenFile) {
                              onOpenFile(item.filePath, item.startLine, item.endLine);
                            } else if (item.cmdText || item.cmdOutput) {
                              setOpenCmdIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
                            }
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                            <Icon size={12} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.label}
                            </span>
                            {item.isMcp && <span className="ag-stage-mini-pill">MCP</span>}
                          </span>
                          <span style={{ fontSize: 10.5, opacity: 0.72, whiteSpace: 'nowrap' }}>
                            {item.status === 'error'
                              ? 'Failed'
                              : item.status === 'running'
                                ? 'Running…'
                                : item.lineRange || ''}
                          </span>
                        </button>
                        {isCmdOpen && (item.cmdText || item.cmdOutput || item.errorText) && (
                          <pre className="ag-inline-cmd-box">
                            {item.cmdText ? `$ ${item.cmdText}\n` : ''}
                            {item.errorText ? `Error: ${item.errorText}\n` : ''}
                            {item.cmdOutput ? item.cmdOutput.slice(0, 1800) : ''}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Compact Always-Visible Outcome Strip (ONLY when terminal AND substantive: checks/errors/reviewer/video) */}
      {isTerminal && hasOutcomeDetails && (
        <div
          data-testid="run-summary-card"
          className={`ag-stage-outcome ${hasIssues ? 'has-issues' : ''}`}
        >
          {(hasIssues || reviewerSummary || failureExplanation) && (
            <div style={{ fontSize: 12, lineHeight: 1.45 }}>
              {hasIssues && (
                <strong>
                  {orchestration?.stage === 'interrupted'
                    ? 'Interrupted when app closed — '
                    : reviewerSummary
                      ? 'Needs attention — '
                      : 'Issue detected — '}
                </strong>
              )}
              {failureExplanation || ''}
              {reviewerSummary ? ` Reviewer: ${reviewerSummary}` : ''}
            </div>
          )}

          {restoredFiles.length > 0 && (
            <div data-testid="safety-guard-notice" className="ag-stage-alert warn">
              Safety Guard automatically restored <strong>{restoredFiles.join(', ')}</strong> after an accidental overwrite.
            </div>
          )}

          {unverifiedClaims.length > 0 && (
            <div data-testid="unverified-claim-warning" className="ag-stage-alert warn">
              <strong>Unverified statement:</strong> {unverifiedClaims[0].reason}
            </div>
          )}

          {checks.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {checks.map((c, idx) => (
                <span
                  key={`${c.name}-${idx}`}
                  className={`ag-stage-check-pill ${c.ok ? 'ok' : 'fail'}`}
                  title={('summary' in c ? c.summary : '') || ('output' in c ? c.output?.slice(0, 120) : '') || ''}
                >
                  {c.ok ? 'PASS' : 'FAIL'} {c.name}
                </span>
              ))}
            </div>
          )}

          {execSummary && (
            <div data-testid="authoritative-execution-strip" className="ag-stage-exec-strip">
              <span><strong>Workspace:</strong> {execSummary.workspaceName}</span>
              <span><strong>Edited:</strong> {execSummary.editedFiles.length || 'None'}</span>
              <span><strong>Tools:</strong> {execSummary.toolsExecuted.length}</span>
              <span>
                <strong>Check:</strong>{' '}
                {execSummary.verification.performed
                  ? execSummary.verification.passed ? 'Passed' : 'Failed'
                  : 'Not run'}
              </span>
            </div>
          )}

          {/* Rich Inline Video Deliverables (video, .gif, .otio + contact sheet + QA gates) */}
          {videoDeliverables.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
              {(showAllDeliverables ? videoDeliverables : videoDeliverables.slice(0, 3)).map((vid) => {
                const lowerPath = (vid.path || vid.name || '').toLowerCase();
                const isGif = lowerPath.endsWith('.gif');
                const isOtio = lowerPath.endsWith('.otio') || lowerPath.endsWith('.otio.json');
                const gates = Array.isArray(vid.gates) ? vid.gates : [];
                const alertGates = gates.filter((g) => {
                  const s = String(g.status || '').toUpperCase();
                  return s === 'FAIL' || s === 'WARN';
                });
                const passGateCount = gates.filter((g) => String(g.status || '').toUpperCase() === 'PASS').length;
                const verdictUpper = String(vid.verdict || '').toUpperCase();
                const verdictClass = /fail/i.test(verdictUpper)
                  ? 'fail'
                  : /warn/i.test(verdictUpper)
                    ? ''
                    : /pass/i.test(verdictUpper)
                      ? 'ok'
                      : alertGates.some((g) => String(g.status || '').toUpperCase() === 'FAIL')
                        ? 'fail'
                        : 'ok';
                const isWarnVerdict = /warn/i.test(verdictUpper) && !/fail/i.test(verdictUpper);

                return (
                  <div key={vid.path} data-testid="generated-video-card" className="ag-video-deliverable-card">
                    {isGif ? (
                      <img
                        src={toMediaUrl(vid.path)}
                        alt={vid.name || 'GIF deliverable'}
                        style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 8, background: '#090D16' }}
                      />
                    ) : isOtio ? (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 8,
                          background: 'var(--md-sys-color-surface-container)',
                          border: '1px solid var(--md-sys-color-outline-variant)'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <Clapperboard size={16} color="var(--md-sys-color-primary)" style={{ flexShrink: 0 }} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              OpenTimelineIO Timeline
                            </div>
                            <div style={{ fontSize: 10.5, opacity: 0.72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {vid.path}
                            </div>
                          </div>
                        </div>
                        <span className="ag-stage-mini-pill">OTIO</span>
                      </div>
                    ) : (
                      <LocalVideoPlayer
                        src={toMediaUrl(vid.path)}
                        filePath={vid.path}
                        maxHeight={260}
                        compact
                        showTransportBar={false}
                      />
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11.5 }}>
                        <Film size={13} />
                        <strong>{vid.name}</strong>
                        {isGif && <span className="ag-stage-mini-pill">GIF</span>}
                        {typeof vid.width === 'number' && typeof vid.height === 'number' && vid.width > 0 && vid.height > 0 && (
                          <span className="ag-stage-mini-pill">
                            {vid.width}×{vid.height}
                            {typeof vid.durationSec === 'number' ? ` · ${vid.durationSec.toFixed(1)}s` : ''}
                          </span>
                        )}
                        {(!vid.width || !vid.height) && typeof vid.durationSec === 'number' && vid.durationSec > 0 && (
                          <span className="ag-stage-mini-pill">{vid.durationSec.toFixed(1)}s</span>
                        )}
                        {vid.profile && <span className="ag-stage-mini-pill">{vid.profile}</span>}
                        {!isOtio && (vid.verdict || gates.length > 0) && (
                          <span
                            className={`ag-stage-check-pill ${verdictClass}`}
                            style={
                              isWarnVerdict
                                ? {
                                    background: 'var(--ag-status-warn-bg, rgba(227, 116, 0, 0.14))',
                                    color: 'var(--ag-status-warn-fg, #a15200)'
                                  }
                                : undefined
                            }
                          >
                            QA: {vid.verdict || (alertGates.length === 0 ? 'PASS' : 'WARN')}
                          </span>
                        )}
                        {gates.length > 0 && (
                          <span className="ag-stage-mini-pill">
                            {passGateCount}/{gates.length} gates
                          </span>
                        )}
                        {vid.hasAudio && typeof vid.meanVolumeDb === 'number' && (
                          <span className="ag-stage-mini-pill">{vid.meanVolumeDb.toFixed(1)} dB</span>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {!isOtio && onOpenFile && (
                          <button
                            type="button"
                            className="m3-btn m3-btn-tonal"
                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                            title="Play in right side panel"
                            onClick={() => onOpenFile(vid.path)}
                          >
                            <Film size={11} />
                            Watch in Panel
                          </button>
                        )}
                        {vid.contactSheetPath && (
                          <button
                            type="button"
                            className="m3-btn m3-btn-outlined"
                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                            onClick={() => setExpandedSheet((cur) => (cur === vid.path ? null : vid.path))}
                          >
                            {expandedSheet === vid.path ? 'Hide Sheet' : 'Contact Sheet'}
                          </button>
                        )}
                        {onOpenVideoStudio && (
                          <button
                            type="button"
                            className="m3-btn m3-btn-outlined"
                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                            onClick={() => onOpenVideoStudio(vid.path)}
                          >
                            <Clapperboard size={11} />
                            Video Studio
                          </button>
                        )}
                        <button
                          type="button"
                          className="m3-btn m3-btn-outlined"
                          style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                          title="Open File Explorer with this video selected"
                          onClick={() => window.gravityAPI?.revealFile?.(vid.path)}
                        >
                          <FolderOpen size={11} />
                          Open Folder
                        </button>
                      </div>
                    </div>

                    {alertGates.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {alertGates.map((g, gIdx) => {
                            const statusUpper = String(g.status || '').toUpperCase();
                            const isFail = statusUpper === 'FAIL';
                            const label = g.name || g.gate || g.id || `Gate ${gIdx + 1}`;
                            return (
                              <span
                                key={`${g.id || label}-${gIdx}`}
                                className={`ag-stage-check-pill ${isFail ? 'fail' : ''}`}
                                title={g.detail || ''}
                                style={
                                  isFail
                                    ? undefined
                                    : {
                                        background: 'var(--ag-status-warn-bg, rgba(227, 116, 0, 0.14))',
                                        color: 'var(--ag-status-warn-fg, #a15200)'
                                      }
                                }
                              >
                                {statusUpper} {label}
                                {g.detail ? `: ${g.detail}` : ''}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {expandedSheet === vid.path && vid.contactSheetPath && (
                      <img
                        src={toMediaUrl(vid.contactSheetPath)}
                        alt={`Contact sheet for ${vid.name}`}
                        style={{ width: '100%', borderRadius: 6, marginTop: 4 }}
                      />
                    )}
                  </div>
                );
              })}

              {videoDeliverables.length > 3 && (
                <button
                  type="button"
                  className="m3-btn m3-btn-outlined"
                  style={{ height: 26, fontSize: 11.5, alignSelf: 'flex-start', padding: '0 10px' }}
                  onClick={() => setShowAllDeliverables((v) => !v)}
                >
                  {showAllDeliverables
                    ? 'Show fewer deliverables'
                    : `+${videoDeliverables.length - 3} more deliverable${videoDeliverables.length - 3 === 1 ? '' : 's'}`}
                </button>
              )}
            </div>
          )}

          {/* Concise Action Buttons (max 3) */}
          {(hasIssues || onOpenReview || onHelpTest) && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 2 }}>
              {hasIssues && onRetry && (
                <button
                  type="button"
                  className="m3-btn m3-btn-filled"
                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                  onClick={onRetry}
                >
                  Try again
                </button>
              )}
              {hasIssues && onSwitchModel && (
                <button
                  type="button"
                  className="m3-btn m3-btn-outlined"
                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                  onClick={onSwitchModel}
                >
                  Switch model
                </button>
              )}
              {onOpenReview && (execSummary?.editedFiles?.length || 0) > 0 && (
                <button
                  type="button"
                  className="m3-btn m3-btn-tonal"
                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                  onClick={onOpenReview}
                >
                  <ExternalLink size={11} />
                  View changes
                </button>
              )}
              {!hasIssues && onHelpTest && (execSummary?.editedFiles?.length || 0) > 0 && (
                <button
                  type="button"
                  className="m3-btn m3-btn-text"
                  style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                  onClick={onHelpTest}
                >
                  Help me test it
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
