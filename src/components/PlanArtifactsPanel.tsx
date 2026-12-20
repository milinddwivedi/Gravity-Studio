import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Download,
  FileText,
  GitBranch,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle
} from 'lucide-react';
import type { ArtifactItem, OrchestrationStatus, VerificationResult } from '../types';

interface PlanArtifactsPanelProps {
  orchestration: OrchestrationStatus | null;
  isBusy?: boolean;
  onClearOrchestration?: () => void;
  verification: VerificationResult | null;
  onRunVerificationNow: () => void;
  verifyingNow: boolean;
  artifacts: ArtifactItem[];
  onDeleteArtifact: (artifactId: string) => void;
  onSendArtifactToChat: (artifact: ArtifactItem) => void;
  onSendTextToChat?: (text: string) => void;
  onOpenReviewTab?: () => void;
  onRefreshArtifacts?: () => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

export const PlanArtifactsPanel: React.FC<PlanArtifactsPanelProps> = ({
  orchestration,
  isBusy = true,
  onClearOrchestration,
  verification,
  onRunVerificationNow,
  verifyingNow,
  artifacts,
  onDeleteArtifact,
  onSendArtifactToChat,
  onSendTextToChat,
  onOpenReviewTab,
  onRefreshArtifacts,
  onNotify
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [expandedCheck, setExpandedCheck] = useState<string | null>(null);
  const [artifactSearch, setArtifactSearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (selectedId && !artifacts.some((a) => a.id === selectedId)) {
      setSelectedId(null);
    }
    setConfirmDeleteId(null);
  }, [artifacts, selectedId]);

  useEffect(() => {
    setExpandedCheck(null);
  }, [verification?.timestamp]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const qArt = artifactSearch.trim().toLowerCase();
  const filteredArtifacts = artifacts.filter(
    (a) =>
      !qArt ||
      a.title.toLowerCase().includes(qArt) ||
      a.kind.toLowerCase().includes(qArt) ||
      a.content.toLowerCase().includes(qArt)
  );
  const selectedArtifact =
    filteredArtifacts.find((a) => a.id === selectedId) || filteredArtifacts[0] || null;

  const steps = orchestration?.steps || [];
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const pct = steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 10, gap: 8 }}>
      {/* Live Orchestration Checklist (only shown when a run is active or has finished state) */}
      {orchestration && (
      <div className="m3-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5 }}>
            <Sparkles size={15} color="var(--md-sys-color-primary)" />
            Live Orchestration Progress
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {orchestration && (
              <span
                style={{
                  fontSize: 10.5,
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: 9999,
                  background:
                    orchestration.stage === 'done'
                      ? 'var(--md-sys-color-tertiary-container)'
                      : orchestration.stage === 'cancelled' || orchestration.stage === 'error'
                        ? 'var(--md-sys-color-error-container)'
                        : 'var(--md-sys-color-primary-container)',
                  color:
                    orchestration.stage === 'done'
                      ? 'var(--md-sys-color-on-tertiary-container)'
                      : orchestration.stage === 'cancelled' || orchestration.stage === 'error'
                        ? 'var(--md-sys-color-on-error-container)'
                        : 'var(--md-sys-color-on-primary-container)'
                }}
              >
                {orchestration.stage === 'done'
                  ? 'Done'
                  : orchestration.stage === 'cancelled'
                    ? 'Stopped'
                    : orchestration.stage === 'error'
                      ? 'Error'
                      : isBusy
                        ? 'Running'
                        : 'Paused'}
              </span>
            )}
            {steps.length > 0 && (
              <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-sys-color-primary)' }}>
                {pct}%
              </span>
            )}
            {orchestration && !isBusy && onClearOrchestration && (
              <button
                className="m3-chip"
                style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                onClick={onClearOrchestration}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {orchestration ? (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {orchestration?.autoRoutedAgent && (
                <span
                  title={`${orchestration.autoRoutedAgent.reason}${
                    orchestration.autoRoutedAgent.consideredCount
                      ? ` (${orchestration.autoRoutedAgent.consideredCount} agents evaluated)`
                      : ''
                  }`}
                  style={{
                    fontSize: 10.5,
                    fontWeight: 500,
                    padding: '1px 7px',
                    borderRadius: 9999,
                    background: 'var(--md-sys-color-surface-container-high)',
                    color: 'var(--md-sys-color-on-surface-variant)',
                    maxWidth: 140,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  Auto → {orchestration.autoRoutedAgent.name}
                </span>
              )}
              <span style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {orchestration.focusText}
              </span>
            </div>

            {steps.length > 0 && (
              <div
                style={{
                  height: 6,
                  borderRadius: 9999,
                  background: 'var(--md-sys-color-surface-container-highest)',
                  overflow: 'hidden',
                  marginBottom: 10
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    background: 'var(--md-sys-color-primary)',
                    transition: 'width 240ms ease'
                  }}
                />
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {steps.map((st) => (
                <div
                  key={st.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 12
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                    {st.status === 'done' ? (
                      <CheckCircle2 size={14} color="var(--md-sys-color-tertiary)" />
                    ) : st.status === 'in_progress' &&
                      isBusy &&
                      orchestration.stage !== 'cancelled' &&
                      orchestration.stage !== 'error' ? (
                      <Loader2 size={14} className="pulse-dot" color="var(--md-sys-color-primary)" />
                    ) : st.status === 'error' ||
                      (st.status === 'in_progress' &&
                        (orchestration.stage === 'cancelled' || orchestration.stage === 'error')) ? (
                      <XCircle size={14} color="var(--md-sys-color-error)" />
                    ) : (
                      <Circle size={14} color="var(--md-sys-color-outline)" />
                    )}
                    <span style={{ fontWeight: st.status === 'in_progress' ? 600 : 400 }}>
                      {st.title}
                    </span>
                  </div>
                  <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {st.model.split('/').pop()}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.45 }}>
            Send any task in <strong>Plan &amp; Build</strong> or <strong>Max Team</strong> mode to
            watch Planner, Builder, Verification Gate, and Full-Diff Review live here.
          </div>
        )}
      </div>
      )}

      {/* Ground-Truth Auto-Check Card */}
      <div className="m3-card" style={{ padding: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: verification ? 6 : 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
            <ShieldCheck size={14} color={verification?.ok === false ? 'var(--md-sys-color-error)' : 'var(--md-sys-color-tertiary)'} />
            Auto-Check (Build &amp; Tests)
          </div>
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 25, padding: '0 9px', fontSize: 11 }}
            disabled={verifyingNow}
            onClick={onRunVerificationNow}
          >
            <Play size={11} />
            {verifyingNow ? 'Running...' : 'Check Now'}
          </button>
        </div>

        {verification ? (
          <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {verification.checks.map((c) => (
                <button
                  key={c.name}
                  onClick={() => setExpandedCheck((cur) => (cur === c.name ? null : c.name))}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '3px 9px',
                    borderRadius: 9999,
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: 11,
                    fontWeight: 600,
                    background: c.ok
                      ? 'var(--md-sys-color-tertiary-container)'
                      : 'var(--md-sys-color-error-container)',
                    color: c.ok
                      ? 'var(--md-sys-color-on-tertiary-container)'
                      : 'var(--md-sys-color-on-error-container)'
                  }}
                  title="Click to inspect command output"
                >
                  {c.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                  {c.name} ({(c.durationMs / 1000).toFixed(1)}s)
                </button>
              ))}
            </div>
            {expandedCheck && (
              <pre
                style={{
                  margin: '4px 0 0',
                  padding: 8,
                  borderRadius: 8,
                  background: 'var(--md-sys-color-surface-container)',
                  fontFamily: 'var(--md-font-mono)',
                  fontSize: 10.5,
                  maxHeight: 120,
                  overflowY: 'auto',
                  whiteSpace: 'pre-wrap'
                }}
              >
                {verification.checks.find((c) => c.name === expandedCheck)?.output || '(No output)'}
              </pre>
            )}
            {!verification.ok && !verification.checks.some((c) => !c.ok) && verification.summary && (
              <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-error)' }}>{verification.summary}</div>
            )}
            {orchestration?.verificationSummary?.hookWarnings &&
              orchestration.verificationSummary.hookWarnings.length > 0 && (
                <div
                  style={{
                    fontSize: 11,
                    padding: '5px 8px',
                    borderRadius: 8,
                    background: 'var(--ag-status-warn-bg)',
                    color: 'var(--ag-status-warn-fg)',
                    border: '1px solid var(--ag-status-warn-border)'
                  }}
                >
                  Hook warning: {orchestration.verificationSummary.hookWarnings.join(' · ')}
                </div>
              )}
            {verification.gitDiff?.isGit && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <GitBranch size={12} />
                  {onOpenReviewTab ? (
                    <button
                      onClick={onOpenReviewTab}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        padding: 0,
                        color: 'var(--md-sys-color-primary)',
                        cursor: 'pointer',
                        fontSize: 11.5,
                        textDecoration: 'underline'
                      }}
                    >
                      {verification.gitDiff.changedFiles.length} uncommitted file(s) inspected in review
                    </button>
                  ) : (
                    <span>
                      {verification.gitDiff.changedFiles.length} uncommitted file(s) inspected in review
                    </span>
                  )}
                </span>
                {!verification.ok && verification.checks.some((c) => !c.ok) && onSendTextToChat && (
                  <button
                    className="m3-chip"
                    style={{ height: 22, fontSize: 10.5, padding: '0 8px', color: 'var(--md-sys-color-error)' }}
                    onClick={() => {
                      const failedText = verification.checks
                        .filter((c) => !c.ok)
                        .map((c) => `### ${c.command} (exit ${c.exitCode})\n\`\`\`\n${c.output.slice(-2200)}\n\`\`\``)
                        .join('\n\n');
                      onSendTextToChat(`Fix these failed Auto-Check verification checks:\n\n${failedText}`);
                    }}
                  >
                    <Send size={10} /> Fix Errors in Chat
                  </button>
                )}
              </div>
            )}
            {!verification.gitDiff?.isGit && !verification.ok && verification.checks.some((c) => !c.ok) && onSendTextToChat && (
              <div>
                <button
                  className="m3-chip"
                  style={{ height: 22, fontSize: 10.5, padding: '0 8px', color: 'var(--md-sys-color-error)' }}
                  onClick={() => {
                    const failedText = verification.checks
                      .filter((c) => !c.ok)
                      .map((c) => `### ${c.command} (exit ${c.exitCode})\n\`\`\`\n${c.output.slice(-2200)}\n\`\`\``)
                      .join('\n\n');
                    onSendTextToChat(`Fix these failed Auto-Check verification checks:\n\n${failedText}`);
                  }}
                >
                  <Send size={10} /> Fix Errors in Chat
                </button>
              </div>
            )}
          </div>
        ) : (
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Runs real Node (<code>typecheck</code>/<code>build</code>) or Python (<code>py_compile</code>) checks plus Git diff review.
          </div>
        )}
      </div>

      {/* Saved Artifacts */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Saved Plans &amp; Reviews ({artifacts.length})
          </span>
          {onRefreshArtifacts && (
            <button
              className="m3-icon-btn"
              style={{ width: 22, height: 22 }}
              onClick={onRefreshArtifacts}
              title="Refresh saved plans and reviews"
            >
              <RefreshCw size={11} />
            </button>
          )}
        </div>
        {artifacts.length > 0 && (
          <div style={{ position: 'relative', width: 150 }}>
            <Search size={11} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--md-sys-color-on-surface-variant)' }} />
            <input
              className="m3-input"
              style={{ height: 24, fontSize: 11, paddingLeft: 24, paddingRight: artifactSearch ? 22 : 8, borderRadius: 9999 }}
              placeholder="Filter..."
              value={artifactSearch}
              onChange={(e) => setArtifactSearch(e.target.value)}
            />
            {artifactSearch && (
              <button
                className="m3-icon-btn"
                style={{ position: 'absolute', right: 3, top: '50%', transform: 'translateY(-50%)', width: 18, height: 18, fontSize: 11 }}
                onClick={() => setArtifactSearch('')}
                title="Clear filter"
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>

      {filteredArtifacts.length === 0 ? (
        <div
          className="m3-card"
          style={{
            padding: 16,
            textAlign: 'center',
            fontSize: 12,
            color: 'var(--md-sys-color-on-surface-variant)',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6
          }}
        >
          <FileText size={22} style={{ opacity: 0.7 }} />
          {artifacts.length > 0 && qArt ? (
            <>
              <div>No saved plans match &ldquo;{artifactSearch.trim()}&rdquo;.</div>
              <button
                className="m3-btn m3-btn-tonal"
                style={{ height: 26, fontSize: 11, padding: '0 10px' }}
                onClick={() => setArtifactSearch('')}
              >
                Clear Filter
              </button>
            </>
          ) : (
            <div>Plans and verification reports appear here automatically.</div>
          )}
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            {filteredArtifacts.map((art) => {
              const isSel = art.id === selectedArtifact?.id;
              return (
                <button
                  key={art.id}
                  className={`m3-chip ${isSel ? 'active' : ''}`}
                  style={{ borderRadius: 9999, fontSize: 11.5 }}
                  onClick={() => setSelectedId(art.id)}
                >
                  <FileText size={12} />
                  <span style={{ maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {art.title}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedArtifact && (
            <div
              className="m3-card"
              style={{
                flex: 1,
                minHeight: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden'
              }}
            >
              <div
                style={{
                  padding: '7px 12px',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  background: 'var(--md-sys-color-surface-container)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8
                }}
              >
                <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {selectedArtifact.title}
                </span>
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <button
                    className="m3-chip"
                    style={{ height: 25, fontSize: 11 }}
                    onClick={() => {
                      navigator.clipboard.writeText(selectedArtifact.content).catch(() => {});
                      setCopied(true);
                      onNotify?.('Copied artifact to clipboard', 'success');
                      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
                      copyTimerRef.current = setTimeout(() => setCopied(false), 1400);
                    }}
                  >
                    {copied ? <Check size={11} /> : <Copy size={11} />} {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    title="Export artifact to Markdown"
                    onClick={() => {
                      const rawName = selectedArtifact.id || 'artifact.md';
                      const dlName = rawName.endsWith('.md') ? rawName : `${rawName}.md`;
                      const blob = new Blob([selectedArtifact.content], { type: 'text/markdown;charset=utf-8' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = dlName;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    <Download size={12} />
                  </button>
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 25, padding: '0 8px', fontSize: 11 }}
                    onClick={() => onSendArtifactToChat(selectedArtifact)}
                  >
                    Discuss
                  </button>
                  {confirmDeleteId === selectedArtifact.id ? (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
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
                          onDeleteArtifact(selectedArtifact.id);
                          setConfirmDeleteId(null);
                          onNotify?.('Artifact deleted', 'info');
                        }}
                      >
                        Delete
                      </button>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 24, padding: '0 6px', fontSize: 10.5 }}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 25, height: 25 }}
                      onClick={() => setConfirmDeleteId(selectedArtifact.id)}
                      title="Delete artifact"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
              </div>
              <div className="md-prose" style={{ flex: 1, overflowY: 'auto', padding: 12, fontSize: 12.5 }}>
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
                  {selectedArtifact.content}
                </ReactMarkdown>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
