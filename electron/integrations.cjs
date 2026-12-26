const { execFile, execFileSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const videoEngine = require('./videoEngine.cjs');
const googleDriveAuth = require('./googleDriveAuth.cjs');

const APP_ROOT = path.resolve(__dirname, '..');
const ATTACHMENTS_DIR = path.join(APP_ROOT, 'data', 'attachments');
const QUICK_CHATS_DIR = path.join(APP_ROOT, 'data', 'quick-chats');
const STATE_JSON_PATH = path.join(APP_ROOT, 'data', 'studio-state.json');

const OPENCODE_CONFIG_PATH = path.join(
  process.env.USERPROFILE || '',
  '.config',
  'opencode',
  'opencode.json'
);

const GITHUB_MCP_URL = 'https://api.githubcopilot.com/mcp/';
const VERCEL_MCP_URL = 'https://mcp.vercel.com';
const SUPABASE_MCP_URL = 'https://mcp.supabase.com/mcp';
const CONTEXT7_MCP_URL = 'https://mcp.context7.com/mcp';
const VERCEL_REST_MCP_SCRIPT = path.resolve(__dirname, 'vercelRestMcp.cjs');
const GRAVITY_TOOLS_MCP_SCRIPT = path.resolve(__dirname, 'gravityToolsMcp.cjs');
const GOOGLE_DRIVE_MCP_SCRIPT = path.resolve(__dirname, 'googleDriveMcp.cjs');

const BUILTIN_PLUGINS = [
  {
    id: 'github',
    name: 'GitHub',
    category: 'git',
    description:
      'Connect repositories, pull requests, issues, branches, and file commits via GitHub official remote MCP & GitHub CLI.',
    mcpServerName: 'github',
    mcpUrl: GITHUB_MCP_URL,
    transportLabel: 'Remote MCP',
    authType: 'gh-cli',
    domains: ['api.githubcopilot.com', 'github.com'],
    quickPrompts: [
      'List my recent GitHub repositories and open pull requests',
      'Check the latest commits on this repository and summarize changes',
      'Review open issues and suggest which one to tackle first'
    ],
    skillPluginNames: ['github', 'git'],
    permissionsSummary: {
      read: 'Read repositories, branches, commits, issues, PRs, and files authorized by your GitHub token.',
      write: 'Create branches, commits, issues, PRs, and comments (destructive actions require approval).'
    },
    docsUrl: 'https://docs.github.com/en/copilot/how-tos/provide-context/use-mcp-with-copilot/use-github-mcp-server',
    tokenUrl: 'https://github.com/settings/tokens/new',
    tokenPlaceholder: 'ghp_... (optional if signed in via gh CLI)'
  },
  {
    id: 'vercel',
    name: 'Vercel',
    category: 'cloud',
    description:
      'Inspect projects, deployments, build logs, domains, and redacted env vars via Gravity Studio\'s local Vercel REST MCP bridge.',
    mcpServerName: 'vercel',
    mcpUrl: 'https://api.vercel.com',
    transportLabel: 'Local REST MCP Bridge',
    authType: 'token-and-mcp',
    authNote:
      'Uses your local VERCEL_TOKEN with Gravity Studio\'s zero-dependency Vercel REST MCP bridge (11 real tools, zero secrets written to opencode.json). Note: Vercel\'s hosted mcp.vercel.com requires OAuth 2.1 on an allowlisted client.',
    domains: ['api.vercel.com'],
    quickPrompts: [
      'List my Vercel projects and latest deployment statuses',
      'Investigate my latest failed Vercel deployment logs',
      'List domains and environment variable names on my Vercel project'
    ],
    skillPluginNames: ['vercel-plugin'],
    permissionsSummary: {
      read: 'List projects, deployments, build logs, domains, and env var names (secret values are always redacted).',
      write: 'Redeploy or cancel deployments via Vercel REST API (subject to Gravity Studio permission rules).'
    },
    docsUrl: 'https://vercel.com/docs/rest-api',
    tokenUrl: 'https://vercel.com/account/tokens',
    tokenPlaceholder: 'Vercel Access Token (VERCEL_TOKEN)...'
  },
  {
    id: 'supabase',
    name: 'Supabase',
    category: 'database',
    description:
      'Manage Postgres tables, migrations, Edge Functions, logs & auth directly in chat via Supabase MCP.',
    mcpServerName: 'supabase',
    mcpUrl: SUPABASE_MCP_URL,
    transportLabel: 'Remote MCP',
    authType: 'token-and-mcp',
    domains: ['mcp.supabase.com', 'api.supabase.com'],
    quickPrompts: [
      'List my Supabase projects and database tables',
      'Check my Supabase project advisors for security or performance issues',
      'Inspect recent Edge Functions and logs on my Supabase project'
    ],
    skillPluginNames: ['supabase'],
    permissionsSummary: {
      read: 'List projects, schemas, tables, advisors, migrations, Edge Functions, and logs.',
      write: 'Run SQL, apply migrations, and deploy Edge Functions (destructive SQL requires approval).'
    },
    docsUrl: 'https://supabase.com/docs/guides/getting-started/mcp',
    tokenUrl: 'https://supabase.com/dashboard/account/tokens',
    tokenPlaceholder: 'sbp_... (Personal Access Token)'
  },
  {
    id: 'context7',
    name: 'Context7 Docs',
    category: 'docs',
    description:
      'Fetches up-to-date framework and library documentation right inside coding sessions.',
    mcpServerName: 'context7',
    mcpUrl: CONTEXT7_MCP_URL,
    transportLabel: 'Remote MCP',
    authType: 'mcp-only',
    domains: ['mcp.context7.com'],
    quickPrompts: [
      'Look up the latest Next.js App Router docs with Context7',
      'Check current React 19 hook API documentation via Context7',
      'Fetch Supabase JS client query examples using Context7'
    ],
    skillPluginNames: ['context7'],
    permissionsSummary: {
      read: 'Resolve library IDs and read public framework documentation.',
      write: 'Read-only (no account writes).'
    },
    docsUrl: 'https://context7.com'
  },
  {
    id: 'playwright',
    name: 'Playwright Browser Agent',
    category: 'browser',
    description:
      'Lets agents launch Chrome, click UI controls, inspect DOM, and capture real screenshots.',
    mcpServerName: 'playwright',
    transportLabel: 'Local MCP (npx)',
    authType: 'mcp-only',
    domains: ['localhost (Chrome / Playwright)'],
    quickPrompts: [
      'Open http://localhost:5173 with Playwright and check console errors',
      'Inspect the responsive layout of the active page at mobile width',
      'Click through the primary navigation and report any broken links'
    ],
    skillPluginNames: ['playwright', 'browser'],
    permissionsSummary: {
      read: 'Navigate pages, read DOM snapshots, console logs, and capture screenshots.',
      write: 'Click buttons, fill forms, and interact with browser tabs.'
    },
    docsUrl: 'https://playwright.dev'
  },
  {
    id: 'filesystem',
    name: 'Workspace Filesystem',
    category: 'custom',
    description:
      'Grants safe MCP directory/file tools scoped to your Free & More Usage workspace.',
    mcpServerName: 'filesystem',
    transportLabel: 'Local MCP (npx)',
    authType: 'mcp-only',
    domains: ['Local Workspace'],
    quickPrompts: [
      'List files in the active workspace directory',
      'Search for configuration files across the workspace'
    ],
    skillPluginNames: [],
    permissionsSummary: {
      read: 'List and read files strictly inside the workspace root.',
      write: 'Create/edit files strictly inside the workspace root.'
    },
    docsUrl: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem'
  },
  {
    id: 'postgres',
    name: 'PostgreSQL Database',
    category: 'database',
    description:
      'Inspect schemas and run read/query tools against PostgreSQL via MCP.',
    mcpServerName: 'postgres',
    transportLabel: 'Local MCP (npx)',
    authType: 'token-and-mcp',
    domains: ['Configured Postgres Host'],
    quickPrompts: [
      'List all tables and columns in my PostgreSQL database',
      'Run a read-only row count check on the main tables'
    ],
    skillPluginNames: ['postgres'],
    permissionsSummary: {
      read: 'Inspect database schemas and run SELECT queries.',
      write: 'Depends on the role configured in POSTGRES_URL (read-only recommended).'
    },
    docsUrl: 'https://github.com/modelcontextprotocol/servers-archived/tree/main/src/postgres',
    tokenUrl: 'https://supabase.com/dashboard',
    tokenPlaceholder: 'postgresql://user:pass@host:5432/db'
  },
  {
    id: 'gravity-tools',
    name: 'Local OCR & Document Tools',
    category: 'custom',
    description:
      'Runs 100% local, offline OCR (PDF/images + searchable PDF export), styled PDF reports, formula-bearing Excel (.xlsx), Word (.docx), ZIP, and batch file tools.',
    mcpServerName: 'gravity-tools',
    transportLabel: 'Local MCP (Built-in)',
    authType: 'mcp-only',
    domains: ['Local Machine (Offline)'],
    quickPrompts: [
      'Check if my local OCR and document engine is ready',
      'Run offline OCR on a scanned PDF and export a searchable PDF',
      'Generate a styled PDF report and Excel inventory workbook'
    ],
    skillPluginNames: [],
    permissionsSummary: {
      read: 'Read PDFs, images, Office files, and ZIP archives inside your project (zero cloud uploads).',
      write: 'Create/export OCR text, searchable PDFs, styled PDF/XLSX/DOCX files, ZIP archives, and batch edits.'
    },
    docsUrl: 'https://github.com/milinddwivedi/Gravity-Studio'
  },
  {
    id: 'google-drive',
    name: 'Google Drive',
    category: 'cloud',
    description:
      'Browse, organize, upload, download, and sync Colab notebooks, Blender scenes, and rendered videos with Google Drive via Gravity Studio\'s local REST MCP bridge.',
    mcpServerName: 'google-drive',
    mcpUrl: 'https://www.googleapis.com/drive/v3',
    transportLabel: 'Local REST MCP Bridge',
    authType: 'google-oauth',
    authNote:
      'Uses official Google OAuth 2.0 (PKCE + local loopback) or a direct access token. Credentials stay strictly in data/google-drive.vault.json (gitignored, never written to opencode.json).',
    domains: ['www.googleapis.com', 'accounts.google.com', 'oauth2.googleapis.com'],
    quickPrompts: [
      'Check my Google Drive storage quota and list top-level folders',
      'List files inside VideoProductionStudio/outbox and download the latest cloud render',
      'Upload hero_turbine_blade.blend to VideoProductionStudio/inbox for Colab Pro GPU rendering',
      'Audit loose files in my Google Drive root and suggest a clean folder structure'
    ],
    skillPluginNames: ['gdrive'],
    permissionsSummary: {
      read: 'Inspect Drive quota, list/search folders, read metadata, and download files.',
      write: 'Create folders, upload/update files, move, and rename items (no permanent delete or empty-trash tools exposed).'
    },
    docsUrl: 'https://console.cloud.google.com/apis/credentials',
    tokenUrl: 'https://developers.google.com/oauthplayground/',
    tokenPlaceholder: 'Paste Google OAuth Access Token (ya29...) OR OAuth Client JSON...'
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

function sanitizeErrorText(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***')
    .replace(/(gho_|ghp_|sbp_|vcp_|sk-or-|AIza)[A-Za-z0-9_\-]+/gi, '$1***')
    .replace(/ya29\.[A-Za-z0-9._\-]+/gi, 'ya29.***')
    .replace(/GOCSPX-[A-Za-z0-9._\-]+/gi, 'GOCSPX-***')
    .replace(/1\/\/[A-Za-z0-9._\-]+/gi, '1//***')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, 'postgresql://***')
    .trim();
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

let ghCliStatusCache = null;
const GH_CLI_STATUS_TTL_MS = 60_000;

function invalidateGitHubCliStatusCache() {
  ghCliStatusCache = null;
}

function getGitHubCliStatus(opts = {}) {
  const forceRefresh = Boolean(opts && opts.forceRefresh);
  if (!forceRefresh && ghCliStatusCache && Date.now() - ghCliStatusCache.at < GH_CLI_STATUS_TTL_MS) {
    return Promise.resolve(ghCliStatusCache.value);
  }
  return new Promise((resolve) => {
    execFile(
      'gh',
      ['auth', 'status'],
      { windowsHide: true, timeout: 6000 },
      (err, stdout, stderr) => {
        const text = `${stdout || ''}\n${stderr || ''}`.trim();
        if (err && /not found|ENOENT/i.test(err.message)) {
          const val = { installed: false, loggedIn: false, username: '', summary: 'GitHub CLI not installed' };
          ghCliStatusCache = { at: Date.now(), value: val };
          resolve(val);
          return;
        }
        const userMatch = text.match(/Logged in to github\.com(?:\s+account|\s+as)\s+([^\s(]+)/i);
        const loggedIn = Boolean(userMatch) && !err;
        const val = {
          installed: true,
          loggedIn,
          username: userMatch ? userMatch[1] : '',
          summary: loggedIn ? `Signed in as @${userMatch[1]}` : 'Not signed in yet'
        };
        ghCliStatusCache = { at: Date.now(), value: val };
        resolve(val);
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
  invalidateGitHubCliStatusCache();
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

function isLocalVercelBridgeCfg(serverCfg) {
  if (!serverCfg || serverCfg.type !== 'local' || !Array.isArray(serverCfg.command)) return false;
  return serverCfg.command.some((arg) => String(arg || '').toLowerCase().includes('vercelrestmcp.cjs'));
}

function isLocalGravityToolsBridgeCfg(serverCfg) {
  if (!serverCfg || serverCfg.type !== 'local' || !Array.isArray(serverCfg.command)) return false;
  return serverCfg.command.some((arg) => String(arg || '').toLowerCase().includes('gravitytoolsmcp.cjs'));
}

function isLocalGoogleDriveBridgeCfg(serverCfg) {
  if (!serverCfg || serverCfg.type !== 'local' || !Array.isArray(serverCfg.command)) return false;
  return serverCfg.command.some((arg) => String(arg || '').toLowerCase().includes('googledrivemcp.cjs'));
}

function getLocalGoogleDriveTools() {
  try {
    const mod = require('./googleDriveMcp.cjs');
    return (mod.getGoogleDriveMcpTools() || []).map((t) => t.name);
  } catch {
    return [];
  }
}

function getLocalGravityTools() {
  try {
    const mod = require('./gravityToolsMcp.cjs');
    return (mod.getGravityToolsMcpTools() || []).map((t) => t.name);
  } catch {
    return [];
  }
}

function collectAuthorizedWorkspaceRoots(extraRoots = []) {
  const roots = [];
  const seen = new Set();
  const push = (p) => {
    if (!p) return;
    try {
      const abs = path.resolve(String(p));
      const key = abs.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        roots.push(abs);
      }
    } catch {}
  };
  let registeredDirs = [];
  try {
    if (fs.existsSync(STATE_JSON_PATH)) {
      const st = JSON.parse(fs.readFileSync(STATE_JSON_PATH, 'utf8'));
      registeredDirs = (st?.projects || []).map((p) => p?.path).filter(Boolean);
    }
  } catch {}
  for (const d of registeredDirs) push(d);
  for (const d of Array.isArray(extraRoots) ? extraRoots : []) push(d);
  const studioDir = videoEngine.resolveStudioDir('', registeredDirs);
  if (studioDir) push(studioDir);
  push(ATTACHMENTS_DIR);
  push(QUICK_CHATS_DIR);
  return roots;
}

function buildGravityToolsEnv(extraRoots = []) {
  const authorizedRoots = collectAuthorizedWorkspaceRoots(extraRoots);
  return {
    GRAVITY_AUTHORIZED_WORKSPACES: JSON.stringify(authorizedRoots)
  };
}

function ensureGravityToolsMcpConfigured({ authorizedRoots = [] } = {}) {
  try {
    if (!fs.existsSync(GRAVITY_TOOLS_MCP_SCRIPT)) return false;
    const cfg = readOpenCodeConfig();
    if (!cfg.mcp) cfg.mcp = {};
    if (!cfg.mcp.servers) cfg.mcp.servers = {};
    const cur = cfg.mcp.servers['gravity-tools'];
    if (cur && (cur.disabled === true || cur.enabled === false)) return false;
    const envBlock = buildGravityToolsEnv(authorizedRoots);
    const desired = {
      type: 'local',
      command: ['node', GRAVITY_TOOLS_MCP_SCRIPT],
      environment: { ...(cur?.environment || {}), ...envBlock },
      env: { ...(cur?.env || {}), ...envBlock },
      codemode: false
    };
    if (
      !cur ||
      JSON.stringify(cur.command) !== JSON.stringify(desired.command) ||
      cur.codemode === undefined ||
      cur?.environment?.GRAVITY_AUTHORIZED_WORKSPACES !== envBlock.GRAVITY_AUTHORIZED_WORKSPACES ||
      cur?.env?.GRAVITY_AUTHORIZED_WORKSPACES !== envBlock.GRAVITY_AUTHORIZED_WORKSPACES
    ) {
      cfg.mcp.servers['gravity-tools'] = { ...(cur || {}), ...desired, codemode: cur?.codemode === true ? true : false };
      writeOpenCodeConfig(cfg);
      return true;
    }
    return true;
  } catch {
    return false;
  }
}

function ensureMcpDirectToolMode() {
  try {
    ensureGravityToolsMcpConfigured();
    const cfg = readOpenCodeConfig();
    if (!cfg.mcp || !cfg.mcp.servers || typeof cfg.mcp.servers !== 'object') return false;
    let changed = false;
    for (const [name, server] of Object.entries(cfg.mcp.servers)) {
      if (!server || typeof server !== 'object') continue;
      if (server.disabled === true || server.enabled === false) continue;
      if (server.codemode === undefined) {
        cfg.mcp.servers[name] = { ...server, codemode: false };
        changed = true;
      }
    }
    if (changed) {
      writeOpenCodeConfig(cfg);
    }
    return changed;
  } catch {
    return false;
  }
}

function getLocalVercelTools() {
  try {
    const mod = require('./vercelRestMcp.cjs');
    return (mod.getVercelRestMcpTools() || []).map((t) => t.name);
  } catch {
    return [];
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function probeMcpInitialize(url, token) {
  try {
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream'
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-03-26',
            capabilities: {},
            clientInfo: { name: 'gravity-studio-probe', version: '1.0' }
          }
        })
      },
      7000
    );
    if (res.ok) {
      const sessionId = res.headers.get('mcp-session-id') || '';
      let toolCount = undefined;
      let tools = undefined;
      try {
        const tlHeaders = { ...headers };
        if (sessionId) tlHeaders['Mcp-Session-Id'] = sessionId;
        const tlRes = await fetchWithTimeout(
          url,
          {
            method: 'POST',
            headers: tlHeaders,
            body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
          },
          7000
        );
        if (tlRes.ok) {
          const text = await tlRes.text();
          const dataLine = text
            .split(/\r?\n/)
            .find((line) => line.startsWith('data:'))
            ?.slice(5)
            .trim();
          const parsed = JSON.parse(dataLine || text);
          if (Array.isArray(parsed?.result?.tools)) {
            tools = parsed.result.tools.map((t) => t.name).filter(Boolean);
            toolCount = tools.length;
          }
        }
      } catch {
        // Optional tool count enrichment
      }
      return { ok: true, status: 'connected', httpStatus: res.status, toolCount, tools };
    }
    if (res.status === 401 || res.status === 403) {
      const wwwAuth = res.headers.get('www-authenticate') || '';
      const descMatch = wwwAuth.match(/error_description="([^"]+)"/i);
      const error = descMatch
        ? sanitizeErrorText(descMatch[1])
        : `HTTP ${res.status} Unauthorized`;
      return { ok: false, status: 'needs_auth', httpStatus: res.status, error };
    }
    return {
      ok: false,
      status: 'error',
      httpStatus: res.status,
      error: `HTTP ${res.status} ${res.statusText || ''}`.trim()
    };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      error: sanitizeErrorText(
        err?.name === 'AbortError' ? 'Timed out connecting to MCP endpoint' : err?.message || 'Network error'
      )
    };
  }
}

async function probeRestEndpoint(pluginId, token) {
  if (!token) return { status: 'missing', detail: '' };
  try {
    if (pluginId === 'supabase') {
      const res = await fetchWithTimeout(
        'https://api.supabase.com/v1/projects',
        { headers: { Authorization: `Bearer ${token}` } },
        6000
      );
      if (res.ok) {
        const list = await res.json().catch(() => []);
        const count = Array.isArray(list) ? list.length : 0;
        return {
          status: 'ok',
          detail: `REST API OK (${count} project${count === 1 ? '' : 's'})`
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { status: 'unauthorized', detail: `REST API HTTP ${res.status} (token rejected)` };
      }
      return { status: 'error', detail: `REST API HTTP ${res.status}` };
    }
    if (pluginId === 'vercel') {
      const res = await fetchWithTimeout(
        'https://api.vercel.com/v9/projects',
        { headers: { Authorization: `Bearer ${token}` } },
        6000
      );
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const count = Array.isArray(data?.projects) ? data.projects.length : 0;
        return {
          status: 'ok',
          detail: `REST API OK (${count} project${count === 1 ? '' : 's'} accessible)`
        };
      }
      if (res.status === 401 || res.status === 403) {
        return { status: 'unauthorized', detail: `REST API HTTP ${res.status} (token rejected or missing scope)` };
      }
      return { status: 'error', detail: `REST API HTTP ${res.status}` };
    }
    return { status: 'unchecked', detail: '' };
  } catch (err) {
    return {
      status: 'error',
      detail: sanitizeErrorText(err?.name === 'AbortError' ? 'REST check timed out' : err?.message || 'Network error')
    };
  }
}

function normalizeLiveMcpItems(raw) {
  const map = new Map();
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
  for (const item of list) {
    if (!item || !item.name) continue;
    const st = item.status && typeof item.status === 'object' ? item.status : { status: item.status };
    const statusStr = String(st.status || 'unknown').toLowerCase();
    map.set(item.name, {
      name: item.name,
      status: statusStr,
      error: st.error ? sanitizeErrorText(st.error) : '',
      title: item.title || '',
      integrationID: item.integrationID || ''
    });
  }
  return map;
}

async function getLiveMcpMap(bridge, directory, { warmUp = false, expectedServers = [] } = {}) {
  if (!bridge || !bridge.started || typeof bridge.listMcpServers !== 'function') {
    return { available: false, map: new Map() };
  }
  try {
    let raw = await bridge.listMcpServers(directory);
    let map = normalizeLiveMcpItems(raw);
    const missingExpected = expectedServers.filter((name) => !map.has(name));
    if (warmUp && (map.size === 0 || missingExpected.length > 0) && typeof bridge.warmUpMcp === 'function') {
      await bridge.warmUpMcp(directory, { waitMs: 6500, expectedServers });
      raw = await bridge.listMcpServers(directory);
      map = normalizeLiveMcpItems(raw);
    }
    return { available: true, map };
  } catch {
    return { available: false, map: new Map() };
  }
}

async function ensurePlaywrightMcpReady({ bridge = null, directory = undefined } = {}) {
  const cfg = readOpenCodeConfig();
  const pwCfg = cfg?.mcp?.servers?.playwright;
  const enabled = Boolean(pwCfg && pwCfg.enabled !== false && pwCfg.disabled !== true);
  if (!enabled) {
    return {
      ok: false,
      status: 'disabled',
      error: 'Playwright Browser Agent is disabled. Enable it in Plugins first.'
    };
  }
  const hasChrome =
    fs.existsSync('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe') ||
    fs.existsSync('C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe') ||
    fs.existsSync('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe') ||
    process.platform !== 'win32';
  if (!hasChrome) {
    return {
      ok: false,
      status: 'error',
      error: 'Chrome or Edge was not found on this PC. Install Google Chrome to run the Playwright Browser Agent.'
    };
  }
  if (!bridge || !bridge.started) {
    return {
      ok: false,
      status: 'saved_not_loaded',
      error: 'Gravity Studio coding engine is still starting. Retry in a moment.'
    };
  }
  const live = await getLiveMcpMap(bridge, directory, { warmUp: true, expectedServers: ['playwright'] });
  const entry = live.map.get('playwright');
  if (entry?.status === 'connected') {
    return { ok: true, status: 'connected', error: '' };
  }
  if (entry?.status === 'failed' || entry?.status === 'error') {
    return { ok: false, status: 'error', error: entry.error || 'Playwright MCP failed to start.' };
  }
  return {
    ok: false,
    status: entry?.status || 'saved_not_loaded',
    error: 'Playwright MCP is still warming up. Retry in a few seconds.'
  };
}

function extractBearerFromServerCfg(serverCfg) {
  const auth = serverCfg?.headers?.Authorization || serverCfg?.headers?.authorization || '';
  const m = String(auth).match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : '';
}

async function listPlugins(options = {}) {
  const { bridge = null, directory = undefined, liveProbe = false, warmUp = false } = options || {};
  ensureGravityToolsMcpConfigured();
  const cfg = readOpenCodeConfig();
  const servers = (cfg.mcp && cfg.mcp.servers) || {};
  const expectedEnabledLocal = Object.entries(servers)
    .filter(([, srv]) => srv && srv.enabled !== false && srv.disabled !== true && srv.type === 'local')
    .map(([name]) => name);
  const [gh, liveMcp] = await Promise.all([
    getGitHubCliStatus(),
    getLiveMcpMap(bridge, directory, {
      warmUp: Boolean(liveProbe || warmUp),
      expectedServers: expectedEnabledLocal
    })
  ]);
  const gdSummary = googleDriveAuth.getPublicDriveAuthSummary();
  const checkedAt = liveProbe || liveMcp.available ? Date.now() : undefined;

  // Optional direct probes when user clicks "Test Live Connections"
  const probeResults = {};
  if (liveProbe) {
    const tasks = [];
    // GitHub
    const ghCfg = servers.github;
    const ghToken =
      readWindowsUserEnv('GITHUB_PERSONAL_ACCESS_TOKEN') ||
      extractBearerFromServerCfg(ghCfg) ||
      (gh.loggedIn ? await getGitHubCliToken() : '');
    if (ghCfg && ghCfg.disabled !== true && ghCfg.enabled !== false && ghToken) {
      tasks.push(
        probeMcpInitialize(ghCfg.url || GITHUB_MCP_URL, ghToken).then((r) => {
          probeResults.github = { mcp: r };
        })
      );
    }
    // Vercel (supports both local REST MCP bridge and legacy remote mcp.vercel.com)
    const vercelCfg = servers.vercel;
    const vercelToken = readWindowsUserEnv('VERCEL_TOKEN') || extractBearerFromServerCfg(vercelCfg);
    const vercelIsLocal = isLocalVercelBridgeCfg(vercelCfg);
    if (vercelToken || vercelCfg) {
      tasks.push(
        Promise.all([
          vercelToken ? probeRestEndpoint('vercel', vercelToken) : Promise.resolve({ status: 'missing', detail: '' }),
          vercelCfg && vercelCfg.disabled !== true && vercelCfg.enabled !== false && !vercelIsLocal
            ? probeMcpInitialize(vercelCfg.url || VERCEL_MCP_URL, vercelToken)
            : Promise.resolve(null)
        ]).then(([rest, mcp]) => {
          if (vercelIsLocal) {
            const localTools = getLocalVercelTools();
            const scriptExists = fs.existsSync(VERCEL_REST_MCP_SCRIPT);
            const syntheticMcp = !scriptExists
              ? { ok: false, status: 'error', error: 'Local vercelRestMcp.cjs script missing.' }
              : rest.status === 'ok'
                ? { ok: true, status: 'connected', toolCount: localTools.length, tools: localTools }
                : rest.status === 'unauthorized' || rest.status === 'missing'
                  ? {
                      ok: false,
                      status: 'needs_auth',
                      error: rest.detail || 'VERCEL_TOKEN is missing or rejected by Vercel API.'
                    }
                  : { ok: false, status: 'error', error: rest.detail || 'Vercel REST API check failed.' };
            probeResults.vercel = { rest, mcp: syntheticMcp };
          } else {
            probeResults.vercel = { rest, mcp };
          }
        })
      );
    }
    // Supabase
    const sbCfg = servers.supabase;
    const sbToken = readWindowsUserEnv('SUPABASE_ACCESS_TOKEN') || extractBearerFromServerCfg(sbCfg);
    if (sbToken || sbCfg) {
      tasks.push(
        Promise.all([
          sbToken ? probeRestEndpoint('supabase', sbToken) : Promise.resolve({ status: 'missing', detail: '' }),
          sbCfg && sbCfg.disabled !== true && sbCfg.enabled !== false
            ? probeMcpInitialize(sbCfg.url || SUPABASE_MCP_URL, sbToken)
            : Promise.resolve(null)
        ]).then(([rest, mcp]) => {
          probeResults.supabase = { rest, mcp };
        })
      );
    }
    // Context7
    const c7Cfg = servers.context7;
    if (c7Cfg && c7Cfg.disabled !== true && c7Cfg.enabled !== false) {
      tasks.push(
        probeMcpInitialize(c7Cfg.url || CONTEXT7_MCP_URL, '').then((mcp) => {
          probeResults.context7 = { mcp };
        })
      );
    }
    // Gravity Studio Local OCR & Document Tools MCP
    const gtCfg = servers['gravity-tools'];
    if (gtCfg && gtCfg.disabled !== true && gtCfg.enabled !== false && isLocalGravityToolsBridgeCfg(gtCfg)) {
      const localTools = getLocalGravityTools();
      const scriptExists = fs.existsSync(GRAVITY_TOOLS_MCP_SCRIPT);
      probeResults['gravity-tools'] = {
        mcp: scriptExists
          ? { ok: true, status: 'connected', toolCount: localTools.length, tools: localTools }
          : { ok: false, status: 'error', error: 'Local gravityToolsMcp.cjs script missing.' }
      };
    }
    // Google Drive Local REST MCP Bridge
    const gdCfg = servers['google-drive'];
    if (gdSummary.hasTokens || gdCfg) {
      tasks.push(
        (gdSummary.hasTokens
          ? googleDriveAuth.probeDriveAbout()
          : Promise.resolve({ ok: false, status: 'missing', detail: '' })
        ).then((rest) => {
          const localTools = getLocalGoogleDriveTools();
          const scriptExists = fs.existsSync(GOOGLE_DRIVE_MCP_SCRIPT);
          const syntheticMcp = !scriptExists
            ? { ok: false, status: 'error', error: 'Local googleDriveMcp.cjs script missing.' }
            : rest.status === 'ok'
              ? { ok: true, status: 'connected', toolCount: localTools.length, tools: localTools }
              : rest.status === 'unauthorized' || rest.status === 'missing'
                ? {
                    ok: false,
                    status: 'needs_auth',
                    error: rest.detail || 'Sign in with Google or paste an access token in Accounts.'
                  }
                : { ok: false, status: 'error', error: rest.detail || 'Google Drive API check failed.' };
          probeResults['google-drive'] = { rest, mcp: syntheticMcp };
        })
      );
    }
    await Promise.all(tasks);
  }

  const buildItem = (meta, serverCfg) => {
    const mcpEnabled = Boolean(serverCfg && serverCfg.enabled !== false && serverCfg.disabled !== true);
    const liveEntry = liveMcp.map.get(meta.mcpServerName);
    const probe = probeResults[meta.id] || null;
    const vercelIsLocal = meta.id === 'vercel' && isLocalVercelBridgeCfg(serverCfg);

    let hasToken = false;
    let accountLabel = '';
    if (meta.id === 'github') {
      hasToken = Boolean(readWindowsUserEnv('GITHUB_PERSONAL_ACCESS_TOKEN'));
      accountLabel = gh.loggedIn ? `@${gh.username}` : hasToken ? 'Token saved' : '';
    } else if (meta.id === 'vercel') {
      hasToken = Boolean(readWindowsUserEnv('VERCEL_TOKEN'));
      accountLabel = hasToken ? 'Token saved' : '';
    } else if (meta.id === 'supabase') {
      hasToken = Boolean(readWindowsUserEnv('SUPABASE_ACCESS_TOKEN'));
      accountLabel = hasToken ? 'Token saved' : '';
    } else if (meta.id === 'postgres') {
      hasToken = Boolean(readWindowsUserEnv('POSTGRES_URL'));
      accountLabel = hasToken ? 'URL saved' : '';
    } else if (meta.id === 'google-drive') {
      hasToken = Boolean(gdSummary.hasTokens || gdSummary.hasClient);
      accountLabel = gdSummary.email
        ? gdSummary.email
        : gdSummary.hasTokens
          ? 'Token saved'
          : gdSummary.hasClient
            ? 'OAuth client ready'
            : '';
    } else if (meta.category === 'custom') {
      accountLabel = serverCfg?.type === 'remote' ? 'Remote MCP' : 'Local MCP';
    }

    // Determine truthful runtimeStatus
    let runtimeStatus = 'not_configured';
    let runtimeError = '';
    let tools = probe?.mcp?.tools;
    let toolCount = probe?.mcp?.toolCount;

    if (vercelIsLocal && !tools) {
      tools = getLocalVercelTools();
      toolCount = tools.length;
    }
    const gravityIsLocal = meta.id === 'gravity-tools' && isLocalGravityToolsBridgeCfg(serverCfg);
    if (gravityIsLocal && !tools) {
      tools = getLocalGravityTools();
      toolCount = tools.length;
    }
    const gdriveIsLocal = meta.id === 'google-drive' && (isLocalGoogleDriveBridgeCfg(serverCfg) || !serverCfg);
    if (gdriveIsLocal && !tools) {
      tools = getLocalGoogleDriveTools();
      toolCount = tools.length;
    }

    if (!mcpEnabled) {
      if (meta.id === 'github' && (gh.loggedIn || hasToken)) {
        runtimeStatus = 'cli_only';
      } else if (hasToken) {
        runtimeStatus = 'disabled';
      } else {
        runtimeStatus = serverCfg ? 'disabled' : 'not_configured';
      }
    } else if (liveEntry) {
      if (liveEntry.status === 'connected') {
        runtimeStatus = 'connected';
        if (vercelIsLocal && probe?.rest && probe.rest.status === 'unauthorized') {
          runtimeStatus = 'needs_auth';
          runtimeError = probe.rest.detail || 'VERCEL_TOKEN was rejected by Vercel REST API.';
        }
        if (meta.id === 'google-drive' && probe?.rest && probe.rest.status === 'unauthorized') {
          runtimeStatus = 'needs_auth';
          runtimeError = probe.rest.detail || 'Google Drive token expired or was rejected.';
        }
      } else if (liveEntry.status === 'needs_auth') {
        runtimeStatus = 'needs_auth';
        runtimeError = liveEntry.error || 'Authentication rejected by remote MCP server.';
      } else if (liveEntry.status === 'disabled') {
        runtimeStatus = 'disabled';
      } else if (liveEntry.status === 'failed' || liveEntry.status === 'error') {
        runtimeStatus = 'error';
        runtimeError = liveEntry.error || 'MCP server failed to connect.';
      } else {
        runtimeStatus = 'saved_not_loaded';
        runtimeError = liveEntry.error || '';
      }
    } else if (probe?.mcp) {
      if (probe.mcp.status === 'connected') {
        runtimeStatus = 'connected';
      } else if (probe.mcp.status === 'needs_auth') {
        runtimeStatus = 'needs_auth';
        runtimeError = probe.mcp.error || 'Authentication rejected by MCP server.';
      } else {
        runtimeStatus = 'error';
        runtimeError = probe.mcp.error || 'MCP probe failed.';
      }
    } else {
      runtimeStatus = 'saved_not_loaded';
      if (serverCfg?.type === 'local' && !vercelIsLocal) {
        runtimeError = 'Starts automatically inside Gravity Studio\'s coding engine.';
      }
    }

    // Specific helpful note only if user is still pointing at remote mcp.vercel.com
    if (meta.id === 'vercel' && !vercelIsLocal && runtimeStatus === 'needs_auth') {
      runtimeError =
        (runtimeError ? `${runtimeError} ` : '') +
        'Hosted mcp.vercel.com requires OAuth 2.1. Click Enable MCP or save VERCEL_TOKEN to switch to the local Vercel REST MCP bridge (11 real tools).';
    }

    const restApiStatus = probe?.rest?.status;
    const restApiDetail = probe?.rest?.detail || '';

    // connected is strictly TRUE only when live MCP is actually connected!
    const connected = runtimeStatus === 'connected';

    const transportLabel =
      meta.id === 'vercel'
        ? vercelIsLocal
          ? 'Local REST MCP Bridge'
          : serverCfg
            ? 'Remote MCP (OAuth required)'
            : 'Local REST MCP Bridge'
        : meta.transportLabel || (serverCfg?.type === 'remote' ? 'Remote MCP' : serverCfg?.type === 'local' ? 'Local MCP' : 'MCP');

    return {
      ...meta,
      connected,
      configured: Boolean(serverCfg),
      hasToken,
      accountLabel,
      mcpEnabled,
      runtimeStatus,
      runtimeError,
      restApiStatus,
      restApiDetail,
      toolCount,
      tools,
      transportLabel,
      checkedAt,
      ...(meta.id === 'google-drive' ? { googleDriveAuth: googleDriveAuth.getPublicDriveAuthSummary() } : {})
    };
  };

  const items = BUILTIN_PLUGINS.map((meta) => buildItem(meta, servers[meta.mcpServerName]));

  const builtinNames = new Set(BUILTIN_PLUGINS.map((b) => b.mcpServerName));
  for (const [key, srv] of Object.entries(servers)) {
    if (builtinNames.has(key)) continue;
    items.push(
      buildItem(
        {
          id: `custom:${key}`,
          name: key,
          category: 'custom',
          description:
            srv?.type === 'remote'
              ? `Remote MCP endpoint: ${srv.url}`
              : `Local MCP command: ${(srv?.command || []).join(' ')}`,
          mcpServerName: key,
          mcpUrl: srv?.type === 'remote' ? srv.url : undefined,
          transportLabel: srv?.type === 'remote' ? 'Remote MCP' : 'Local MCP',
          authType: 'mcp-only',
          domains: srv?.type === 'remote' ? [String(srv.url || '').replace(/^https?:\/\//i, '').split('/')[0]] : ['Local Process'],
          quickPrompts: [],
          skillPluginNames: []
        },
        srv
      )
    );
  }

  return {
    plugins: items,
    githubCli: gh,
    engineMcpAvailable: liveMcp.available,
    engineMcpCount: liveMcp.map.size,
    checkedAt
  };
}

async function getPluginChatContextSummary(bridge, directory) {
  try {
    const res = await listPlugins({ bridge, directory, liveProbe: false });
    const plugins = res?.plugins || [];
    const live = plugins.filter((p) => p.runtimeStatus === 'connected').map((p) => p.name);
    const inactive = plugins
      .filter((p) => ['github', 'vercel', 'supabase', 'google-drive'].includes(p.id) && p.runtimeStatus !== 'connected')
      .map((p) => `${p.name} (${p.runtimeStatus})`);
    if (live.length === 0 && inactive.length === 0) return '';
    const lines = ['[Live Connected MCP Integrations]:'];
    if (live.length > 0) {
      lines.push(`- Connected right now in chat: ${live.join(', ')}. Use these real MCP tools directly when relevant.`);
    }
    if (plugins.some((p) => p.id === 'github' && p.runtimeStatus === 'connected')) {
      lines.push(
        '- GitHub MCP (private repos ALREADY authenticated with your connected GitHub account): use the EXACT registered tool names: `github_get_file_contents` (pass `owner`, `repo`, and `path: ""` to list the root directory, or a file path to read it), `github_list_branches`, `github_list_commits`, `github_search_code`, `github_search_repositories`, `github_get_me`, `github_list_issues`, `github_list_pull_requests`. Or use authenticated `gh` CLI (`gh repo view`, `gh api`, `gh repo clone`).'
      );
      lines.push(
        '- NEVER invent `github` or `github_list_repositories` — those tool names do not exist. NEVER use unauthenticated `webfetch`/`fetch` on `github.com` or `api.github.com` (private repos return 404 without auth).'
      );
    }
    if (plugins.some((p) => p.id === 'vercel' && p.runtimeStatus === 'connected')) {
      lines.push('- Vercel MCP is connected: call registered `vercel_*` tools directly.');
    }
    if (plugins.some((p) => p.id === 'supabase' && p.runtimeStatus === 'connected')) {
      lines.push('- Supabase MCP is connected: call registered `supabase_*` tools directly.');
    }
    if (plugins.some((p) => p.id === 'google-drive' && p.runtimeStatus === 'connected')) {
      lines.push(
        '- Google Drive MCP is connected: use registered `gdrive_about`, `gdrive_list_files`, `gdrive_search_files`, `gdrive_get_file_info`, `gdrive_create_folder`, `gdrive_upload_file`, `gdrive_download_file`, `gdrive_move_file`, `gdrive_rename_file`, and `gdrive_update_file_content` tools directly.'
      );
    }
    if (inactive.length > 0) {
      lines.push(`- NOT currently connected in chat: ${inactive.join(', ')}. Do NOT claim to have called these; tell the user to connect them in Plugins.`);
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

async function buildMcpEntry(pluginId) {
  if (pluginId === 'vercel') {
    const token = readWindowsUserEnv('VERCEL_TOKEN');
    if (!token) {
      return {
        ok: false,
        error: 'Save your Vercel Access Token below first to enable the local Vercel REST MCP bridge.'
      };
    }
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['node', VERCEL_REST_MCP_SCRIPT],
        codemode: false
      }
    };
  }
  if (pluginId === 'supabase') {
    const token = readWindowsUserEnv('SUPABASE_ACCESS_TOKEN');
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    return {
      ok: true,
      entry: {
        type: 'remote',
        url: SUPABASE_MCP_URL,
        codemode: false,
        ...(headers ? { headers } : {})
      }
    };
  }
  if (pluginId === 'context7') {
    return { ok: true, entry: { type: 'remote', url: CONTEXT7_MCP_URL, codemode: false } };
  }
  if (pluginId === 'playwright') {
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['npx', '-y', '@playwright/mcp@latest', '--browser', 'chrome'],
        codemode: false
      }
    };
  }
  if (pluginId === 'filesystem') {
    const workspaceRoot = path.resolve(__dirname, '..', '..');
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['npx', '-y', '@modelcontextprotocol/server-filesystem', workspaceRoot],
        codemode: false
      }
    };
  }
  if (pluginId === 'postgres') {
    const pgUrl = readWindowsUserEnv('POSTGRES_URL') || '';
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
        command: ['npx', '-y', '@modelcontextprotocol/server-postgres', pgUrl],
        codemode: false
      }
    };
  }
  if (pluginId === 'gravity-tools') {
    const envBlock = buildGravityToolsEnv();
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['node', GRAVITY_TOOLS_MCP_SCRIPT],
        environment: envBlock,
        env: envBlock,
        codemode: false
      }
    };
  }
  if (pluginId === 'google-drive') {
    const summary = googleDriveAuth.getPublicDriveAuthSummary();
    const envTok = readWindowsUserEnv('GOOGLE_DRIVE_ACCESS_TOKEN');
    if (!summary.hasTokens && !envTok) {
      return {
        ok: false,
        error: 'Sign in with Google or paste a Google Drive access token in Accounts first.'
      };
    }
    return {
      ok: true,
      entry: {
        type: 'local',
        command: ['node', GOOGLE_DRIVE_MCP_SCRIPT],
        codemode: false
      }
    };
  }
  if (pluginId === 'github') {
    const token = readWindowsUserEnv('GITHUB_PERSONAL_ACCESS_TOKEN') || (await getGitHubCliToken());
    if (!token) {
      return {
        ok: false,
        error: 'Sign in with GitHub CLI first or save a GitHub Personal Access Token below.'
      };
    }
    return {
      ok: true,
      entry: {
        type: 'remote',
        url: GITHUB_MCP_URL,
        codemode: false,
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    };
  }
  return { ok: false, error: 'Unknown built-in plugin' };
}

async function togglePluginMcp(pluginId, enabled, options = {}) {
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
    return { ok: true, needsRestart: true, ...(await listPlugins(options)) };
  }

  if (isCustom || (cfg.mcp.servers[targetKey] && !BUILTIN_PLUGINS.some((b) => b.id === targetKey))) {
    if (!cfg.mcp.servers[targetKey]) {
      return { ok: false, error: `Custom MCP "${targetKey}" not found.`, ...(await listPlugins(options)) };
    }
    cfg.mcp.servers[targetKey] = { ...cfg.mcp.servers[targetKey], enabled: true };
    writeOpenCodeConfig(cfg);
    return { ok: true, needsRestart: true, ...(await listPlugins(options)) };
  }

  const built = await buildMcpEntry(targetKey);
  if (!built.ok) {
    return { ok: false, error: built.error, ...(await listPlugins(options)) };
  }
  cfg.mcp.servers[targetKey] = built.entry;
  writeOpenCodeConfig(cfg);
  return { ok: true, needsRestart: true, ...(await listPlugins({ ...options, liveProbe: true })) };
}

async function connectPluginToken(pluginId, token, store, options = {}) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('Token cannot be empty');

  if (pluginId === 'google-drive') {
    if (clean.startsWith('{')) {
      return saveGoogleDriveOAuthClient(clean, options);
    }
    googleDriveAuth.saveDirectAccessToken(clean);
    await store.saveWindowsEnvVar('GOOGLE_DRIVE_ACCESS_TOKEN', clean);
    process.env.GOOGLE_DRIVE_ACCESS_TOKEN = clean;
    regEnvCache.set('GOOGLE_DRIVE_ACCESS_TOKEN', clean);
    return togglePluginMcp('google-drive', true, options);
  }

  const envMap = {
    github: 'GITHUB_PERSONAL_ACCESS_TOKEN',
    vercel: 'VERCEL_TOKEN',
    supabase: 'SUPABASE_ACCESS_TOKEN',
    postgres: 'POSTGRES_URL'
  };
  const envName = envMap[pluginId];
  if (!envName) throw new Error('This integration does not use a token');

  await store.saveWindowsEnvVar(envName, clean);
  process.env[envName] = clean;
  regEnvCache.set(envName, clean);
  if (pluginId === 'github') invalidateGitHubCliStatusCache();
  return togglePluginMcp(pluginId, true, options);
}

async function addCustomMcp({ name, type, url, command }, options = {}) {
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
  return { ok: true, needsRestart: true, ...(await listPlugins(options)) };
}

async function removeCustomMcp(name, options = {}) {
  const slug = String(name || '').replace(/^custom:/, '').trim();
  const cfg = readOpenCodeConfig();
  if (cfg.mcp?.servers?.[slug]) {
    delete cfg.mcp.servers[slug];
    writeOpenCodeConfig(cfg);
  }
  return { ok: true, needsRestart: true, ...(await listPlugins(options)) };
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
            : typeof arg === 'string'
              ? sanitizeErrorText(arg)
              : arg
        );
      }
    }
  }
  return JSON.stringify(clone, null, 2);
}

async function saveGoogleDriveOAuthClient(rawJson, options = {}) {
  const summary = googleDriveAuth.saveOAuthClient(rawJson);
  return { ok: true, savedOAuthClient: true, googleDriveAuth: summary, ...(await listPlugins(options)) };
}

async function launchGoogleDriveBrowserLogin(options = {}) {
  const { openExternal, ...listOpts } = options || {};
  const res = await googleDriveAuth.launchGoogleOAuthBrowserFlow({ openExternal });
  if (!res?.ok) {
    return { ok: false, error: res?.error || 'Google Drive sign-in failed.', ...(await listPlugins(listOpts)) };
  }
  const toggled = await togglePluginMcp('google-drive', true, { ...listOpts, liveProbe: true });
  return {
    ...toggled,
    ok: true,
    email: res.email || '',
    displayName: res.displayName || '',
    googleDriveAuth: res.summary
  };
}

async function disconnectGoogleDrive(options = {}) {
  googleDriveAuth.clearDriveAuthState();
  delete process.env.GOOGLE_DRIVE_ACCESS_TOKEN;
  regEnvCache.delete('GOOGLE_DRIVE_ACCESS_TOKEN');
  return togglePluginMcp('google-drive', false, options);
}

module.exports = {
  getGitHubCliStatus,
  launchGitHubBrowserLogin,
  saveGoogleDriveOAuthClient,
  launchGoogleDriveBrowserLogin,
  disconnectGoogleDrive,
  listPlugins,
  ensurePlaywrightMcpReady,
  ensureGravityToolsMcpConfigured,
  collectAuthorizedWorkspaceRoots,
  ensureMcpDirectToolMode,
  getPluginChatContextSummary,
  togglePluginMcp,
  connectPluginToken,
  addCustomMcp,
  removeCustomMcp,
  getRedactedConfigPreview,
  tokenizeCommand,
  sanitizeErrorText,
  normalizeLiveMcpItems,
  VERCEL_REST_MCP_SCRIPT,
  GRAVITY_TOOLS_MCP_SCRIPT,
  GOOGLE_DRIVE_MCP_SCRIPT
};
