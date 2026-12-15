import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  CheckCircle2,
  Circle,
  Copy,
  FileText,
  GitBranch,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle
} from 'lucide-react';
import type { ArtifactItem, OrchestrationStatus, VerificationResult } from '../types';

interface PlanArtifactsPanelProps {
  orchestration: OrchestrationStatus | null;
  verification: VerificationResult | null;
  onRunVerificationNow: () => void;
  verifyingNow: boolean;
  artifacts: ArtifactItem[];
  onDeleteArtifact: (artifactId: string) => void;
  onSendArtifactToChat: (artifact: ArtifactItem) => void;
}

export const PlanArtifactsPanel: React.FC<PlanArtifactsPanelProps> = ({
  orchestration,
  verification,
  onRunVerificationNow,
  verifyingNow,
  artifacts,
  onDeleteArtifact,
  onSendArtifactToChat
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const selectedArtifact =
    artifacts.find((a) => a.id === selectedId) || artifacts[0] || null;

  const steps = orchestration?.steps || [];
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const pct = steps.length > 0 ? Math.round((doneCount / steps.length) * 100) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 14, gap: 10 }}>
      {/* Live Orchestration Checklist */}
      <div className="m3-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13.5 }}>
            <Sparkles size={15} color="var(--md-sys-color-primary)" />
            Live Orchestration Progress
          </div>
          {steps.length > 0 && (
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-sys-color-primary)' }}>
              {pct}%
            </span>
          )}
        </div>

        {orchestration ? (
          <>
            <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 8 }}>
              {orchestration.focusText}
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
                    ) : st.status === 'in_progress' ? (
                      <Loader2 size={14} className="pulse-dot" color="var(--md-sys-color-primary)" />
                    ) : st.status === 'error' ? (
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

      {/* Ground-Truth Verification Gate Card */}
      <div className="m3-card" style={{ padding: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 }}>
            <ShieldCheck size={15} color={verification?.ok === false ? 'var(--md-sys-color-error)' : 'var(--md-sys-color-tertiary)'} />
            Verification Gate
          </div>
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
            disabled={verifyingNow}
            onClick={onRunVerificationNow}
          >
            <Play size={11} />
            {verifyingNow ? 'Running...' : 'Verify Now'}
          </button>
        </div>

        {verification ? (
          <div style={{ fontSize: 12, display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {verification.checks.map((c) => (
                <span
                  key={c.name}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '2px 8px',
                    borderRadius: 9999,
                    fontSize: 11,
                    fontWeight: 600,
                    background: c.ok
                      ? 'var(--md-sys-color-tertiary-container)'
                      : 'var(--md-sys-color-error-container)',
                    color: c.ok
                      ? 'var(--md-sys-color-on-tertiary-container)'
                      : 'var(--md-sys-color-on-error-container)'
                  }}
                >
                  {c.ok ? <CheckCircle2 size={11} /> : <XCircle size={11} />}
                  {c.name} ({(c.durationMs / 1000).toFixed(1)}s)
                </span>
              ))}
            </div>
            {verification.gitDiff?.isGit && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                <GitBranch size={12} />
                <span>
                  {verification.gitDiff.changedFiles.length} uncommitted file(s) inspected in review
                </span>
              </div>
            )}
          </div>
        ) : (
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Runs real <code>typecheck</code> &amp; <code>build</code> checks plus full Git diff review.
          </div>
        )}
      </div>

      {/* Saved Artifacts */}
      <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Saved Plans &amp; Reviews ({artifacts.length})
      </div>

      {artifacts.length === 0 ? (
        <div
          className="m3-card"
          style={{
            padding: 16,
            textAlign: 'center',
            fontSize: 12,
            color: 'var(--md-sys-color-on-surface-variant)'
          }}
        >
          <FileText size={22} style={{ marginBottom: 5, opacity: 0.7 }} />
          <div>Plans and verification reports appear here automatically.</div>
        </div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 2 }}>
            {artifacts.map((art) => {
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
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    className="m3-chip"
                    style={{ height: 25, fontSize: 11 }}
                    onClick={() => {
                      navigator.clipboard.writeText(selectedArtifact.content).catch(() => {});
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1400);
                    }}
                  >
                    <Copy size={11} /> {copied ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 25, padding: '0 8px', fontSize: 11 }}
                    onClick={() => onSendArtifactToChat(selectedArtifact)}
                  >
                    Discuss
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    onClick={() => onDeleteArtifact(selectedArtifact.id)}
                    title="Delete artifact"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
              <div className="md-prose" style={{ flex: 1, overflowY: 'auto', padding: 12, fontSize: 12.5 }}>
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{selectedArtifact.content}</ReactMarkdown>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
