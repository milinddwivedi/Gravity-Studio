import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  CheckCircle2,
  Circle,
  Copy,
  FileText,
  Loader2,
  Sparkles,
  Trash2,
  XCircle
} from 'lucide-react';
import type { ArtifactItem, OrchestrationStatus } from '../types';

interface PlanArtifactsPanelProps {
  orchestration: OrchestrationStatus | null;
  artifacts: ArtifactItem[];
  onDeleteArtifact: (artifactId: string) => void;
  onSendArtifactToChat: (artifact: ArtifactItem) => void;
}

export const PlanArtifactsPanel: React.FC<PlanArtifactsPanelProps> = ({
  orchestration,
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 14, gap: 12 }}>
      {/* Live Orchestration Checklist */}
      <div className="m3-card" style={{ padding: 13 }}>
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

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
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

            {orchestration.activeSkills.length > 0 && (
              <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {orchestration.activeSkills.map((sk) => (
                  <span
                    key={sk.slug}
                    style={{
                      fontSize: 10.5,
                      padding: '2px 8px',
                      borderRadius: 9999,
                      background: 'var(--md-sys-color-secondary-container)',
                      color: 'var(--md-sys-color-on-secondary-container)'
                    }}
                  >
                    Skill: {sk.name}
                  </span>
                ))}
              </div>
            )}
          </>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.5 }}>
            Send any task in <strong>Plan &amp; Build</strong> or <strong>Max Team</strong> mode to
            watch the Planner, Builder, and Reviewer steps live here.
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
            padding: 18,
            textAlign: 'center',
            fontSize: 12.5,
            color: 'var(--md-sys-color-on-surface-variant)'
          }}
        >
          <FileText size={24} style={{ marginBottom: 6, opacity: 0.7 }} />
          <div>Plans and verification reports created by your AI team appear here automatically.</div>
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
                  padding: '8px 12px',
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
                    style={{ height: 26, fontSize: 11 }}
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
                    style={{ height: 26, padding: '0 8px', fontSize: 11 }}
                    onClick={() => onSendArtifactToChat(selectedArtifact)}
                  >
                    Discuss
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 26, height: 26 }}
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
