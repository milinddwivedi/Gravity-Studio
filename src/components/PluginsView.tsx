import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  Info,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
  X,
  XCircle
} from 'lucide-react';
import type { PluginIntegrationItem, SkillItem } from '../types';
import { PluginDetailModal, type PluginDetailTab } from './PluginDetailModal';

type FeedbackTone = 'info' | 'success' | 'warning' | 'error';

interface PluginsViewProps {
  skills?: SkillItem[];
  attachedSkillIds?: string[];
  onToggleSkill?: (slug: string) => void;
  onRunQuickPrompt?: (prompt: string) => void;
  initialPluginId?: string | null;
  initialPluginTab?: PluginDetailTab;
  onClearInitialPluginId?: () => void;
  onPluginsChanged?: (plugins: PluginIntegrationItem[]) => void;
}

function getStatusMeta(p: PluginIntegrationItem): {
  label: string;
  subtitle: string;
  bg: string;
  fg: string;
  border: string;
  icon: 'ok' | 'warn' | 'err' | 'off';
} {
  switch (p.runtimeStatus) {
    case 'connected':
      return {
        label: 'Live in Chat',
        subtitle: p.toolCount
          ? `Connected in OpenCode (${p.toolCount} tools)`
          : 'Connected & ready in OpenCode chat',
        bg: 'var(--ag-status-ok-bg)',
        fg: 'var(--ag-status-ok-fg)',
        border: 'var(--ag-status-ok-border)',
        icon: 'ok'
      };
    case 'needs_auth':
      return {
        label: 'Needs Auth',
        subtitle: 'Configured, but authentication was rejected',
        bg: 'var(--ag-status-warn-bg)',
        fg: 'var(--ag-status-warn-fg)',
        border: 'var(--ag-status-warn-border)',
        icon: 'warn'
      };
    case 'error':
      return {
        label: 'Error',
        subtitle: 'Failed to connect to MCP server',
        bg: 'var(--ag-status-err-bg)',
        fg: 'var(--ag-status-err-fg)',
        border: 'var(--ag-status-err-border)',
        icon: 'err'
      };
    case 'cli_only':
      return {
        label: 'CLI Only',
        subtitle: 'Signed in via gh CLI — enable MCP for chat tools',
        bg: 'var(--ag-status-warn-bg)',
        fg: 'var(--ag-status-warn-fg)',
        border: 'var(--ag-status-warn-border)',
        icon: 'warn'
      };
    case 'saved_not_loaded':
      return {
        label: 'Waiting for Engine',
        subtitle: 'In opencode.json — run Test Live Connections or Restart Engine',
        bg: 'rgba(110, 119, 129, 0.14)',
        fg: 'var(--md-sys-color-on-surface-variant)',
        border: 'var(--md-sys-color-outline-variant)',
        icon: 'warn'
      };
    case 'disabled':
      return {
        label: 'Disabled',
        subtitle: p.hasToken ? 'Token saved locally — MCP disabled' : 'MCP disabled',
        bg: 'rgba(110, 119, 129, 0.12)',
        fg: 'var(--md-sys-color-on-surface-variant)',
        border: 'var(--md-sys-color-outline-variant)',
        icon: 'off'
      };
    default:
      return {
        label: 'Not Connected',
        subtitle: 'Not configured yet',
        bg: 'rgba(110, 119, 129, 0.10)',
        fg: 'var(--md-sys-color-on-surface-variant)',
        border: 'var(--md-sys-color-outline-variant)',
        icon: 'off'
      };
  }
}

export const PluginsView: React.FC<PluginsViewProps> = ({
  skills = [],
  attachedSkillIds = [],
  onToggleSkill,
  onRunQuickPrompt,
  initialPluginId,
  initialPluginTab = 'overview',
  onClearInitialPluginId,
  onPluginsChanged
}) => {
  const [plugins, setPlugins] = useState<PluginIntegrationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [ghStatus, setGhStatus] = useState<{ installed: boolean; loggedIn: boolean; username: string; summary: string } | null>(null);
  const [category, setCategory] = useState<'all' | 'git' | 'cloud' | 'database' | 'browser' | 'docs' | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [tokenInputs, setTokenInputs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: FeedbackTone } | null>(null);
  const [needsRestart, setNeedsRestart] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [engineMcpAvailable, setEngineMcpAvailable] = useState(false);
  const loadSeqRef = useRef(0);
  const onPluginsChangedRef = useRef(onPluginsChanged);
  onPluginsChangedRef.current = onPluginsChanged;

  // Plugin Detail Modal state (AntiGravity-style drawer)
  const [selectedPluginId, setSelectedPluginId] = useState<string | null>(null);
  const [selectedPluginTab, setSelectedPluginTab] = useState<PluginDetailTab>('overview');

  // Add Custom MCP state
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customType, setCustomType] = useState<'remote' | 'local'>('remote');
  const [customUrl, setCustomUrl] = useState('');
  const [customCmd, setCustomCmd] = useState('');
  const [configPreview, setConfigPreview] = useState<string | null>(null);
  const [restartingEngine, setRestartingEngine] = useState(false);

  const applyResponse = useCallback((res: any) => {
    if (res?.plugins) {
      setPlugins(res.plugins);
      onPluginsChangedRef.current?.(res.plugins);
    }
    if (res?.githubCli) setGhStatus(res.githubCli);
    if (typeof res?.engineMcpAvailable === 'boolean') setEngineMcpAvailable(res.engineMcpAvailable);
    if (res?.checkedAt) setLastCheckedAt(res.checkedAt);
    if (res?.autoRestarted) {
      setNeedsRestart(false);
    } else if (typeof res?.needsRestart === 'boolean') {
      setNeedsRestart(res.needsRestart);
    }
  }, []);

  const load = useCallback(
    async (liveProbe = false) => {
      const seq = ++loadSeqRef.current;
      if (liveProbe) setProbing(true);
      try {
        const res = await window.gravityAPI.listPlugins(liveProbe ? { liveProbe: true } : undefined);
        if (seq !== loadSeqRef.current) return;
        applyResponse(res);
        if (liveProbe) {
          const list: PluginIntegrationItem[] = res?.plugins || [];
          const liveCount = list.filter((p) => p.runtimeStatus === 'connected').length;
          const issueCount = list.filter((p) => p.runtimeStatus === 'needs_auth' || p.runtimeStatus === 'error').length;
          setFeedback({
            text: `Live check complete: ${liveCount} MCP server${liveCount === 1 ? '' : 's'} connected in chat${issueCount > 0 ? `, ${issueCount} need attention` : ''}.`,
            tone: issueCount > 0 ? 'warning' : 'success'
          });
        }
      } catch (err: any) {
        if (seq !== loadSeqRef.current) return;
        setFeedback({ text: `Could not load plugins: ${err?.message || 'Unknown error'}`, tone: 'error' });
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          if (liveProbe) setProbing(false);
        }
      }
    },
    [applyResponse]
  );

  useEffect(() => {
    load(false);
  }, [load]);

  useEffect(() => {
    if (initialPluginId) {
      setSelectedPluginId(initialPluginId);
      setSelectedPluginTab(initialPluginTab || 'overview');
      onClearInitialPluginId?.();
    }
  }, [initialPluginId, initialPluginTab, onClearInitialPluginId]);

  const handleRestartEngine = async () => {
    setRestartingEngine(true);
    setFeedback(null);
    try {
      const res = await window.gravityAPI.restartEngine();
      if (res?.ok) {
        setNeedsRestart(false);
        await new Promise((r) => setTimeout(r, 1500));
        await load(true);
        setFeedback({
          text: 'OpenCode engine restarted and live MCP statuses refreshed.',
          tone: 'info'
        });
      } else {
        setFeedback({ text: res?.error || 'Engine restart failed.', tone: 'error' });
      }
    } finally {
      setRestartingEngine(false);
    }
  };

  const handleToggleMcp = async (plugin: PluginIntegrationItem) => {
    setBusyId(plugin.id);
    setFeedback(null);
    try {
      const nextEnabled = !plugin.mcpEnabled;
      const res = await window.gravityAPI.togglePluginMcp({
        pluginId: plugin.id,
        enabled: nextEnabled
      });
      applyResponse(res);
      if (!res?.ok) {
        setFeedback({ text: res?.error || `Could not update ${plugin.name}.`, tone: 'error' });
        return;
      }
      const updated = (res?.plugins || []).find((x: PluginIntegrationItem) => x.id === plugin.id);
      if (nextEnabled && updated?.runtimeStatus === 'needs_auth') {
        setFeedback({
          text: `${plugin.name} was updated, but auth failed: ${updated.runtimeError || 'Unauthorized.'}`,
          tone: 'warning'
        });
      } else if (nextEnabled && updated?.runtimeStatus === 'error') {
        setFeedback({
          text: `${plugin.name} was updated, but probe failed: ${updated.runtimeError || 'Connection error.'}`,
          tone: 'error'
        });
      } else if (res?.autoRestarted) {
        setFeedback({
          text: `${plugin.name} MCP ${nextEnabled ? 'enabled & synced live in chat' : 'disabled & synced'}${nextEnabled && updated?.toolCount ? ` (${updated.toolCount} tools)` : ''}.`,
          tone: nextEnabled ? 'success' : 'info'
        });
      } else {
        setFeedback({
          text: `${plugin.name} MCP ${nextEnabled ? 'enabled' : 'disabled'} in opencode.json. Click Restart Engine to apply to active chat.`,
          tone: 'info'
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConnectToken = async (plugin: PluginIntegrationItem, rawToken?: string) => {
    const val = (rawToken !== undefined ? rawToken : tokenInputs[plugin.id] || '').trim();
    if (!val) return;
    setBusyId(plugin.id);
    setFeedback(null);
    try {
      const res = await window.gravityAPI.connectPluginToken({
        pluginId: plugin.id,
        token: val
      });
      setTokenInputs((prev) => ({ ...prev, [plugin.id]: '' }));
      applyResponse(res);
      if (!res?.ok) {
        setFeedback({ text: res?.error || `Saved token, but failed to enable ${plugin.name} MCP.`, tone: 'error' });
        return;
      }
      const updated = (res?.plugins || []).find((x: PluginIntegrationItem) => x.id === plugin.id);
      if (updated?.runtimeStatus === 'needs_auth') {
        setFeedback({
          text: `Saved ${plugin.name} token locally${updated.restApiDetail ? ` (${updated.restApiDetail})` : ''}, but auth failed: ${updated.runtimeError || 'Unauthorized.'}`,
          tone: 'warning'
        });
      } else if (updated?.runtimeStatus === 'error') {
        setFeedback({
          text: `Saved ${plugin.name} token, but connection check failed: ${updated.runtimeError || 'Error.'}`,
          tone: 'error'
        });
      } else if (updated?.runtimeStatus === 'connected') {
        setFeedback({
          text: `${plugin.name} verified live${updated.toolCount ? ` (${updated.toolCount} tools)` : ''}${res?.autoRestarted ? ' and synced to chat automatically.' : '. Restart Engine if chat was already open.'}`,
          tone: 'success'
        });
      } else {
        setFeedback({
          text: `${plugin.name} token saved in local Windows profile and written to opencode.json.${res?.autoRestarted ? ' Engine synced.' : ' Restart Engine to apply.'}`,
          tone: 'info'
        });
      }
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Could not save token', tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleGitHubBrowserLogin = async () => {
    setBusyId('github-login');
    try {
      const res = await window.gravityAPI.launchGitHubLogin();
      setFeedback({
        text: res?.message || 'Opened browser sign-in window.',
        tone: res?.ok ? 'info' : 'error'
      });
    } catch (err: any) {
      setFeedback({
        text: err?.message || 'Could not launch GitHub browser sign-in.',
        tone: 'error'
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleGoogleDriveSaveClient = async (rawJson: string) => {
    setBusyId('google-drive');
    setFeedback(null);
    try {
      const res = await window.gravityAPI.saveGoogleDriveOAuthClient({ rawJson });
      applyResponse(res);
      if (!res?.ok) {
        setFeedback({ text: res?.error || 'Could not save Google OAuth Client JSON.', tone: 'error' });
        return;
      }
      setFeedback({
        text: 'Google OAuth Desktop Client saved locally (gitignored vault). Click "Sign in with Google" to authorize.',
        tone: 'success'
      });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Could not save Google OAuth Client JSON.', tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleGoogleDriveLogin = async () => {
    setBusyId('google-drive');
    setFeedback({
      text: 'Opening your browser for Google Drive sign-in… finish authorizing in the browser tab to connect.',
      tone: 'info'
    });
    try {
      const res = await window.gravityAPI.launchGoogleDriveLogin({});
      applyResponse(res);
      if (!res?.ok) {
        setFeedback({ text: res?.error || 'Google Drive sign-in failed.', tone: 'error' });
        return;
      }
      setFeedback({
        text: `Google Drive connected${res?.email ? ` as ${res.email}` : ''}${res?.autoRestarted ? ' and synced live to chat.' : ' — Restart Engine to load in active chat.'}`,
        tone: 'success'
      });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Google Drive sign-in failed.', tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleGoogleDriveDisconnect = async () => {
    setBusyId('google-drive');
    setFeedback(null);
    try {
      const res = await window.gravityAPI.disconnectGoogleDrive({});
      applyResponse(res);
      setFeedback({
        text: 'Google Drive disconnected and local OAuth tokens cleared.',
        tone: 'info'
      });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Could not disconnect Google Drive.', tone: 'error' });
    } finally {
      setBusyId(null);
    }
  };

  const handleAddCustom = async () => {
    setFeedback(null);
    const cleanName = customName.trim();
    if (!cleanName) {
      setFeedback({ text: 'Enter a server slug name first.', tone: 'warning' });
      return;
    }
    if (customType === 'remote' && !/^https?:\/\/.+/i.test(customUrl.trim())) {
      setFeedback({ text: 'Remote MCP URL must start with http:// or https://.', tone: 'warning' });
      return;
    }
    if (customType === 'local' && !customCmd.trim()) {
      setFeedback({ text: 'Enter a local command for your MCP server.', tone: 'warning' });
      return;
    }
    try {
      const res = await window.gravityAPI.addCustomMcp({
        name: cleanName,
        type: customType,
        url: customUrl.trim(),
        command: customCmd.trim()
      });
      applyResponse(res);
      setCustomName('');
      setCustomUrl('');
      setCustomCmd('');
      setShowCustomForm(false);
      setFeedback({
        text: res?.autoRestarted
          ? 'Custom MCP added and synced live to OpenCode engine.'
          : 'Custom MCP saved to opencode.json. Restart Engine to load it in chat.',
        tone: res?.autoRestarted ? 'success' : 'info'
      });
    } catch (err: any) {
      setFeedback({ text: err?.message || 'Could not add custom MCP', tone: 'error' });
    }
  };

  const categoryIcon = (cat: PluginIntegrationItem['category']) => {
    switch (cat) {
      case 'git':
        return <GitBranch size={17} color="var(--md-sys-color-primary)" />;
      case 'cloud':
        return <Cloud size={17} color="var(--md-sys-color-primary)" />;
      case 'database':
        return <Database size={17} color="var(--md-sys-color-primary)" />;
      case 'browser':
        return <Globe size={17} color="var(--md-sys-color-primary)" />;
      case 'docs':
        return <Wrench size={17} color="var(--md-sys-color-primary)" />;
      default:
        return <Plug size={17} color="var(--md-sys-color-primary)" />;
    }
  };

  const filtered = plugins.filter((p) => {
    if (category !== 'all' && p.category !== category) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
  });

  const corePlugins = ['github', 'vercel', 'supabase', 'google-drive']
    .map((id) => plugins.find((p) => p.id === id))
    .filter((p): p is PluginIntegrationItem => Boolean(p));

  const liveCount = plugins.filter((p) => p.runtimeStatus === 'connected').length;
  const enabledCount = plugins.filter((p) => p.mcpEnabled).length;
  const selectedPlugin = selectedPluginId ? plugins.find((p) => p.id === selectedPluginId) || null : null;

  const feedbackStyle = (tone: FeedbackTone) => {
    if (tone === 'success') {
      return { bg: 'var(--ag-status-ok-bg)', fg: 'var(--ag-status-ok-fg)', border: 'var(--ag-status-ok-border)' };
    }
    if (tone === 'warning') {
      return { bg: 'var(--ag-status-warn-bg)', fg: 'var(--ag-status-warn-fg)', border: 'var(--ag-status-warn-border)' };
    }
    if (tone === 'error') {
      return { bg: 'var(--ag-status-err-bg)', fg: 'var(--ag-status-err-fg)', border: 'var(--ag-status-err-border)' };
    }
    return {
      bg: 'var(--md-sys-color-secondary-container)',
      fg: 'var(--md-sys-color-on-secondary-container)',
      border: 'transparent'
    };
  };

  return (
    <main className="center-stage" data-testid="plugins-view" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 14,
          flexWrap: 'wrap'
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 21, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Plug size={20} color="var(--md-sys-color-primary)" />
            Plugins &amp; Connected Accounts
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Real-time status from OpenCode MCP runtime. Click any plugin card to inspect Accounts, Skills, MCP tools, and Permissions.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="m3-btn m3-btn-tonal"
            data-testid="plugins-verify-live"
            disabled={probing}
            onClick={() => load(true)}
          >
            <RefreshCw size={14} className={probing ? 'spin' : undefined} />
            {probing ? 'Testing...' : 'Test Live Connections'}
          </button>
          <button className="m3-btn m3-btn-outlined" onClick={() => load(false)}>
            Refresh
          </button>
          <button
            className="m3-btn m3-btn-outlined"
            onClick={async () => {
              if (configPreview !== null) {
                setConfigPreview(null);
              } else {
                const json = await window.gravityAPI.getPluginsConfigPreview();
                setConfigPreview(json);
              }
            }}
          >
            {configPreview !== null ? 'Hide Config' : 'Inspect opencode.json'}
          </button>
          <button
            className="m3-btn m3-btn-outlined"
            disabled={restartingEngine}
            onClick={handleRestartEngine}
          >
            {restartingEngine ? 'Restarting...' : 'Restart Engine'}
          </button>
          <button className="m3-btn m3-btn-outlined" onClick={() => setShowCustomForm((v) => !v)}>
            <Plus size={14} /> Add Custom MCP
          </button>
        </div>
      </div>

      {/* Live Chat Readiness Summary Bar */}
      <div
        className="m3-card"
        data-testid="plugins-readiness-bar"
        style={{
          padding: '12px 14px',
          marginBottom: 14,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>Chat MCP Status:</span>
          {corePlugins.map((cp) => {
            const meta = getStatusMeta(cp);
            return (
              <button
                key={cp.id}
                onClick={() => {
                  setSelectedPluginId(cp.id);
                  setSelectedPluginTab(cp.runtimeStatus === 'connected' ? 'overview' : 'accounts');
                }}
                style={{
                  fontSize: 11.5,
                  fontWeight: 600,
                  padding: '3px 9px',
                  borderRadius: 9999,
                  background: meta.bg,
                  color: meta.fg,
                  border: `1px solid ${meta.border}`,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer'
                }}
              >
                {meta.icon === 'ok' ? (
                  <CheckCircle2 size={12} />
                ) : meta.icon === 'err' ? (
                  <XCircle size={12} />
                ) : (
                  <AlertTriangle size={12} />
                )}
                {cp.name}: {meta.label}
              </button>
            );
          })}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
          {loading
            ? 'Checking plugin status...'
            : engineMcpAvailable || lastCheckedAt
              ? `${liveCount}/${enabledCount} enabled MCPs verified live`
              : `${enabledCount} configured — click Test Live Connections`}
          {!loading && lastCheckedAt ? ` · Checked ${new Date(lastCheckedAt).toLocaleTimeString()}` : ''}
        </div>
      </div>

      {needsRestart && (
        <div
          className="m3-card"
          style={{
            padding: '10px 14px',
            marginBottom: 14,
            background: 'var(--ag-status-warn-bg)',
            color: 'var(--ag-status-warn-fg)',
            border: '1px solid var(--ag-status-warn-border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            fontSize: 12.5
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={15} />
            MCP configuration changed while a chat run was active. Restart the engine when idle to apply.
          </span>
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 28, fontSize: 12, padding: '0 12px' }}
            disabled={restartingEngine}
            onClick={handleRestartEngine}
          >
            {restartingEngine ? 'Restarting...' : 'Apply & Restart Engine'}
          </button>
        </div>
      )}

      {configPreview !== null && (
        <div className="m3-card" style={{ padding: 14, marginBottom: 14 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>
            ~/.config/opencode/opencode.json (Tokens Redacted)
          </div>
          <pre
            style={{
              margin: 0,
              padding: 10,
              borderRadius: 10,
              background: 'var(--md-sys-color-surface)',
              fontFamily: 'var(--md-font-mono)',
              fontSize: 11.5,
              maxHeight: 220,
              overflowY: 'auto'
            }}
          >
            {configPreview}
          </pre>
        </div>
      )}

      {feedback && (() => {
        const fs = feedbackStyle(feedback.tone);
        return (
          <div
            className="m3-card"
            style={{
              padding: '10px 14px',
              marginBottom: 14,
              background: fs.bg,
              color: fs.fg,
              border: `1px solid ${fs.border}`,
              fontSize: 12.5,
              display: 'flex',
              alignItems: 'center',
              gap: 8
            }}
          >
            {feedback.tone === 'warning' ? (
              <AlertTriangle size={15} />
            ) : feedback.tone === 'error' ? (
              <XCircle size={15} />
            ) : (
              <ShieldCheck size={15} />
            )}
            <span style={{ flex: 1 }}>{feedback.text}</span>
            <button
              className="m3-icon-btn"
              style={{ width: 22, height: 22 }}
              onClick={() => setFeedback(null)}
              title="Dismiss message"
            >
              <X size={13} />
            </button>
          </div>
        );
      })()}

      {showCustomForm && (
        <div className="m3-card" style={{ padding: 16, marginBottom: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
            Add Custom MCP Server (OpenCode Compatible)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: 10, marginBottom: 10 }}>
            <input
              className="m3-input"
              placeholder="Server slug (e.g. linear, sentry, stripe)"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
            />
            <select
              className="m3-input"
              value={customType}
              onChange={(e) => setCustomType(e.target.value as 'remote' | 'local')}
            >
              <option value="remote">Remote URL</option>
              <option value="local">Local CLI</option>
            </select>
          </div>
          {customType === 'remote' ? (
            <input
              className="m3-input"
              style={{ marginBottom: 10 }}
              placeholder="https://mcp.example.com/mcp"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
            />
          ) : (
            <input
              className="m3-input"
              style={{ marginBottom: 10 }}
              placeholder="npx -y @modelcontextprotocol/server-filesystem M:\Projects"
              value={customCmd}
              onChange={(e) => setCustomCmd(e.target.value)}
            />
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="m3-btn m3-btn-text" onClick={() => setShowCustomForm(false)}>
              Cancel
            </button>
            <button className="m3-btn m3-btn-filled" onClick={handleAddCustom}>
              Save MCP Server
            </button>
          </div>
        </div>
      )}

      {/* Filter Pills + Search */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 14,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'git', label: 'GitHub & Git' },
              { id: 'cloud', label: 'Vercel & Cloud' },
              { id: 'database', label: 'Supabase & DB' },
              { id: 'browser', label: 'Browser' },
              { id: 'docs', label: 'Docs' },
              { id: 'custom', label: 'Custom' }
            ] as const
          ).map((c) => (
            <button
              key={c.id}
              className={`m3-chip ${category === c.id ? 'active' : ''}`}
              style={{ borderRadius: 9999 }}
              onClick={() => setCategory(c.id)}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div style={{ position: 'relative', width: 220 }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 11,
              top: '50%',
              transform: 'translateY(-50%)',
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          />
          <input
            className="m3-input"
            style={{ height: 34, paddingLeft: 32, borderRadius: 9999, fontSize: 12.5 }}
            placeholder="Search plugins..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Integration Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: 12 }}>
        {loading && plugins.length === 0 && (
          <div className="m3-card" style={{ padding: 18, fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Loading plugin status and checking GitHub CLI...
          </div>
        )}
        {filtered.map((p) => {
          const status = getStatusMeta(p);
          const isHealthy = p.runtimeStatus === 'connected';
          const isIssue = p.runtimeStatus === 'needs_auth' || p.runtimeStatus === 'error';

          return (
            <div
              key={p.id}
              className="m3-card"
              data-testid={`plugin-card-${p.id}`}
              data-runtime-status={p.runtimeStatus || 'not_configured'}
              style={{
                padding: 16,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
                borderColor: isIssue ? status.border : undefined
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                <div
                  style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, cursor: 'pointer', flex: 1 }}
                  onClick={() => {
                    setSelectedPluginId(p.id);
                    setSelectedPluginTab('overview');
                  }}
                >
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      flexShrink: 0,
                      borderRadius: 10,
                      background: 'var(--md-sys-color-surface-container)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    {categoryIcon(p.category)}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span>{p.name}</span>
                      <span
                        style={{
                          fontSize: 10.5,
                          padding: '1px 7px',
                          borderRadius: 9999,
                          background: status.bg,
                          color: status.fg,
                          border: `1px solid ${status.border}`,
                          fontWeight: 600,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {status.label}
                      </span>
                      {p.accountLabel && (
                        <span
                          style={{
                            fontSize: 10.5,
                            padding: '1px 7px',
                            borderRadius: 9999,
                            background: 'var(--md-sys-color-surface-container-high)',
                            color: 'var(--md-sys-color-on-surface-variant)',
                            fontWeight: 500,
                            whiteSpace: 'nowrap'
                          }}
                        >
                          {p.accountLabel}
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 1 }}>
                      {status.subtitle}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                  {p.category === 'custom' && p.id.startsWith('custom:') && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 28, height: 28 }}
                      title="Remove custom MCP"
                      onClick={async () => {
                        const res = await window.gravityAPI.removeCustomMcp(p.id);
                        applyResponse(res);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                  <button
                    className={
                      p.mcpEnabled
                        ? isHealthy
                          ? 'm3-btn m3-btn-tonal'
                          : 'm3-btn m3-btn-outlined'
                        : 'm3-btn m3-btn-filled'
                    }
                    style={{ height: 30, padding: '0 12px', fontSize: 12, whiteSpace: 'nowrap' }}
                    disabled={busyId === p.id}
                    onClick={() => handleToggleMcp(p)}
                  >
                    {p.mcpEnabled ? (
                      isHealthy ? (
                        <>
                          <CheckCircle2 size={13} /> Live
                        </>
                      ) : isIssue ? (
                        'Disable MCP'
                      ) : (
                        'Configured'
                      )
                    ) : (
                      'Enable MCP'
                    )}
                  </button>
                </div>
              </div>

              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {p.description}
              </div>

              {(p.runtimeError || p.restApiDetail) && (
                <div
                  style={{
                    fontSize: 11.5,
                    lineHeight: 1.45,
                    padding: '8px 10px',
                    borderRadius: 10,
                    background: isIssue ? status.bg : 'var(--md-sys-color-surface-container)',
                    color: isIssue ? status.fg : 'var(--md-sys-color-on-surface-variant)',
                    border: `1px solid ${isIssue ? status.border : 'var(--md-sys-color-outline-variant)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4
                  }}
                >
                  {p.runtimeError && (
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                      {isIssue ? (
                        <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                      ) : (
                        <Info size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                      )}
                      <span>{p.runtimeError}</span>
                    </div>
                  )}
                  {p.restApiDetail && (
                    <div style={{ fontSize: 11, opacity: 0.92 }}>
                      {p.restApiDetail}
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="m3-btn m3-btn-text"
                  data-testid={`plugin-details-btn-${p.id}`}
                  style={{ height: 28, padding: '0 8px', fontSize: 12, color: 'var(--md-sys-color-primary)' }}
                  onClick={() => {
                    setSelectedPluginId(p.id);
                    setSelectedPluginTab(isIssue ? 'accounts' : 'overview');
                  }}
                >
                  Details, Tools &amp; Accounts <ChevronRight size={13} />
                </button>
                {p.transportLabel && (
                  <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {p.transportLabel}
                  </span>
                )}
                {p.docsUrl && (
                  <button
                    className="m3-btn m3-btn-text"
                    style={{ height: 26, padding: '0 6px', fontSize: 11.5, marginLeft: 'auto' }}
                    onClick={() => window.gravityAPI.openExternal(p.docsUrl)}
                  >
                    Docs <ExternalLink size={11} />
                  </button>
                )}
              </div>

              {(p.authType === 'token-and-mcp' || p.authType === 'gh-cli' || p.authType === 'google-oauth') && (
                <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 'auto' }}>
                  {p.id === 'google-drive' && !p.connected && (
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 32, padding: '0 10px', fontSize: 12, whiteSpace: 'nowrap' }}
                      onClick={() => {
                        setSelectedPluginId(p.id);
                        setSelectedPluginTab('accounts');
                      }}
                    >
                      Sign in / Setup
                    </button>
                  )}
                  <div style={{ position: 'relative', flex: 1 }}>
                    <KeyRound
                      size={12}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--md-sys-color-on-surface-variant)'
                      }}
                    />
                    <input
                      type="password"
                      className="m3-input"
                      style={{ height: 32, paddingLeft: 28, fontSize: 12, borderRadius: 10 }}
                      placeholder={p.tokenPlaceholder || 'Optional access token...'}
                      value={tokenInputs[p.id] || ''}
                      onChange={(e) =>
                        setTokenInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                    />
                  </div>
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 32, padding: '0 10px', fontSize: 12 }}
                    disabled={busyId === p.id || !(tokenInputs[p.id] || '').trim()}
                    onClick={() => handleConnectToken(p)}
                  >
                    Save
                  </button>
                  {p.tokenUrl && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 30, height: 30 }}
                      title={`Create ${p.name} token`}
                      onClick={() => window.gravityAPI.openExternal(p.tokenUrl)}
                    >
                      <ExternalLink size={13} />
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <PluginDetailModal
        plugin={selectedPlugin}
        initialTab={selectedPluginTab}
        onClose={() => setSelectedPluginId(null)}
        skills={skills}
        attachedSkillIds={attachedSkillIds}
        onToggleSkill={(slug) => onToggleSkill?.(slug)}
        onToggleMcp={handleToggleMcp}
        onConnectToken={(pl, tok) => handleConnectToken(pl, tok)}
        onGitHubLogin={handleGitHubBrowserLogin}
        onGoogleDriveSaveClient={handleGoogleDriveSaveClient}
        onGoogleDriveLogin={handleGoogleDriveLogin}
        onGoogleDriveDisconnect={handleGoogleDriveDisconnect}
        onTestLive={() => load(true)}
        onRunQuickPrompt={(prompt) => {
          onRunQuickPrompt?.(prompt);
        }}
        ghStatus={ghStatus}
        busy={Boolean(selectedPlugin && (busyId === selectedPlugin.id || busyId === 'github-login'))}
        probing={probing}
      />
    </main>
  );
};
