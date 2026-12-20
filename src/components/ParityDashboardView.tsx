import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import type { ParityDashboardData, ParityStatus } from '../types';

const STATUS_COLORS: Record<ParityStatus, { bg: string; fg: string }> = {
  Working: { bg: 'var(--md-sys-color-tertiary-container)', fg: 'var(--md-sys-color-on-tertiary-container)' },
  Partial: { bg: 'var(--md-sys-color-secondary-container)', fg: 'var(--md-sys-color-on-secondary-container)' },
  Broken: { bg: 'var(--md-sys-color-error-container)', fg: 'var(--md-sys-color-on-error-container)' },
  Missing: { bg: 'var(--md-sys-color-surface-container-highest)', fg: 'var(--md-sys-color-on-surface-variant)' },
  Unverified: { bg: 'var(--md-sys-color-surface-container)', fg: 'var(--md-sys-color-on-surface-variant)' }
};

interface ParityDashboardViewProps {
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

export const ParityDashboardView: React.FC<ParityDashboardViewProps> = ({ onNotify }) => {
  const [data, setData] = useState<ParityDashboardData | null>(null);
  const [statusFilter, setStatusFilter] = useState<'All' | ParityStatus>('All');
  const [search, setSearch] = useState('');
  const [runningTests, setRunningTests] = useState(false);
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await window.gravityAPI.getParityDashboard();
      setData(res);
    } catch (err: any) {
      onNotify?.(err?.message || 'Could not load parity dashboard', 'info');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleRunTests = async () => {
    setRunningTests(true);
    try {
      await window.gravityAPI.runRegressionTests();
      await load();
    } finally {
      setRunningTests(false);
    }
  };

  const features = data?.matrix?.features || [];
  const counts = {
    Working: features.filter((f) => f.status === 'Working').length,
    Partial: features.filter((f) => f.status === 'Partial').length,
    Broken: features.filter((f) => f.status === 'Broken').length,
    Missing: features.filter((f) => f.status === 'Missing').length,
    Unverified: features.filter((f) => f.status === 'Unverified').length
  };

  const filtered = features.filter((f) => {
    if (statusFilter !== 'All' && f.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      f.id.toLowerCase().includes(q) ||
      f.name.toLowerCase().includes(q) ||
      f.category.toLowerCase().includes(q) ||
      f.evidence.toLowerCase().includes(q)
    );
  });

  const telemetry = data?.telemetry;
  const tests = data?.testResults?.tests || [];
  const defects = data?.matrix?.releaseDefects || { P0: 0, P1: 0, P2: 0, P3: 0 };

  return (
    <main className="center-stage" data-testid="parity-dashboard" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 18,
          flexWrap: 'wrap'
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 22, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={22} color="var(--md-sys-color-primary)" />
            Antigravity Parity &amp; Quality Dashboard
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Live evidence-based parity tracker against {data?.matrix?.referenceVersion || 'Antigravity'}.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="m3-btn m3-btn-outlined" onClick={load}>
            <RefreshCw size={14} /> Refresh
          </button>
          <button
            className="m3-btn m3-btn-outlined"
            onClick={() => {
              if (!data?.matrix) return;
              const md = [
                `# Antigravity Parity Report (${new Date().toLocaleDateString()})`,
                `Working: ${counts.Working}/${features.length} | Partial: ${counts.Partial} | Broken: ${counts.Broken} | Missing: ${counts.Missing}`,
                '',
                ...features.map((f) => `- [${f.status}] **${f.id} ${f.name}**: ${f.evidence}`)
              ].join('\n');
              const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `parity-report-${new Date().toISOString().slice(0, 10)}.md`;
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download size={14} /> Export Report
          </button>
          <button
            className="m3-btn m3-btn-filled"
            disabled={runningTests}
            onClick={handleRunTests}
          >
            <Play size={14} />
            {runningTests ? 'Running Checks...' : 'Run Self-Test Suite'}
          </button>
        </div>
      </div>

      {/* KPI Summary Grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))',
          gap: 10,
          marginBottom: 16
        }}
      >
        <div className="m3-card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>Working Parity</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: 'var(--md-sys-color-tertiary)' }}>
            {counts.Working} / {features.length}
          </div>
          {features.length > 0 && (
            <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 2 }}>
              {Math.round((counts.Working / features.length) * 100)}% verified working
            </div>
          )}
        </div>
        <div className="m3-card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>Partial / Missing</div>
          <div style={{ fontSize: 24, fontWeight: 700 }}>
            {counts.Partial + counts.Missing}
          </div>
        </div>
        <div className="m3-card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>Broken</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: counts.Broken > 0 ? 'var(--md-sys-color-error)' : 'var(--md-sys-color-tertiary)' }}>
            {counts.Broken}
          </div>
        </div>
        <div className="m3-card" style={{ padding: 14 }}>
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>Release Readiness</div>
          <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6 }}>
            P0: {defects.P0} · P1: {defects.P1} · P2: {defects.P2} · P3: {defects.P3}
          </div>
        </div>
      </div>

      {/* Telemetry & Test Suite Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12, marginBottom: 18 }}>
        <div className="m3-card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 7, fontWeight: 600, fontSize: 14, marginBottom: 8 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Activity size={16} color="var(--md-sys-color-primary)" />
              Agent Reliability &amp; Verification Gate
            </span>
            <button
              className="m3-icon-btn"
              style={{ width: 24, height: 24 }}
              title="Reset telemetry counters"
              onClick={async () => {
                await window.gravityAPI.resetTelemetry();
                await load();
              }}
            >
              <RotateCcw size={12} />
            </button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, fontSize: 12.5 }}>
            <div>Total Orchestrated Runs: <strong>{telemetry?.totalRuns || 0}</strong></div>
            <div>Successful Runs: <strong>{telemetry?.successfulRuns || 0}</strong></div>
            <div>Verification Passes: <strong>{telemetry?.verificationPasses || 0}</strong></div>
            <div>Auto-Fix Recoveries: <strong>{telemetry?.autoFixRecoveries || 0}</strong></div>
            <div>Model Failovers: <strong>{telemetry?.failovers || 0}</strong></div>
            <div>Failed Runs: <strong>{telemetry?.failedRuns || 0}</strong></div>
          </div>
        </div>

        <div className="m3-card" style={{ padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>Automated Regression Tests</span>
            {data?.testResults?.runAt && (
              <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {new Date(data.testResults.runAt).toLocaleTimeString()}
              </span>
            )}
          </div>
          {tests.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
              Click <strong>Run Self-Test Suite</strong> above to execute real checks.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 140, overflowY: 'auto' }}>
              {tests.map((t: any) => {
                const isSkipped = t.status === 'skipped';
                const isPass = t.ok === true || t.status === 'pass';
                const isOpen = expandedTestId === t.id;
                return (
                  <div key={t.id}>
                    <button
                      onClick={() => setExpandedTestId(isOpen ? null : t.id)}
                      style={{
                        width: '100%',
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        padding: '2px 0',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 7,
                        fontSize: 12,
                        textAlign: 'left',
                        color: 'inherit'
                      }}
                    >
                      {isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      {isSkipped ? (
                        <span
                          style={{
                            width: 14,
                            height: 14,
                            borderRadius: '50%',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: 10,
                            color: 'var(--md-sys-color-on-surface-variant)',
                            border: '1px solid var(--md-sys-color-outline)'
                          }}
                        >
                          -
                        </span>
                      ) : isPass ? (
                        <CheckCircle2 size={14} color="var(--md-sys-color-tertiary)" />
                      ) : (
                        <XCircle size={14} color="var(--md-sys-color-error)" />
                      )}
                      <span style={{ fontWeight: 600 }}>{t.id}</span>
                      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.name}{isSkipped ? ' (skipped)' : ''}
                      </span>
                    </button>
                    {isOpen && t.detail && (
                      <div style={{ fontSize: 11, paddingLeft: 24, color: 'var(--md-sys-color-on-surface-variant)', fontFamily: 'var(--md-font-mono)' }}>
                        {t.detail} {typeof t.durationMs === 'number' ? `(${t.durationMs}ms)` : ''}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Filter + Search */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(['All', 'Working', 'Partial', 'Broken', 'Missing'] as const).map((st) => (
            <button
              key={st}
              className={`m3-chip ${statusFilter === st ? 'active' : ''}`}
              style={{ borderRadius: 9999 }}
              onClick={() => setStatusFilter(st)}
            >
              {st}
            </button>
          ))}
        </div>
        <div style={{ position: 'relative', width: 230 }}>
          <Search size={14} style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--md-sys-color-on-surface-variant)' }} />
          <input
            className="m3-input"
            style={{ height: 34, paddingLeft: 32, borderRadius: 9999, fontSize: 12.5 }}
            placeholder="Filter parity rows..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Feature Parity Matrix List */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map((item) => {
          const badgeStyle = STATUS_COLORS[item.status] || STATUS_COLORS.Unverified;
          return (
            <div key={item.id} className="m3-card" style={{ padding: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <code style={{ fontSize: 11.5, fontWeight: 700 }}>{item.id}</code>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{item.name}</span>
                  <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    ({item.category} · {item.severity})
                  </span>
                </div>
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    padding: '3px 10px',
                    borderRadius: 9999,
                    background: badgeStyle.bg,
                    color: badgeStyle.fg
                  }}
                >
                  {item.status}
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.5 }}>
                <div><strong>Reference:</strong> {item.reference}</div>
                <div><strong>Current:</strong> {item.current}</div>
                <div><strong>Evidence:</strong> {item.evidence} {item.testId ? `(Test: ${item.testId})` : ''}</div>
                {item.missing && item.missing !== 'None' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                    <AlertTriangle size={12} />
                    <span><strong>Remaining Gap:</strong> {item.missing}</span>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
};
