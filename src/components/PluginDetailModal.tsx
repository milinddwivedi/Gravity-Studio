import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Cloud,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  KeyRound,
  Lock,
  Plug,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  XCircle
} from 'lucide-react';
import type { PluginIntegrationItem, SkillItem } from '../types';

export type PluginDetailTab = 'overview' | 'accounts' | 'skills' | 'mcp' | 'permissions';

interface PluginDetailModalProps {
  plugin: PluginIntegrationItem | null;
  initialTab?: PluginDetailTab;
  onClose: () => void;
  skills: SkillItem[];
  attachedSkillIds: string[];
  onToggleSkill: (slug: string) => void;
  onToggleMcp: (plugin: PluginIntegrationItem) => Promise<void>;
  onConnectToken: (plugin: PluginIntegrationItem, token: string) => Promise<void>;
  onGitHubLogin: () => Promise<void>;
  onGoogleDriveSaveClient?: (rawJson: string) => Promise<void>;
  onGoogleDriveLogin?: () => Promise<void>;
  onGoogleDriveDisconnect?: () => Promise<void>;
  onTestLive: () => Promise<void>;
  onRunQuickPrompt: (prompt: string) => void;
  ghStatus: { installed: boolean; loggedIn: boolean; username: string; summary: string } | null;
  busy?: boolean;
  probing?: boolean;
}

function categoryIcon(cat: PluginIntegrationItem['category'], size = 22) {
  switch (cat) {
    case 'git':
      return <GitBranch size={size} color="var(--md-sys-color-primary)" />;
    case 'cloud':
      return <Cloud size={size} color="var(--md-sys-color-primary)" />;
    case 'database':
      return <Database size={size} color="var(--md-sys-color-primary)" />;
    case 'browser':
      return <Globe size={size} color="var(--md-sys-color-primary)" />;
    case 'docs':
      return <Wrench size={size} color="var(--md-sys-color-primary)" />;
    default:
      return <Plug size={size} color="var(--md-sys-color-primary)" />;
  }
}

function getStatusPill(status?: PluginIntegrationItem['runtimeStatus']) {
  switch (status) {
    case 'connected':
      return {
        label: 'Live in Chat',
        bg: 'var(--ag-status-ok-bg)',
        fg: 'var(--ag-status-ok-fg)',
        border: 'var(--ag-status-ok-border)'
      };
    case 'needs_auth':
      return {
        label: 'Needs Auth',
        bg: 'var(--ag-status-warn-bg)',
        fg: 'var(--ag-status-warn-fg)',
        border: 'var(--ag-status-warn-border)'
      };
    case 'error':
      return {
        label: 'Error',
        bg: 'var(--ag-status-err-bg)',
        fg: 'var(--ag-status-err-fg)',
        border: 'var(--ag-status-err-border)'
      };
    case 'cli_only':
      return {
        label: 'CLI Only',
        bg: 'var(--ag-status-warn-bg)',
        fg: 'var(--ag-status-warn-fg)',
        border: 'var(--ag-status-warn-border)'
      };
    case 'saved_not_loaded':
      return {
        label: 'Waiting for Engine',
        bg: 'rgba(110, 119, 129, 0.14)',
        fg: 'var(--md-sys-color-on-surface-variant)',
        border: 'var(--md-sys-color-outline-variant)'
      };
    case 'disabled':
      return {
        label: 'Disabled',
        bg: 'rgba(110, 119, 129, 0.12)',
        fg: 'var(--md-sys-color-on-surface-variant)',
        border: 'var(--md-sys-color-outline-variant)'
      };
    default:
      return {
        label: 'Not Connected',
        bg: 'rgba(110, 119, 129, 0.10)',
        fg: 'var(--md-sys-color-on-surface-variant)',
        border: 'var(--md-sys-color-outline-variant)'
      };
  }
}

export const PluginDetailModal: React.FC<PluginDetailModalProps> = ({
  plugin,
  initialTab = 'overview',
  onClose,
  skills,
  attachedSkillIds,
  onToggleSkill,
  onToggleMcp,
  onConnectToken,
  onGitHubLogin,
  onGoogleDriveSaveClient,
  onGoogleDriveLogin,
  onGoogleDriveDisconnect,
  onTestLive,
  onRunQuickPrompt,
  ghStatus,
  busy = false,
  probing = false
}) => {
  const [tab, setTab] = useState<PluginDetailTab>(initialTab);
  const [tokenInput, setTokenInput] = useState('');
  const [oauthClientJson, setOauthClientJson] = useState('');
  const [toolSearch, setToolSearch] = useState('');
  const [skillSearch, setSkillSearch] = useState('');
  const [copiedTool, setCopiedTool] = useState<string | null>(null);

  useEffect(() => {
    if (plugin) {
      setTab(initialTab);
      setTokenInput('');
      setToolSearch('');
      setSkillSearch('');
    }
  }, [plugin?.id, initialTab]);

  useEffect(() => {
    if (!plugin) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [plugin, onClose]);

  const matchingSkills = useMemo(() => {
    if (!plugin) return [];
    const names = (plugin.skillPluginNames || []).map((n) => n.toLowerCase());
    if (names.length === 0) return [];
    return skills.filter((sk) => {
      const pn = (sk.pluginName || '').toLowerCase();
      const slug = (sk.slug || '').toLowerCase();
      const name = (sk.name || '').toLowerCase();
      return names.some((target) => pn === target || slug.includes(target) || name.includes(target));
    });
  }, [plugin, skills]);

  const filteredSkills = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    if (!q) return matchingSkills;
    return matchingSkills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.slug.toLowerCase().includes(q)
    );
  }, [matchingSkills, skillSearch]);

  const filteredTools = useMemo(() => {
    const all = plugin?.tools || [];
    const q = toolSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter((t) => t.toLowerCase().includes(q));
  }, [plugin?.tools, toolSearch]);

  if (!plugin) return null;

  const pill = getStatusPill(plugin.runtimeStatus);
  const isHealthy = plugin.runtimeStatus === 'connected';
  const needsAuthAttention =
    plugin.runtimeStatus === 'needs_auth' ||
    plugin.runtimeStatus === 'cli_only' ||
    ((plugin.authType === 'token-and-mcp' || plugin.authType === 'gh-cli' || plugin.authType === 'google-oauth') &&
      !plugin.hasToken &&
      !(plugin.id === 'github' && ghStatus?.loggedIn) &&
      !(plugin.id === 'google-drive' && plugin.googleDriveAuth?.hasTokens));

  const tabs: Array<{ id: PluginDetailTab; label: string; dot?: boolean; count?: number }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'accounts', label: 'Accounts', dot: needsAuthAttention },
    { id: 'skills', label: 'Skills', count: matchingSkills.length || undefined },
    { id: 'mcp', label: 'MCP', count: plugin.toolCount || (plugin.tools?.length ? plugin.tools.length : undefined) },
    { id: 'permissions', label: 'Permissions' }
  ];

  const handleSubmitToken = async () => {
    const clean = tokenInput.trim();
    if (!clean) return;
    await onConnectToken(plugin, clean);
    setTokenInput('');
  };

  return (
    <div
      className="modal-backdrop"
      data-testid="plugin-detail-backdrop"
      onClick={onClose}
      style={{ zIndex: 1200 }}
    >
      <div
        className="modal-dialog"
        data-testid="plugin-detail-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 740,
          width: '92vw',
          maxHeight: '86vh',
          display: 'flex',
          flexDirection: 'column',
          borderRadius: 18,
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div style={{ padding: '20px 22px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: 'var(--md-sys-color-surface-container)',
                  border: '1px solid var(--md-sys-color-outline-variant)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                {categoryIcon(plugin.category, 22)}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 style={{ margin: 0, fontFamily: 'var(--md-font-display)', fontSize: 20, fontWeight: 600 }}>
                    {plugin.name}
                  </h3>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '2px 9px',
                      borderRadius: 9999,
                      background: pill.bg,
                      color: pill.fg,
                      border: `1px solid ${pill.border}`,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5
                    }}
                  >
                    {isHealthy ? <CheckCircle2 size={11} /> : plugin.runtimeStatus === 'error' ? <XCircle size={11} /> : <AlertTriangle size={11} />}
                    {pill.label}
                  </span>
                </div>
                {plugin.accountLabel && (
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', marginTop: 2 }}>
                    Account: {plugin.accountLabel} · {plugin.transportLabel || 'MCP'}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <button
                className="m3-btn m3-btn-tonal"
                style={{ height: 30, padding: '0 11px', fontSize: 12 }}
                disabled={probing}
                onClick={onTestLive}
              >
                <RefreshCw size={12} className={probing ? 'spin' : undefined} />
                {probing ? 'Testing...' : 'Verify'}
              </button>
              <button className="m3-icon-btn" onClick={onClose} title="Close (Esc)">
                <X size={18} />
              </button>
            </div>
          </div>

          <p style={{ margin: '12px 0 0', fontSize: 13, lineHeight: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {plugin.description}
          </p>

          {/* Connections Strip */}
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)', marginBottom: 6 }}>
              Connections
            </div>
            <div
              className="m3-card"
              style={{
                padding: '10px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
                borderColor: plugin.runtimeStatus === 'needs_auth' || plugin.runtimeStatus === 'error' ? pill.border : undefined
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Plug size={16} color={isHealthy ? 'var(--ag-status-ok-fg)' : 'var(--md-sys-color-on-surface-variant)'} />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>
                    {plugin.transportLabel || 'MCP Server'}
                  </div>
                  <div style={{ fontSize: 11.5, color: isHealthy ? 'var(--ag-status-ok-fg)' : 'var(--md-sys-color-on-surface-variant)' }}>
                    {isHealthy
                      ? `Connected${plugin.toolCount ? ` · ${plugin.toolCount} tools live in chat` : ' · ready in chat'}`
                      : plugin.runtimeError || (plugin.mcpEnabled ? 'Saved — verify connection or finish auth' : 'Not enabled in OpenCode')}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                {plugin.id === 'github' && !ghStatus?.loggedIn && (
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                    disabled={busy}
                    onClick={onGitHubLogin}
                  >
                    Sign in
                  </button>
                )}
                <button
                  className={plugin.mcpEnabled ? 'm3-btn m3-btn-outlined' : 'm3-btn m3-btn-filled'}
                  style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                  disabled={busy}
                  onClick={() => onToggleMcp(plugin)}
                >
                  {plugin.mcpEnabled ? 'Disable' : 'Enable & Connect'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Tab Bar */}
        <div
          style={{
            display: 'flex',
            gap: 4,
            padding: '0 22px 10px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            flexWrap: 'wrap'
          }}
        >
          {tabs.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                data-testid={`plugin-tab-${t.id}`}
                onClick={() => setTab(t.id)}
                style={{
                  border: 'none',
                  cursor: 'pointer',
                  padding: '6px 12px',
                  borderRadius: 9999,
                  fontSize: 12.5,
                  fontWeight: active ? 600 : 500,
                  background: active ? 'var(--md-sys-color-surface-container-highest)' : 'transparent',
                  color: active ? 'var(--md-sys-color-on-surface)' : 'var(--md-sys-color-on-surface-variant)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6
                }}
              >
                <span>{t.label}</span>
                {typeof t.count === 'number' && (
                  <span style={{ fontSize: 11, opacity: 0.72 }}>{t.count}</span>
                )}
                {t.dot && (
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: 'var(--ag-status-warn-fg)'
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 22px 20px' }}>
          {tab === 'overview' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {(plugin.quickPrompts || []).length > 0 && (
                <div className="m3-card" style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {(plugin.quickPrompts || []).map((prompt) => (
                    <button
                      key={prompt}
                      onClick={() => {
                        onRunQuickPrompt(prompt);
                        onClose();
                      }}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        padding: '9px 11px',
                        borderRadius: 10,
                        color: 'var(--md-sys-color-on-surface)',
                        fontSize: 13,
                        textAlign: 'left'
                      }}
                      className="plugin-quick-prompt-row"
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 9 }}>
                        <Sparkles size={14} color="var(--md-sys-color-primary)" />
                        {prompt}
                      </span>
                      <ArrowUpRight size={14} color="var(--md-sys-color-on-surface-variant)" />
                    </button>
                  ))}
                </div>
              )}

              {plugin.restApiDetail && (
                <div
                  className="m3-card"
                  style={{
                    padding: '10px 14px',
                    fontSize: 12.5,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    color: plugin.restApiStatus === 'ok' ? 'var(--ag-status-ok-fg)' : 'var(--ag-status-warn-fg)',
                    background: plugin.restApiStatus === 'ok' ? 'var(--ag-status-ok-bg)' : 'var(--ag-status-warn-bg)',
                    borderColor: plugin.restApiStatus === 'ok' ? 'var(--ag-status-ok-border)' : 'var(--ag-status-warn-border)'
                  }}
                >
                  <ShieldCheck size={15} />
                  <span>{plugin.restApiDetail}</span>
                </div>
              )}

              {plugin.authNote && (
                <div className="m3-card" style={{ padding: '10px 14px', fontSize: 12.5, lineHeight: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  {plugin.authNote}
                </div>
              )}

              {plugin.docsUrl && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    className="m3-btn m3-btn-outlined"
                    style={{ height: 32, fontSize: 12 }}
                    onClick={() => window.gravityAPI.openExternal(plugin.docsUrl)}
                  >
                    Official Documentation <ExternalLink size={12} />
                  </button>
                  {plugin.tokenUrl && (
                    <button
                      className="m3-btn m3-btn-text"
                      style={{ height: 32, fontSize: 12 }}
                      onClick={() => window.gravityAPI.openExternal(plugin.tokenUrl)}
                    >
                      Manage Access Tokens <ExternalLink size={12} />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {tab === 'accounts' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                Services this plugin connects to on your behalf. Credentials stay on this machine in your local Windows profile and are only sent to the domains listed below.
              </div>

              <div className="m3-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{plugin.id}</span>
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        letterSpacing: 0.4,
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'var(--md-sys-color-surface-container-highest)',
                        color: 'var(--md-sys-color-on-surface-variant)'
                      }}
                    >
                      {plugin.authType === 'gh-cli'
                        ? 'GH CLI / TOKEN'
                        : plugin.authType === 'google-oauth'
                          ? 'GOOGLE OAUTH 2.0'
                          : plugin.authType === 'token-and-mcp'
                            ? 'LOCAL TOKEN'
                            : 'NO AUTH REQUIRED'}
                    </span>
                  </div>
                  <span style={{ fontSize: 12, color: isHealthy ? 'var(--ag-status-ok-fg)' : 'var(--md-sys-color-on-surface-variant)' }}>
                    {isHealthy ? 'Authenticated & live' : pill.label}
                  </span>
                </div>

                <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.5 }}>
                  <div>Used for: <strong>{plugin.name} (MCP)</strong></div>
                  <div>Domains: <strong>{(plugin.domains || []).join(', ') || 'None'}</strong></div>
                  {plugin.restApiDetail && <div>Live API check: <strong>{plugin.restApiDetail}</strong></div>}
                  {plugin.runtimeError && (
                    <div style={{ color: 'var(--ag-status-warn-fg)', marginTop: 4 }}>{plugin.runtimeError}</div>
                  )}
                </div>

                {plugin.id === 'github' && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingTop: 4 }}>
                    <button
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 32, fontSize: 12 }}
                      disabled={busy}
                      onClick={onGitHubLogin}
                    >
                      <GitBranch size={13} />
                      {ghStatus?.loggedIn
                        ? `Signed in as @${ghStatus.username} — Switch Account`
                        : 'Sign in via Browser (gh)'}
                    </button>
                  </div>
                )}

                {plugin.id === 'google-drive' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
                    {(plugin.googleDriveAuth?.email || plugin.googleDriveAuth?.hasTokens) && (
                      <div
                        className="m3-card"
                        style={{
                          padding: '10px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          flexWrap: 'wrap',
                          fontSize: 12
                        }}
                      >
                        <div>
                          <div>
                            <strong>Connected Account:</strong>{' '}
                            {plugin.googleDriveAuth?.email || plugin.googleDriveAuth?.displayName || 'Access token saved'}
                            {plugin.googleDriveAuth?.authMode === 'oauth' ? ' (auto-refresh OAuth)' : ' (temporary token)'}
                          </div>
                          {plugin.googleDriveAuth?.usageGb !== undefined && (
                            <div style={{ color: 'var(--md-sys-color-on-surface-variant)', marginTop: 2 }}>
                              Storage: {plugin.googleDriveAuth.usageGb} GB
                              {plugin.googleDriveAuth.limitGb !== undefined ? ` / ${plugin.googleDriveAuth.limitGb} GB` : ' used'}
                            </div>
                          )}
                        </div>
                        <button
                          className="m3-btn m3-btn-outlined"
                          style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                          disabled={busy}
                          onClick={() => onGoogleDriveDisconnect?.()}
                        >
                          Sign Out / Disconnect
                        </button>
                      </div>
                    )}

                    <div className="m3-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                        Recommended — Permanent Browser Sign-In (Auto-Refresh)
                      </div>
                      <ol style={{ margin: 0, paddingLeft: 18, fontSize: 11.5, lineHeight: 1.55, color: 'var(--md-sys-color-on-surface-variant)' }}>
                        <li>In Google Cloud Console, enable the <strong>Google Drive API</strong> and create an <strong>OAuth 2.0 Client ID (Desktop app)</strong>.</li>
                        <li>Download its <code>credentials.json</code> and paste its JSON contents below, then click <strong>Save OAuth Client</strong>.</li>
                        <li>Click <strong>Sign in with Google</strong> to authorize once in your browser (stores refresh token locally in gitignored vault).</li>
                      </ol>
                      {plugin.googleDriveAuth?.hasClient && (
                        <div style={{ fontSize: 11.5, color: 'var(--ag-status-ok-fg)' }}>
                          OAuth Client ready: <code>{plugin.googleDriveAuth.clientIdMasked}</code>
                        </div>
                      )}
                      <textarea
                        className="m3-input"
                        rows={3}
                        style={{ fontSize: 11.5, fontFamily: 'var(--md-font-mono)', borderRadius: 10, padding: 8, resize: 'vertical' }}
                        placeholder='{"installed":{"client_id":"...apps.googleusercontent.com","client_secret":"GOCSPX-..."}}'
                        value={oauthClientJson}
                        onChange={(e) => setOauthClientJson(e.target.value)}
                      />
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          className="m3-btn m3-btn-tonal"
                          style={{ height: 32, fontSize: 12, padding: '0 12px' }}
                          disabled={busy || !oauthClientJson.trim()}
                          onClick={async () => {
                            await onGoogleDriveSaveClient?.(oauthClientJson.trim());
                            setOauthClientJson('');
                          }}
                        >
                          Save OAuth Client
                        </button>
                        <button
                          className="m3-btn m3-btn-filled"
                          style={{ height: 32, fontSize: 12, padding: '0 14px' }}
                          disabled={busy || !plugin.googleDriveAuth?.hasClient}
                          onClick={() => onGoogleDriveLogin?.()}
                        >
                          {busy ? 'Waiting for Google…' : 'Sign in with Google'}
                        </button>
                      </div>
                    </div>

                    <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      <strong>Local Sync Folder:</strong>{' '}
                      {plugin.googleDriveAuth?.localSyncPath ? (
                        <code>{plugin.googleDriveAuth.localSyncPath}</code>
                      ) : (
                        'Not installed (optional — Google Drive API works directly without desktop sync).'
                      )}
                    </div>

                    <div style={{ fontSize: 12, fontWeight: 600, paddingTop: 2 }}>
                      Quick Option — Paste Temporary Access Token
                    </div>
                  </div>
                )}

                {(plugin.authType === 'token-and-mcp' || plugin.authType === 'gh-cli' || plugin.authType === 'google-oauth') && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 4 }}>
                    <div style={{ position: 'relative', flex: 1 }}>
                      <KeyRound
                        size={13}
                        style={{
                          position: 'absolute',
                          left: 11,
                          top: '50%',
                          transform: 'translateY(-50%)',
                          color: 'var(--md-sys-color-on-surface-variant)'
                        }}
                      />
                      <input
                        type="password"
                        className="m3-input"
                        style={{ height: 36, paddingLeft: 32, fontSize: 12.5, borderRadius: 10 }}
                        placeholder={
                          plugin.hasToken
                            ? 'Replace saved token...'
                            : plugin.tokenPlaceholder || 'Paste access token...'
                        }
                        value={tokenInput}
                        onChange={(e) => setTokenInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && tokenInput.trim()) handleSubmitToken();
                        }}
                      />
                    </div>
                    <button
                      className="m3-btn m3-btn-filled"
                      style={{ height: 36, padding: '0 16px', fontSize: 12.5 }}
                      disabled={busy || !tokenInput.trim()}
                      onClick={handleSubmitToken}
                    >
                      {busy ? 'Connecting...' : 'Submit'}
                    </button>
                  </div>
                )}

                {plugin.tokenUrl && (
                  <button
                    className="m3-btn m3-btn-text"
                    style={{ alignSelf: 'flex-start', height: 26, padding: '0 4px', fontSize: 11.5 }}
                    onClick={() => window.gravityAPI.openExternal(plugin.tokenUrl)}
                  >
                    Create or rotate {plugin.name} token <ExternalLink size={11} />
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'skills' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {matchingSkills.length === 0 ? (
                <div className="m3-card" style={{ padding: 16, fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  No bundled plugin skills matched for {plugin.name}. You can attach or create skills in the <strong>Skills</strong> tab.
                </div>
              ) : (
                <>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={13}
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
                      placeholder={`Filter ${matchingSkills.length} ${plugin.name} skills...`}
                      value={skillSearch}
                      onChange={(e) => setSkillSearch(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {filteredSkills.map((sk) => {
                      const pinned = attachedSkillIds.includes(sk.slug);
                      return (
                        <div
                          key={sk.id}
                          className="m3-card"
                          style={{
                            padding: '10px 12px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600 }}>{sk.name}</div>
                            <div
                              style={{
                                fontSize: 11.5,
                                color: 'var(--md-sys-color-on-surface-variant)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {sk.description}
                            </div>
                          </div>
                          <button
                            className={`m3-btn ${pinned ? 'm3-btn-tonal' : 'm3-btn-outlined'}`}
                            style={{ height: 28, fontSize: 11.5, padding: '0 10px', flexShrink: 0 }}
                            onClick={() => onToggleSkill(sk.slug)}
                          >
                            {pinned ? (
                              <>
                                <Check size={12} /> Pinned
                              </>
                            ) : (
                              'Pin to Chat'
                            )}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'mcp' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="m3-card" style={{ padding: 12, fontSize: 12.5, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div><strong>Server Name:</strong> <code>{plugin.mcpServerName || plugin.id}</code></div>
                <div><strong>Transport:</strong> {plugin.transportLabel || 'MCP'}</div>
                {plugin.mcpUrl && <div><strong>Endpoint:</strong> <code>{plugin.mcpUrl}</code></div>}
                <div><strong>Runtime Status:</strong> {pill.label}</div>
              </div>

              {(plugin.tools || []).length === 0 ? (
                <div className="m3-card" style={{ padding: 14, fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  No tool list cached yet. Click <strong>Verify</strong> above to run a live MCP <code>tools/list</code> probe.
                </div>
              ) : (
                <>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={13}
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
                      placeholder={`Search ${plugin.tools!.length} tools...`}
                      value={toolSearch}
                      onChange={(e) => setToolSearch(e.target.value)}
                    />
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {filteredTools.map((toolName) => {
                      const isCopied = copiedTool === toolName;
                      return (
                        <button
                          key={toolName}
                          type="button"
                          title="Click to copy tool name"
                          onClick={() => {
                            navigator.clipboard?.writeText(toolName).catch(() => {});
                            setCopiedTool(toolName);
                            setTimeout(() => setCopiedTool((c) => (c === toolName ? null : c)), 1400);
                          }}
                          style={{
                            fontFamily: 'var(--md-font-mono)',
                            fontSize: 11,
                            padding: '4px 8px',
                            borderRadius: 8,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            background: isCopied ? 'var(--ag-status-ok-bg)' : 'var(--md-sys-color-surface-container)',
                            border: `1px solid ${isCopied ? 'var(--ag-status-ok-border)' : 'var(--md-sys-color-outline-variant)'}`,
                            color: isCopied ? 'var(--ag-status-ok-fg)' : 'var(--md-sys-color-on-surface)'
                          }}
                        >
                          {isCopied && <Check size={10} />}
                          {toolName}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'permissions' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="m3-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
                  <Lock size={14} color="var(--md-sys-color-primary)" />
                  Allowed Domains
                </div>
                <div style={{ color: 'var(--md-sys-color-on-surface-variant)' }}>
                  {(plugin.domains || ['Local only']).join(' · ')}
                </div>
              </div>

              {plugin.permissionsSummary && (
                <div className="m3-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
                  <div><strong>Read access:</strong> {plugin.permissionsSummary.read}</div>
                  <div><strong>Write / action access:</strong> {plugin.permissionsSummary.write}</div>
                </div>
              )}

              <div className="m3-card" style={{ padding: 14, fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', lineHeight: 1.5 }}>
                All destructive or deployment actions triggered through chat remain subject to Gravity Studio's active permission preset (<strong>Request Review</strong> / <strong>Auto</strong> / <strong>Turbo</strong>) and secret-redaction checks.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
