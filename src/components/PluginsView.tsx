import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  ExternalLink,
  GitBranch,
  Globe,
  KeyRound,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wrench
} from 'lucide-react';
import type { PluginIntegrationItem } from '../types';

export const PluginsView: React.FC = () => {
  const [plugins, setPlugins] = useState<PluginIntegrationItem[]>([]);
  const [ghStatus, setGhStatus] = useState<{ installed: boolean; loggedIn: boolean; username: string; summary: string } | null>(null);
  const [category, setCategory] = useState<'all' | 'git' | 'cloud' | 'database' | 'browser' | 'docs' | 'custom'>('all');
  const [search, setSearch] = useState('');
  const [tokenInputs, setTokenInputs] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add Custom MCP state
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customType, setCustomType] = useState<'remote' | 'local'>('remote');
  const [customUrl, setCustomUrl] = useState('');
  const [customCmd, setCustomCmd] = useState('');
  const [configPreview, setConfigPreview] = useState<string | null>(null);
  const [restartingEngine, setRestartingEngine] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await window.gravityAPI.listPlugins();
      setPlugins(res?.plugins || []);
      setGhStatus(res?.githubCli || null);
    } catch (err: any) {
      setFeedback(`Could not load plugins: ${err?.message || 'Unknown error'}`);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleMcp = async (plugin: PluginIntegrationItem) => {
    setBusyId(plugin.id);
    setFeedback(null);
    try {
      const res = await window.gravityAPI.togglePluginMcp({
        pluginId: plugin.id,
        enabled: !plugin.mcpEnabled
      });
      if (res?.plugins) setPlugins(res.plugins);
      if (res?.githubCli) setGhStatus(res.githubCli);
      if (!res?.ok && res?.error) {
        setFeedback(res.error);
      } else {
        setFeedback(
          `${plugin.name} MCP ${!plugin.mcpEnabled ? 'enabled' : 'disabled'} in OpenCode config.`
        );
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConnectToken = async (plugin: PluginIntegrationItem) => {
    const val = (tokenInputs[plugin.id] || '').trim();
    if (!val) return;
    setBusyId(plugin.id);
    setFeedback(null);
    try {
      const res = await window.gravityAPI.connectPluginToken({
        pluginId: plugin.id,
        token: val
      });
      setTokenInputs((prev) => ({ ...prev, [plugin.id]: '' }));
      if (res?.plugins) setPlugins(res.plugins);
      if (res?.githubCli) setGhStatus(res.githubCli);
      setFeedback(`${plugin.name} connected securely and MCP enabled!`);
    } catch (err: any) {
      setFeedback(err?.message || 'Could not save token');
    } finally {
      setBusyId(null);
    }
  };

  const handleGitHubBrowserLogin = async () => {
    setBusyId('github-login');
    const res = await window.gravityAPI.launchGitHubBrowserLogin();
    setFeedback(res?.message || 'Opened browser sign-in.');
    setBusyId(null);
  };

  const handleAddCustom = async () => {
    setFeedback(null);
    try {
      const res = await window.gravityAPI.addCustomMcp({
        name: customName,
        type: customType,
        url: customUrl,
        command: customCmd
      });
      if (res?.plugins) setPlugins(res.plugins);
      setCustomName('');
      setCustomUrl('');
      setCustomCmd('');
      setShowCustomForm(false);
      setFeedback('Custom MCP integration added.');
    } catch (err: any) {
      setFeedback(err?.message || 'Could not add custom MCP');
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

  return (
    <main className="center-stage" data-testid="plugins-view" style={{ padding: 24, overflowY: 'auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 16,
          flexWrap: 'wrap'
        }}
      >
        <div>
          <h2 style={{ fontFamily: 'var(--md-font-display)', fontSize: 21, margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: 8 }}>
            <Plug size={20} color="var(--md-sys-color-primary)" />
            Plugins &amp; Connected Accounts
          </h2>
          <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Connect GitHub, Vercel, Supabase, and MCP tools with one click. Tokens stay in your local Windows profile and never touch frontend code.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="m3-btn m3-btn-outlined" onClick={load}>
            <RefreshCw size={14} /> Refresh Status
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
            onClick={async () => {
              setRestartingEngine(true);
              const res = await window.gravityAPI.restartEngine();
              setRestartingEngine(false);
              setFeedback(res?.ok ? 'OpenCode engine restarted with latest MCP config.' : res?.error || 'Restart failed');
            }}
          >
            {restartingEngine ? 'Restarting...' : 'Restart Engine'}
          </button>
          <button className="m3-btn m3-btn-tonal" onClick={() => setShowCustomForm((v) => !v)}>
            <Plus size={14} /> Add Custom MCP
          </button>
        </div>
      </div>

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

      {feedback && (
        <div
          className="m3-card"
          style={{
            padding: '10px 14px',
            marginBottom: 14,
            background: 'var(--md-sys-color-secondary-container)',
            color: 'var(--md-sys-color-on-secondary-container)',
            fontSize: 12.5,
            display: 'flex',
            alignItems: 'center',
            gap: 8
          }}
        >
          <ShieldCheck size={15} />
          <span>{feedback}</span>
        </div>
      )}

      {showCustomForm && (
        <div className="m3-card" style={{ padding: 16, marginBottom: 16 }}>
          <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 10 }}>
            Add Custom MCP Server (Antigravity / OpenCode Compatible)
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
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>
        {filtered.map((p) => (
          <div key={p.id} className="m3-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    background: 'var(--md-sys-color-surface-container)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  {categoryIcon(p.category)}
                </div>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span>{p.name}</span>
                    {p.accountLabel && (
                      <span
                        style={{
                          fontSize: 11,
                          padding: '1px 8px',
                          borderRadius: 9999,
                          background: 'var(--md-sys-color-tertiary-container)',
                          color: 'var(--md-sys-color-on-tertiary-container)',
                          fontWeight: 600
                        }}
                      >
                        {p.accountLabel}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    {p.mcpEnabled ? 'MCP Active in Agents' : p.connected ? 'Account Linked' : 'Not Connected'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {p.category === 'custom' && (
                  <button
                    className="m3-icon-btn"
                    style={{ width: 28, height: 28 }}
                    title="Remove custom MCP"
                    onClick={async () => {
                      const res = await window.gravityAPI.removeCustomMcp(p.id);
                      if (res?.plugins) setPlugins(res.plugins);
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  className={p.mcpEnabled ? 'm3-btn m3-btn-tonal' : 'm3-btn m3-btn-filled'}
                  style={{ height: 30, padding: '0 12px', fontSize: 12 }}
                  disabled={busyId === p.id}
                  onClick={() => handleToggleMcp(p)}
                >
                  {p.mcpEnabled ? (
                    <>
                      <CheckCircle2 size={13} /> Enabled
                    </>
                  ) : (
                    'Enable MCP'
                  )}
                </button>
              </div>
            </div>

            <div style={{ fontSize: 12.5, lineHeight: 1.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {p.description}
            </div>

            {p.id === 'github' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="m3-btn m3-btn-outlined"
                  style={{ height: 30, padding: '0 12px', fontSize: 12 }}
                  onClick={handleGitHubBrowserLogin}
                >
                  <GitBranch size={13} />
                  {ghStatus?.loggedIn ? 'Switch Account in Browser' : 'Sign in via Browser (gh)'}
                </button>
                {p.docsUrl && (
                  <button
                    className="m3-btn m3-btn-text"
                    style={{ height: 30, padding: '0 8px', fontSize: 11.5 }}
                    onClick={() => window.gravityAPI.openExternal(p.docsUrl)}
                  >
                    Docs <ExternalLink size={11} />
                  </button>
                )}
              </div>
            )}

            {(p.authType === 'token-and-mcp' || p.authType === 'gh-cli') && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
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
        ))}
      </div>
    </main>
  );
};
