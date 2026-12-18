const { execFile, execFileSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const OPENCODE_CONFIG_PATH = path.join(
  process.env.USERPROFILE || '',
  '.config',
  'opencode',
  'opencode.json'
);

const BUILTIN_PLUGINS = [
  {
    id: 'github',
    name: 'GitHub',
    category: 'git',
    description:
      'Connect repositories, pull requests, issues, and code context via GitHub CLI & MCP.',
    mcpServerName: 'github',
    authType: 'gh-cli',
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/github',
    tokenUrl: 'https://github.com/settings/tokens/new',
    tokenPlaceholder: 'ghp_... (optional if signed in via gh)'
  },
  {
    id: 'vercel',
    name: 'Vercel',
    category: 'cloud',
    description:
      'Deploy previews, inspect build logs, manage environment variables & projects via Vercel MCP.',
    mcpServerName: 'vercel',
    authType: 'token-and-mcp',
    docsUrl: 'https://vercel.com/docs/mcp/vercel-mcp',
    tokenUrl: 'https://vercel.com/account/tokens',
    tokenPlaceholder: 'Vercel Access Token...'
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'database',
    description:
      'Manage Postgres tables, migrations, Edge Functions, logs & auth via Supabase MCP.',
    mcpServerName: 'supabase',
    authType: 'token-and-mcp',
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    tokenUrl: 'https://supabase.com/dashboard/account/tokens',
    tokenPlaceholder: 'sbp_... (optional browser OAuth when MCP runs)'
  },
  {
    id: 'context7',
    name: 'Context7 Docs',
    category: 'docs',
    description:
      'Fetches up-to-date framework and library documentation right inside coding sessions.',
    mcpServerName: 'context7',
    authType: 'mcp-only',
    docsUrl: 'https://context7.com'
  },
  {
    id: 'playwright',
    name: 'Playwright Browser Agent',
    category: 'browser',
    description:
      'Lets agents launch Chrome, click UI controls, inspect DOM, and capture real screenshots.',
    mcpServerName: 'playwright',
    authType: 'mcp-only',
    docsUrl: 'https://playwright.dev'
  },
  {
    id: 'filesystem',
    name: 'Workspace Filesystem',
    category: 'custom',
    description:
      'Grants safe MCP directory/file tools scoped to your Free & More Usage workspace.',
    mcpServerName: 'filesystem',
    authType: 'mcp-only',
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem'
  },
  {
    id: 'postgres',
    name: 'PostgreSQL Database',
    category: 'database',
    description:
      'Inspect schemas and run read/query tools against PostgreSQL via MCP.',
    mcpServerName: 'postgres',
    authType: 'token-and-mcp',
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/postgres',
    tokenUrl: 'https://supabase.com/dashboard',
    tokenPlaceholder: 'postgresql://user:pass@host:5432/db'
  }
];

function readOpenCodeConfig() {
  try {
    if (!fs.existsSync(OPENCODE_CONFIG_PATH)) return {};
    return JSON.parse(fs.readFileSync(OPENCODE_CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeOpenCodeConfig(cfg) {
  const dir = path.dirname(OPENCODE_CONFIG_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(OPENCODE_CONFIG_PATH, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}

const regEnvCache = new Map();

function readWindowsUserEnv(name) {
  if (process.env[name]) return process.env[name];
  if (regEnvCache.has(name)) return regEnvCache.get(name);
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', String(name)], {
      windowsHide: true,
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const m = String(out || '').match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/im);
    const val = m && m[1] ? m[1].trim() : '';
    regEnvCache.set(name, val);
    return val;
  } catch {
    regEnvCache.set(name, '');
    return '';
  }
}

function tokenizeCommand(rawCmd) {
  const tokens = [];
  let current = '';
  let quote = null;
  const s = String(rawCmd || '').trim();
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function getGitHubCliStatus() {
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['auth', 'status'],
      { windowsHide: true, timeout: 6000 },
      (err, stdout, stderr) => {
        const text = `${stdout || ''}\n${stderr || ''}`.trim();
        if (err && /not found|ENOENT/i.test(err.message)) {
          resolve({ installed: false, loggedIn: false, username: '', summary: 'GitHub CLI not installed' });
          return;
        }
        const userMatch = text.match(/Logged in to github\.com(?:\s+account|\s+as)\s+([^\s(]+)/i);
        const loggedIn = Boolean(userMatch) && !err;
        resolve({
          installed: true,
          loggedIn,
          username: userMatch ? userMatch[1] : '',
          summary: loggedIn ? `Signed in as @${userMatch[1]}` : 'Not signed in yet'
        });
      }
    );
  });
}

function getGitHubCliToken() {
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['auth', 'token'],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err) resolve('');
        else resolve(String(stdout || '').trim());
      }
    );
  });
}

function launchGitHubBrowserLogin() {
  return new Promise((resolve) => {
    try {
      if (process.platform === 'win32') {
        const child = spawn(
          process.env.ComSpec || 'cmd.exe',
          ['/c', 'start', '""', 'cmd', '/k', 'gh auth login --web --git-protocol https'],
          { detached: true, stdio: 'ignore', windowsHide: false }
        );
        child.unref();
      } else {
        const child = spawn('gh', ['auth', 'login', '--web', '--git-protocol', 'https'], {
          detached: true,
          stdio: 'ignore'
        });
        child.unref();
      }
      resolve({
        ok: true,
        message: 'Opened GitHub browser sign-in window. Click Refresh once you finish authorizing.'
      });
    } catch (err) {
      resolve({ ok: false, message: err?.message || 'Could not launch GitHub login.' });
    }
  });
}

async function listPlugins() {
  const cfg = readOpenCodeConfig();
  const servers = (cfg.mcp && cfg.mcp.servers) || {};
  const gh = await getGitHubCliStatus();

  const items = BUILTIN_PLUGINS.map((meta) => {
    const serverCfg = servers[meta.mcpServerName];
    const mcpEnabled = Boolean(serverCfg && serverCfg.enabled !== false);
    let connected = mcpEnabled;
    let accountLabel = '';

    if (meta.id === 'github') {
      const hasEnvPat = Boolean(readWindowsUserEnv('GITHUB_PERSONAL_ACCESS_TOKEN'));
      connected = Boolean(gh.loggedIn || hasEnvPat || mcpEnabled);
      accountLabel = gh.loggedIn ? `@${gh.username}` : hasEnvPat ? 'Token configured' : '';
    } else if (meta.id === 'vercel') {
      const hasToken = Boolean(readWindowsUserEnv('VERCEL_TOKEN'));
      connected = Boolean(hasToken || mcpEnabled);
      accountLabel = hasToken ? 'Token configured' : mcpEnabled ? 'Remote MCP active' : '';
    } else if (meta.id === 'supabase') {
      const hasToken = Boolean(readWindowsUserEnv('SUPABASE_ACCESS_TOKEN'));
      connected = Boolean(hasToken || mcpEnabled);
      accountLabel = hasToken ? 'Token configured' : mcpEnabled ? 'Remote MCP active' : '';
    } else {
      accountLabel = mcpEnabled ? 'MCP Ready' : '';
    }

    return {
      ...meta,
      connected,
      accountLabel,
      mcpEnabled
    };
  });

  const builtinNames = new Set(BUILTIN_PLUGINS.map((b) => b.mcpServerName));
  for (const [key, srv] of Object.entries(servers)) {
    if (builtinNames.has(key)) continue;
    const isEnabled = srv?.enabled !== false;
    items.push({
      id: `custom:${key}`,
      name: key,
      category: 'custom',
      description:
        srv?.type === 'remote'
          ? `Remote MCP endpoint: ${srv.url}`
          : `Local MCP command: ${(srv?.command || []).join(' ')}`,
      connected: isEnabled,
      accountLabel: srv?.type === 'remote' ? 'Remote MCP' : 'Local MCP',
      mcpEnabled: isEnabled,
      mcpServerName: key,
      authType: 'mcp-only'
    });
  }

  return { plugins: items, githubCli: gh };
}

async function buildMcpEntry(pluginId) {
  if (pluginId === 'vercel') {
    const headers = process.env.VERCEL_TOKEN
      ? { Authorization: `Bearer ${process.env.VERCEL_TOKEN}` }
      : undefined;
    return {
      ok: true,
      entry: {
        type: 'remote',
        url: 'https://mcp.vercel.com',
        ...(headers ? { headers } : {})
      }
    };
  }
  if (pluginId === 'supabase') {
    const headers = process.env.SUPABASE_ACCESS_TOKEN
      ? { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}` }
      : undefined;
    return {
      ok: true,
      entry: {
        type: 'remote',
        url: 'https://mcp.supabase.com/mcp',
        ...(headers ? { headers } : {})
      }
    };
  }
  if (pluginId === 'context7') {
    return { ok: true, entry: { type: 'remote', url: 'https://mcp.context7.com/mcp' } };
  }
  if (pluginId === 'playwright') {
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['npx', '-y', '@playwright/mcp@latest', '--browser', 'chrome']
      }
    };
  }
  if (pluginId === 'filesystem') {
    const workspaceRoot = path.resolve(__dirname, '..', '..');
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['npx', '-y', '@modelcontextprotocol/server-filesystem', workspaceRoot]
      }
    };
  }
  if (pluginId === 'postgres') {
    const pgUrl = process.env.POSTGRES_URL || '';
    if (!pgUrl) {
      return {
        ok: false,
        error: 'Save your PostgreSQL connection URL below first to enable Postgres MCP.'
      };
    }
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['npx', '-y', '@modelcontextprotocol/server-postgres', pgUrl]
      }
    };
  }
  if (pluginId === 'github') {
    const token = process.env.GITHUB_PERSONAL_ACCESS_TOKEN || (await getGitHubCliToken());
    if (!token) {
      return {
        ok: false,
        error: 'Sign in with GitHub first or save a GitHub Personal Access Token below.'
      };
    }
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['npx', '-y', '@modelcontextprotocol/server-github'],
        environment: {
          GITHUB_PERSONAL_ACCESS_TOKEN: token
        }
      }
    };
  }
  return { ok: false, error: 'Unknown built-in plugin' };
}

async function togglePluginMcp(pluginId, enabled) {
  const cfg = readOpenCodeConfig();
  if (!cfg.mcp) cfg.mcp = {};
  if (!cfg.mcp.servers) cfg.mcp.servers = {};

  const isCustom = String(pluginId || '').startsWith('custom:');
  const targetKey = isCustom ? pluginId.slice(7) : pluginId;

  if (!enabled) {
    if (isCustom && cfg.mcp.servers[targetKey]) {
      cfg.mcp.servers[targetKey] = { ...cfg.mcp.servers[targetKey], enabled: false };
    } else {
      delete cfg.mcp.servers[targetKey];
    }
    writeOpenCodeConfig(cfg);
    return { ok: true, ...(await listPlugins()) };
  }

  if (isCustom || (cfg.mcp.servers[targetKey] && !BUILTIN_PLUGINS.some((b) => b.id === targetKey))) {
    if (!cfg.mcp.servers[targetKey]) {
      return { ok: false, error: `Custom MCP "${targetKey}" not found.`, ...(await listPlugins()) };
    }
    cfg.mcp.servers[targetKey] = { ...cfg.mcp.servers[targetKey], enabled: true };
    writeOpenCodeConfig(cfg);
    return { ok: true, ...(await listPlugins()) };
  }

  const built = await buildMcpEntry(targetKey);
  if (!built.ok) {
    return { ok: false, error: built.error, ...(await listPlugins()) };
  }
  cfg.mcp.servers[targetKey] = built.entry;
  writeOpenCodeConfig(cfg);
  return { ok: true, ...(await listPlugins()) };
}

async function connectPluginToken(pluginId, token, store) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('Token cannot be empty');

  const envMap = {
    github: 'GITHUB_PERSONAL_ACCESS_TOKEN',
    vercel: 'VERCEL_TOKEN',
    supabase: 'SUPABASE_ACCESS_TOKEN',
    postgres: 'POSTGRES_URL'
  };
  const envName = envMap[pluginId];
  if (!envName) throw new Error('This integration does not use a token');

  await store.saveWindowsEnvVar(envName, clean);
  return togglePluginMcp(pluginId, true);
}

async function addCustomMcp({ name, type, url, command }) {
  const slug = String(name || '').trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  if (!slug || !/^[a-z0-9-_]{2,40}$/.test(slug)) {
    throw new Error('Server name must be 2-40 letters, digits, dashes, or underscores.');
  }
  const cfg = readOpenCodeConfig();
  if (!cfg.mcp) cfg.mcp = {};
  if (!cfg.mcp.servers) cfg.mcp.servers = {};

  if (type === 'remote') {
    const cleanUrl = String(url || '').trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      throw new Error('Remote MCP URL must start with http:// or https://');
    }
    cfg.mcp.servers[slug] = { type: 'remote', url: cleanUrl, enabled: true };
  } else {
    const parts = tokenizeCommand(command);
    if (parts.length === 0) throw new Error('Local command cannot be empty');
    cfg.mcp.servers[slug] = { type: 'local', command: parts, enabled: true };
  }

  writeOpenCodeConfig(cfg);
  return { ok: true, ...(await listPlugins()) };
}

async function removeCustomMcp(name) {
  const slug = String(name || '').replace(/^custom:/, '').trim();
  const cfg = readOpenCodeConfig();
  if (cfg.mcp?.servers?.[slug]) {
    delete cfg.mcp.servers[slug];
    writeOpenCodeConfig(cfg);
  }
  return { ok: true, ...(await listPlugins()) };
}

function getRedactedConfigPreview() {
  const cfg = readOpenCodeConfig();
  const clone = JSON.parse(JSON.stringify(cfg));
  const redactSecret = (val) => (typeof val === 'string' && val.length > 0 ? '***REDACTED***' : val);

  if (clone.mcp && clone.mcp.servers) {
    for (const srv of Object.values(clone.mcp.servers)) {
      if (srv && srv.environment && typeof srv.environment === 'object') {
        for (const k of Object.keys(srv.environment)) {
          if (/(token|key|secret|password|url)/i.test(k)) {
            srv.environment[k] = redactSecret(srv.environment[k]);
          }
        }
      }
      if (srv && srv.headers && typeof srv.headers === 'object') {
        for (const k of Object.keys(srv.headers)) {
          if (/(auth|token|key|secret)/i.test(k)) {
            srv.headers[k] = redactSecret(srv.headers[k]);
          }
        }
      }
      if (Array.isArray(srv?.command)) {
        srv.command = srv.command.map((arg) =>
          typeof arg === 'string' && /^(postgresql:\/\/|postgres:\/\/)/i.test(arg)
            ? '***REDACTED_POSTGRES_URL***'
            : arg
        );
      }
    }
  }
  return JSON.stringify(clone, null, 2);
}

module.exports = {
  getGitHubCliStatus,
  launchGitHubBrowserLogin,
  listPlugins,
  togglePluginMcp,
  connectPluginToken,
  addCustomMcp,
  removeCustomMcp,
  getRedactedConfigPreview,
  tokenizeCommand
};
