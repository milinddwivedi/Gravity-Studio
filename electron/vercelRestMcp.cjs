#!/usr/bin/env node
/**
 * Zero-dependency local Vercel REST API MCP server (stdio transport).
 * Backs Gravity Studio & OpenCode chat with 11 real Vercel tools using VERCEL_TOKEN
 * from process.env or Windows HKCU\Environment (no raw secrets stored in opencode.json).
 */

const { execFileSync } = require('child_process');

const PROTOCOL_VERSION = '2025-03-26';
const VERCEL_API_BASE = 'https://api.vercel.com';

const TOOLS = [
  {
    name: 'vercel_list_projects',
    description: 'List Vercel projects accessible with the configured VERCEL_TOKEN.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Maximum number of projects to return (default 20).' },
        search: { type: 'string', description: 'Optional project name search query.' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'vercel_get_project',
    description: 'Get details for a specific Vercel project by ID or name.',
    inputSchema: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: 'Project ID or project name.' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['idOrName'],
      additionalProperties: false
    }
  },
  {
    name: 'vercel_list_deployments',
    description: 'List recent Vercel deployments, optionally filtered by project, state, or target.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Optional project ID or name to filter deployments.' },
        state: {
          type: 'string',
          description: 'Optional deployment state (BUILDING, ERROR, INITIALIZING, QUEUED, READY, CANCELED).'
        },
        target: { type: 'string', description: 'Optional target (production or preview).' },
        limit: { type: 'number', description: 'Maximum deployments to return (default 20).' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'vercel_get_deployment',
    description: 'Get full status and metadata for a Vercel deployment by ID or URL.',
    inputSchema: {
      type: 'object',
      properties: {
        idOrUrl: { type: 'string', description: 'Deployment ID (dpl_...) or deployment hostname.' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['idOrUrl'],
      additionalProperties: false
    }
  },
  {
    name: 'vercel_get_deployment_events',
    description: 'Fetch build logs and events for a Vercel deployment to investigate errors or build output.',
    inputSchema: {
      type: 'object',
      properties: {
        idOrUrl: { type: 'string', description: 'Deployment ID (dpl_...) or deployment hostname.' },
        limit: { type: 'number', description: 'Maximum log/event entries to return (default 80).' },
        builds: { type: 'number', description: 'Optional 1 to include build events (default 1).' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['idOrUrl'],
      additionalProperties: false
    }
  },
  {
    name: 'vercel_list_project_domains',
    description: 'List custom domains configured on a Vercel project.',
    inputSchema: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: 'Project ID or project name.' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['idOrName'],
      additionalProperties: false
    }
  },
  {
    name: 'vercel_list_project_envs',
    description: 'List environment variable names and targets for a Vercel project (secret values are redacted).',
    inputSchema: {
      type: 'object',
      properties: {
        idOrName: { type: 'string', description: 'Project ID or project name.' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['idOrName'],
      additionalProperties: false
    }
  },
  {
    name: 'vercel_get_user',
    description: 'Get the authenticated Vercel user profile (may return a scope note for project-scoped tokens).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'vercel_list_teams',
    description: 'List Vercel teams accessible to the token (may return a scope note for project-scoped tokens).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false
    }
  },
  {
    name: 'vercel_redeploy_deployment',
    description: 'Trigger a redeploy of an existing Vercel deployment by deployment ID and project name.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Vercel project name.' },
        deploymentId: { type: 'string', description: 'Source deployment ID to redeploy.' },
        target: { type: 'string', description: 'Optional target (production or preview).' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['name', 'deploymentId'],
      additionalProperties: false
    }
  },
  {
    name: 'vercel_cancel_deployment',
    description: 'Cancel an in-progress Vercel deployment by ID.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Deployment ID to cancel.' },
        teamId: { type: 'string', description: 'Optional Vercel team ID or slug.' }
      },
      required: ['id'],
      additionalProperties: false
    }
  }
];

function sanitizeText(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***REDACTED***')
    .replace(/vcp_[A-Za-z0-9_\-]+/gi, 'vcp_***REDACTED***')
    .replace(/(gho_|ghp_|sbp_|sk-or-|AIza)[A-Za-z0-9_\-]+/gi, '$1***REDACTED***');
}

function readVercelToken() {
  if (process.env.VERCEL_TOKEN && String(process.env.VERCEL_TOKEN).trim()) {
    return String(process.env.VERCEL_TOKEN).trim();
  }
  if (process.platform !== 'win32') return '';
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Environment', '/v', 'VERCEL_TOKEN'], {
      windowsHide: true,
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    const m = String(out || '').match(/REG_(?:SZ|EXPAND_SZ)\s+(.+)$/im);
    return m && m[1] ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function buildUrl(pathname, query = {}) {
  const url = new URL(pathname, VERCEL_API_BASE);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function vercelRequest(method, pathname, { query, body, tokenOverride } = {}) {
  const token = tokenOverride || readVercelToken();
  if (!token) {
    throw new Error('VERCEL_TOKEN is not configured. Save a Vercel Access Token in Gravity Studio → Plugins → Vercel → Accounts.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const url = buildUrl(pathname, query);
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json'
    };
    const fetchOpts = { method, headers, signal: controller.signal };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      fetchOpts.body = JSON.stringify(body);
    }
    const res = await fetch(url, fetchOpts);
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, data: json, rawText: text };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? 'Vercel API request timed out' : err?.message || 'Network error';
    throw new Error(sanitizeText(msg));
  } finally {
    clearTimeout(timer);
  }
}

function redactEnvList(payload) {
  const envs = Array.isArray(payload?.envs) ? payload.envs : Array.isArray(payload) ? payload : [];
  return envs.map((e) => ({
    id: e.id,
    key: e.key,
    type: e.type,
    target: e.target,
    gitBranch: e.gitBranch,
    value: e.type === 'plain' ? e.value : '***REDACTED***',
    updatedAt: e.updatedAt
  }));
}

function normalizeDeploymentIdOrHost(raw) {
  let clean = String(raw || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) {
    try {
      clean = new URL(clean).hostname;
    } catch {
      clean = clean.replace(/^https?:\/\//i, '').split('/')[0];
    }
  } else if (clean.includes('/')) {
    clean = clean.split('/')[0];
  }
  return clean.trim();
}

function capToolText(text, maxChars = 24000) {
  const s = String(text || '');
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars) + `\n... [output truncated at ${maxChars} characters]`;
}

function formatError(res, fallback) {
  const apiErr = res?.data?.error?.message || res?.data?.message || res?.rawText || fallback;
  return sanitizeText(`Vercel API HTTP ${res.status}: ${String(apiErr).slice(0, 400)}`);
}

async function callVercelRestTool(name, args = {}, opts = {}) {
  const tokenOverride = opts.token;
  const teamId = args?.teamId;

  switch (name) {
    case 'vercel_list_projects': {
      const limit = Number(args.limit) > 0 ? Math.min(Number(args.limit), 100) : 20;
      const res = await vercelRequest('GET', '/v9/projects', {
        query: { limit, search: args.search, teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not list projects'));
      const projects = (res.data?.projects || []).map((p) => ({
        id: p.id,
        name: p.name,
        framework: p.framework,
        nodeVersion: p.nodeVersion,
        updatedAt: p.updatedAt,
        latestDeployment: p.latestDeployments?.[0]
          ? {
              id: p.latestDeployments[0].id,
              url: p.latestDeployments[0].url,
              readyState: p.latestDeployments[0].readyState,
              target: p.latestDeployments[0].target,
              createdAt: p.latestDeployments[0].createdAt
            }
          : null,
        link: p.link ? { type: p.link.type, org: p.link.org, repo: p.link.repo } : null
      }));
      return { count: projects.length, projects };
    }

    case 'vercel_get_project': {
      const id = encodeURIComponent(String(args.idOrName || '').trim());
      if (!id) throw new Error('idOrName is required');
      const res = await vercelRequest('GET', `/v9/projects/${id}`, {
        query: { teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not get project'));
      const p = res.data || {};
      return {
        id: p.id,
        name: p.name,
        accountId: p.accountId,
        framework: p.framework,
        rootDirectory: p.rootDirectory,
        buildCommand: p.buildCommand,
        outputDirectory: p.outputDirectory,
        installCommand: p.installCommand,
        nodeVersion: p.nodeVersion,
        updatedAt: p.updatedAt,
        targets: p.targets,
        link: p.link
      };
    }

    case 'vercel_list_deployments': {
      const limit = Number(args.limit) > 0 ? Math.min(Number(args.limit), 100) : 20;
      const res = await vercelRequest('GET', '/v6/deployments', {
        query: {
          projectId: args.projectId,
          state: args.state,
          target: args.target,
          limit,
          teamId
        },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not list deployments'));
      const deployments = (res.data?.deployments || []).map((d) => ({
        uid: d.uid,
        name: d.name,
        url: d.url,
        state: d.state || d.readyState,
        target: d.target,
        createdAt: d.createdAt,
        buildingAt: d.buildingAt,
        ready: d.ready,
        inspectorUrl: d.inspectorUrl,
        source: d.source,
        commitMessage: d.meta?.githubCommitMessage || d.meta?.gitCommitMessage || undefined
      }));
      return { count: deployments.length, deployments };
    }

    case 'vercel_get_deployment': {
      const id = encodeURIComponent(normalizeDeploymentIdOrHost(args.idOrUrl));
      if (!id) throw new Error('idOrUrl is required');
      const res = await vercelRequest('GET', `/v13/deployments/${id}`, {
        query: { teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not get deployment'));
      const d = res.data || {};
      return {
        id: d.id,
        name: d.name,
        url: d.url,
        readyState: d.readyState,
        status: d.status,
        target: d.target,
        createdAt: d.createdAt,
        ready: d.ready,
        alias: d.alias,
        errorCode: d.errorCode,
        errorMessage: d.errorMessage,
        inspectorUrl: d.inspectorUrl,
        regions: d.regions,
        meta: d.meta
      };
    }

    case 'vercel_get_deployment_events': {
      const id = encodeURIComponent(normalizeDeploymentIdOrHost(args.idOrUrl));
      if (!id) throw new Error('idOrUrl is required');
      const limit = Number(args.limit) > 0 ? Math.min(Number(args.limit), 250) : 80;
      const res = await vercelRequest('GET', `/v3/deployments/${id}/events`, {
        query: { builds: args.builds ?? 1, limit, teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not fetch deployment events'));
      const events = Array.isArray(res.data) ? res.data : [];
      const lines = events.slice(-limit).map((e) => ({
        created: e.created,
        type: e.type,
        level: e.payload?.level || e.level,
        text: sanitizeText(e.payload?.text || e.text || '')
      }));
      return { count: lines.length, events: lines };
    }

    case 'vercel_list_project_domains': {
      const id = encodeURIComponent(String(args.idOrName || '').trim());
      if (!id) throw new Error('idOrName is required');
      const res = await vercelRequest('GET', `/v9/projects/${id}/domains`, {
        query: { teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not list project domains'));
      return { count: (res.data?.domains || []).length, domains: res.data?.domains || [] };
    }

    case 'vercel_list_project_envs': {
      const id = encodeURIComponent(String(args.idOrName || '').trim());
      if (!id) throw new Error('idOrName is required');
      const res = await vercelRequest('GET', `/v9/projects/${id}/env`, {
        query: { teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not list project environment variables'));
      const envs = redactEnvList(res.data);
      return {
        count: envs.length,
        note: 'Encrypted/secret environment variable values are always redacted.',
        envs
      };
    }

    case 'vercel_get_user': {
      const res = await vercelRequest('GET', '/v2/user', { tokenOverride });
      if (res.status === 403 || res.status === 404) {
        return {
          scopedToken: true,
          status: res.status,
          message:
            'Your VERCEL_TOKEN appears to be project-scoped or limited-scope, so /v2/user is not available. Project and deployment tools still work for scoped projects.'
        };
      }
      if (!res.ok) throw new Error(formatError(res, 'Could not fetch Vercel user'));
      const u = res.data?.user || res.data;
      return {
        id: u?.id,
        username: u?.username,
        email: u?.email,
        name: u?.name,
        defaultTeamId: u?.defaultTeamId,
        plan: u?.billing?.plan
      };
    }

    case 'vercel_list_teams': {
      const res = await vercelRequest('GET', '/v2/teams', { tokenOverride });
      if (res.status === 403 || res.status === 404) {
        return {
          scopedToken: true,
          status: res.status,
          message:
            'Your VERCEL_TOKEN does not have team-listing scope (/v2/teams). Project and deployment tools still work for accessible projects.'
        };
      }
      if (!res.ok) throw new Error(formatError(res, 'Could not list teams'));
      return {
        count: (res.data?.teams || []).length,
        teams: (res.data?.teams || []).map((t) => ({ id: t.id, slug: t.slug, name: t.name }))
      };
    }

    case 'vercel_redeploy_deployment': {
      const projectName = String(args.name || '').trim();
      const deploymentId = String(args.deploymentId || '').trim();
      if (!projectName || !deploymentId) {
        throw new Error('Both name and deploymentId are required.');
      }
      const body = {
        name: projectName,
        deploymentId,
        ...(args.target ? { target: args.target } : {})
      };
      const res = await vercelRequest('POST', '/v13/deployments', {
        query: { teamId },
        body,
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not redeploy deployment'));
      return {
        id: res.data?.id,
        url: res.data?.url,
        readyState: res.data?.readyState,
        target: res.data?.target,
        inspectorUrl: res.data?.inspectorUrl
      };
    }

    case 'vercel_cancel_deployment': {
      const id = encodeURIComponent(String(args.id || '').trim());
      if (!id) throw new Error('id is required');
      const res = await vercelRequest('PATCH', `/v12/deployments/${id}/cancel`, {
        query: { teamId },
        tokenOverride
      });
      if (!res.ok) throw new Error(formatError(res, 'Could not cancel deployment'));
      return {
        id: res.data?.id,
        state: res.data?.state || res.data?.readyState,
        url: res.data?.url
      };
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function getVercelRestMcpTools() {
  return TOOLS;
}

// --- Stdio JSON-RPC 2.0 MCP Server ---
function startStdioServer() {
  let buffer = Buffer.alloc(0);
  let framingMode = null; // 'content-length' | 'jsonl'

  function sendMessage(msg) {
    const json = JSON.stringify(msg);
    if (framingMode === 'content-length') {
      const byteLen = Buffer.byteLength(json, 'utf8');
      process.stdout.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    } else {
      process.stdout.write(json + '\n');
    }
  }

  async function handleRpc(req) {
    if (!req || typeof req !== 'object') return;
    const { id, method, params } = req;

    // Notifications (no id) require no response
    if (id === undefined || id === null) {
      return;
    }

    try {
      if (method === 'initialize') {
        sendMessage({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
            capabilities: {
              tools: {}
            },
            serverInfo: {
              name: 'gravity-vercel-rest-mcp',
              version: '1.0.0'
            }
          }
        });
        return;
      }

      if (method === 'ping') {
        sendMessage({ jsonrpc: '2.0', id, result: {} });
        return;
      }

      if (method === 'tools/list') {
        sendMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
        return;
      }

      if (method === 'resources/list') {
        sendMessage({ jsonrpc: '2.0', id, result: { resources: [] } });
        return;
      }

      if (method === 'prompts/list') {
        sendMessage({ jsonrpc: '2.0', id, result: { prompts: [] } });
        return;
      }

      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const result = await callVercelRestTool(toolName, toolArgs);
          sendMessage({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: capToolText(sanitizeText(JSON.stringify(result, null, 2)), 24000) }],
              isError: false
            }
          });
        } catch (toolErr) {
          sendMessage({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: capToolText(sanitizeText(toolErr?.message || String(toolErr)), 4000) }],
              isError: true
            }
          });
        }
        return;
      }

      sendMessage({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` }
      });
    } catch (err) {
      sendMessage({
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: sanitizeText(err?.message || 'Internal server error') }
      });
    }
  }

  function processBuffer() {
    while (buffer.length > 0) {
      // Detect Content-Length header framing vs newline-delimited JSON
      const preview = buffer.slice(0, Math.min(32, buffer.length)).toString('utf8');
      if (/^Content-Length:/i.test(preview)) {
        framingMode = 'content-length';
        const headerEnd = buffer.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerStr = buffer.slice(0, headerEnd).toString('utf8');
        const lenMatch = headerStr.match(/Content-Length:\s*(\d+)/i);
        if (!lenMatch) {
          buffer = buffer.slice(headerEnd + 4);
          continue;
        }
        const contentLen = parseInt(lenMatch[1], 10);
        const totalEnd = headerEnd + 4 + contentLen;
        if (buffer.length < totalEnd) return;
        const body = buffer.slice(headerEnd + 4, totalEnd).toString('utf8');
        buffer = buffer.slice(totalEnd);
        try {
          handleRpc(JSON.parse(body));
        } catch {
          // Ignore malformed JSON chunk
        }
      } else {
        const nlIdx = buffer.indexOf('\n');
        if (nlIdx === -1) return;
        const line = buffer.slice(0, nlIdx).toString('utf8').trim();
        buffer = buffer.slice(nlIdx + 1);
        if (!line) continue;
        if (!framingMode) framingMode = 'jsonl';
        try {
          handleRpc(JSON.parse(line));
        } catch {
          // Ignore malformed JSON line
        }
      }
    }
  }

  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    processBuffer();
  });

  process.stdin.resume();
}

module.exports = {
  getVercelRestMcpTools,
  callVercelRestTool,
  sanitizeText,
  redactEnvList,
  normalizeDeploymentIdOrHost
};

if (require.main === module) {
  startStdioServer();
}
