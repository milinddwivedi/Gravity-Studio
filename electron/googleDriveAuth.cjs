/**
 * Zero-dependency Google OAuth 2.0 (PKCE + loopback) & Access Token manager
 * for Gravity Studio's local Google Drive REST MCP bridge.
 *
 * All secrets are stored strictly in data/google-drive.vault.json (gitignored)
 * and never written to opencode.json or tracked files.
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const DEFAULT_VAULT_PATH = path.resolve(__dirname, '..', 'data', 'google-drive.vault.json');
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_DRIVE_ABOUT_URL =
  'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress),storageQuota(usage,limit,usageInDriveTrash)';
const GOOGLE_DRIVE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/userinfo.email'
].join(' ');

function sanitizeDriveText(raw) {
  if (!raw) return '';
  return String(raw)
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, 'Bearer ***REDACTED***')
    .replace(/ya29\.[A-Za-z0-9._\-]+/gi, 'ya29.***REDACTED***')
    .replace(/GOCSPX-[A-Za-z0-9._\-]+/gi, 'GOCSPX-***REDACTED***')
    .replace(/1\/\/[A-Za-z0-9._\-]+/gi, '1//***REDACTED***')
    .replace(/"client_secret"\s*:\s*"[^"]+"/gi, '"client_secret":"***REDACTED***"')
    .replace(/"refresh_token"\s*:\s*"[^"]+"/gi, '"refresh_token":"***REDACTED***"')
    .replace(/"access_token"\s*:\s*"[^"]+"/gi, '"access_token":"***REDACTED***"')
    .trim();
}

const envCache = new Map();

function readEnvVar(name) {
  if (process.env[name] && String(process.env[name]).trim()) {
    return String(process.env[name]).trim();
  }
  if (envCache.has(name)) return envCache.get(name);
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
    envCache.set(name, val);
    return val;
  } catch {
    envCache.set(name, '');
    return '';
  }
}

function emptyState() {
  return {
    clientId: '',
    clientSecret: '',
    accessToken: '',
    refreshToken: '',
    expiresAt: null,
    email: '',
    displayName: '',
    usageBytes: null,
    limitBytes: null,
    updatedAt: null
  };
}

function readDriveAuthState(vaultPath = DEFAULT_VAULT_PATH) {
  try {
    if (!fs.existsSync(vaultPath)) return emptyState();
    const parsed = JSON.parse(fs.readFileSync(vaultPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return emptyState();
    return { ...emptyState(), ...parsed };
  } catch {
    return emptyState();
  }
}

function saveDriveAuthState(patch, vaultPath = DEFAULT_VAULT_PATH) {
  const cur = readDriveAuthState(vaultPath);
  const next = {
    ...cur,
    ...(patch || {}),
    updatedAt: Date.now()
  };
  const dir = path.dirname(vaultPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(vaultPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

function clearDriveAuthState(vaultPath = DEFAULT_VAULT_PATH) {
  try {
    if (fs.existsSync(vaultPath)) fs.unlinkSync(vaultPath);
  } catch {
    saveDriveAuthState(emptyState(), vaultPath);
  }
  envCache.delete('GOOGLE_DRIVE_ACCESS_TOKEN');
  return getPublicDriveAuthSummary(vaultPath);
}

function parseOAuthClientJson(rawInput) {
  let obj = rawInput;
  if (typeof rawInput === 'string') {
    const clean = rawInput.trim();
    if (!clean) throw new Error('OAuth client JSON cannot be empty.');
    try {
      obj = JSON.parse(clean);
    } catch {
      throw new Error(
        'Invalid JSON format. Paste the full contents of the Google Cloud OAuth Desktop credentials.json file.'
      );
    }
  }
  if (!obj || typeof obj !== 'object') {
    throw new Error('OAuth client credentials must be a JSON object.');
  }
  const block = obj.installed || obj.web || obj;
  const clientId = String(block.client_id || block.clientId || '').trim();
  const clientSecret = String(block.client_secret || block.clientSecret || '').trim();
  if (!clientId || !clientSecret) {
    throw new Error(
      'Missing client_id or client_secret. Download a Desktop App OAuth 2.0 Client JSON from Google Cloud Console.'
    );
  }
  return { clientId, clientSecret };
}

function maskClientId(clientId) {
  const s = String(clientId || '').trim();
  if (!s) return '';
  if (s.length <= 16) return `${s.slice(0, 4)}…${s.slice(-4)}`;
  return `${s.slice(0, 10)}…${s.slice(-24)}`;
}

function saveOAuthClient(rawInput, vaultPath = DEFAULT_VAULT_PATH) {
  const { clientId, clientSecret } = parseOAuthClientJson(rawInput);
  saveDriveAuthState({ clientId, clientSecret }, vaultPath);
  return getPublicDriveAuthSummary(vaultPath);
}

function saveDirectAccessToken(token, vaultPath = DEFAULT_VAULT_PATH) {
  const clean = String(token || '').trim();
  if (!clean) throw new Error('Google Drive access token cannot be empty.');
  const expiresAt = Date.now() + 50 * 60 * 1000;
  saveDriveAuthState(
    {
      accessToken: clean,
      expiresAt
    },
    vaultPath
  );
  envCache.set('GOOGLE_DRIVE_ACCESS_TOKEN', clean);
  return getPublicDriveAuthSummary(vaultPath);
}

function base64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function buildPkceChallenge() {
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

function buildGoogleOAuthUrl({ clientId, redirectUri, state, codeChallenge }) {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', String(clientId || '').trim());
  url.searchParams.set('redirect_uri', String(redirectUri || '').trim());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_DRIVE_SCOPES);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('code_challenge', String(codeChallenge || '').trim());
  url.searchParams.set('state', String(state || '').trim());
  return url.toString();
}

function detectLocalGoogleDriveFolder() {
  const home = process.env.USERPROFILE || process.env.HOME || '';
  const candidates = [
    'G:\\My Drive',
    'H:\\My Drive',
    home ? path.join(home, 'Google Drive') : '',
    home ? path.join(home, 'My Drive') : ''
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return dir;
    } catch {}
  }
  return '';
}

function bytesToGb(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Number((n / (1024 ** 3)).toFixed(2));
}

function getPublicDriveAuthSummary(vaultPath = DEFAULT_VAULT_PATH) {
  const st = readDriveAuthState(vaultPath);
  const envClientId = readEnvVar('GOOGLE_DRIVE_CLIENT_ID');
  const envClientSecret = readEnvVar('GOOGLE_DRIVE_CLIENT_SECRET');
  const envAccessToken = readEnvVar('GOOGLE_DRIVE_ACCESS_TOKEN');

  const clientId = st.clientId || envClientId;
  const clientSecret = st.clientSecret || envClientSecret;
  const hasClient = Boolean(clientId && clientSecret);
  const hasRefreshToken = Boolean(st.refreshToken);
  const hasAccessToken = Boolean(st.accessToken || envAccessToken);
  const hasTokens = hasAccessToken || hasRefreshToken;

  const authMode = hasRefreshToken ? 'oauth' : hasAccessToken ? 'token' : 'none';

  return {
    hasClient,
    clientIdMasked: hasClient ? maskClientId(clientId) : '',
    hasTokens,
    hasRefreshToken,
    email: st.email || '',
    displayName: st.displayName || '',
    usageGb: st.usageBytes !== null && st.usageBytes !== undefined ? bytesToGb(st.usageBytes) : undefined,
    limitGb: st.limitBytes !== null && st.limitBytes !== undefined ? bytesToGb(st.limitBytes) : undefined,
    localSyncPath: detectLocalGoogleDriveFolder(),
    tokenExpiresAt: st.expiresAt || null,
    authMode
  };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function refreshAccessToken(st, vaultPath = DEFAULT_VAULT_PATH) {
  const clientId = st.clientId || readEnvVar('GOOGLE_DRIVE_CLIENT_ID');
  const clientSecret = st.clientSecret || readEnvVar('GOOGLE_DRIVE_CLIENT_SECRET');
  if (!st.refreshToken || !clientId || !clientSecret) return '';

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: st.refreshToken,
    grant_type: 'refresh_token'
  });

  const res = await fetchWithTimeout(
    GOOGLE_TOKEN_ENDPOINT,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    },
    10000
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new Error(sanitizeDriveText(json.error_description || json.error || `OAuth refresh failed (HTTP ${res.status})`));
  }
  const expiresAt = Date.now() + Number(json.expires_in || 3600) * 1000;
  saveDriveAuthState(
    {
      accessToken: json.access_token,
      expiresAt,
      ...(json.refresh_token ? { refreshToken: json.refresh_token } : {})
    },
    vaultPath
  );
  return json.access_token;
}

async function getValidAccessToken(vaultPath = DEFAULT_VAULT_PATH) {
  const st = readDriveAuthState(vaultPath);
  const now = Date.now();
  if (st.accessToken && (!st.expiresAt || st.expiresAt > now + 60_000)) {
    return st.accessToken;
  }
  if (st.refreshToken) {
    try {
      const refreshed = await refreshAccessToken(st, vaultPath);
      if (refreshed) return refreshed;
    } catch (err) {
      const envTok = readEnvVar('GOOGLE_DRIVE_ACCESS_TOKEN');
      if (envTok) return envTok;
      throw err;
    }
  }
  if (st.accessToken) return st.accessToken;
  return readEnvVar('GOOGLE_DRIVE_ACCESS_TOKEN') || '';
}

async function probeDriveAbout(tokenOverride = '', vaultPath = DEFAULT_VAULT_PATH) {
  let token = String(tokenOverride || '').trim();
  if (!token) {
    try {
      token = await getValidAccessToken(vaultPath);
    } catch (err) {
      return {
        ok: false,
        status: 'unauthorized',
        detail: sanitizeDriveText(err?.message || 'Google Drive token refresh failed.')
      };
    }
  }
  if (!token) return { ok: false, status: 'missing', detail: '' };

  try {
    const res = await fetchWithTimeout(
      GOOGLE_DRIVE_ABOUT_URL,
      { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } },
      7000
    );
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      const email = data?.user?.emailAddress || '';
      const displayName = data?.user?.displayName || '';
      const usageBytes = data?.storageQuota?.usage !== undefined ? Number(data.storageQuota.usage) : null;
      const limitBytes = data?.storageQuota?.limit !== undefined ? Number(data.storageQuota.limit) : null;
      saveDriveAuthState({ email, displayName, usageBytes, limitBytes }, vaultPath);
      const usageGb = usageBytes !== null ? bytesToGb(usageBytes) : undefined;
      const limitGb = limitBytes !== null ? bytesToGb(limitBytes) : undefined;
      const quotaText =
        usageGb !== undefined && limitGb !== undefined
          ? ` (${usageGb} GB / ${limitGb} GB)`
          : usageGb !== undefined
            ? ` (${usageGb} GB used)`
            : '';
      return {
        ok: true,
        status: 'ok',
        email,
        displayName,
        usageGb,
        limitGb,
        detail: `Connected as ${email || displayName || 'Google Account'}${quotaText}`
      };
    }
    if (res.status === 401 || res.status === 403) {
      const errBody = await res.json().catch(() => ({}));
      const msg = errBody?.error?.message || `HTTP ${res.status}`;
      if (/rate\s*limit|quota/i.test(msg)) {
        return { ok: false, status: 'error', detail: sanitizeDriveText(`Google Drive API rate limit: ${msg}`) };
      }
      return {
        ok: false,
        status: 'unauthorized',
        detail: sanitizeDriveText(`Google Drive API HTTP ${res.status}: ${msg}`)
      };
    }
    return { ok: false, status: 'error', detail: `Google Drive API HTTP ${res.status}` };
  } catch (err) {
    return {
      ok: false,
      status: 'error',
      detail: sanitizeDriveText(err?.name === 'AbortError' ? 'Google Drive check timed out' : err?.message || 'Network error')
    };
  }
}

async function exchangeAuthCode({ code, codeVerifier, clientId, clientSecret, redirectUri }) {
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: codeVerifier
  });
  const res = await fetchWithTimeout(
    GOOGLE_TOKEN_ENDPOINT,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    },
    15000
  );
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new Error(sanitizeDriveText(json.error_description || json.error || `Token exchange failed (HTTP ${res.status})`));
  }
  return json;
}

function launchGoogleOAuthBrowserFlow({ openExternal, timeoutMs = 180_000, vaultPath = DEFAULT_VAULT_PATH } = {}) {
  const st = readDriveAuthState(vaultPath);
  const clientId = st.clientId || readEnvVar('GOOGLE_DRIVE_CLIENT_ID');
  const clientSecret = st.clientSecret || readEnvVar('GOOGLE_DRIVE_CLIENT_SECRET');
  if (!clientId || !clientSecret) {
    return Promise.resolve({
      ok: false,
      error: 'Save your Google Cloud OAuth Desktop JSON first (Step 1), then click Sign in with Google.'
    });
  }
  if (typeof openExternal !== 'function') {
    return Promise.resolve({ ok: false, error: 'Browser launcher is unavailable.' });
  }

  return new Promise((resolve) => {
    const state = base64Url(crypto.randomBytes(24));
    const { codeVerifier, codeChallenge } = buildPkceChallenge();
    let settled = false;
    let timer = null;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        server.close();
      } catch {}
      resolve(payload);
    };

    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/oauth2callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const errParam = reqUrl.searchParams.get('error');
        const gotState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');

        if (errParam) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Google Drive sign-in canceled</h2><p>You can close this browser tab.</p>');
          finish({ ok: false, error: sanitizeDriveText(`Google sign-in returned error: ${errParam}`) });
          return;
        }
        if (!gotState || gotState !== state || !code) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Invalid OAuth callback state</h2><p>Please close this tab and try again from Gravity Studio.</p>');
          finish({ ok: false, error: 'OAuth state mismatch or missing authorization code.' });
          return;
        }

        const addr = server.address();
        const redirectUri = `http://127.0.0.1:${addr.port}/oauth2callback`;
        const tokens = await exchangeAuthCode({ code, codeVerifier, clientId, clientSecret, redirectUri });
        const expiresAt = Date.now() + Number(tokens.expires_in || 3600) * 1000;
        saveDriveAuthState(
          {
            clientId,
            clientSecret,
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token || st.refreshToken || '',
            expiresAt
          },
          vaultPath
        );
        const probe = await probeDriveAbout(tokens.access_token, vaultPath);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<!doctype html><html><body style="font-family:system-ui,sans-serif;padding:40px;max-width:520px;margin:auto;text-align:center;">' +
            '<h2>Google Drive Connected to Gravity Studio</h2>' +
            `<p>${probe.email ? `Signed in as <strong>${probe.email}</strong>.` : 'Authorization succeeded.'} You can close this tab and return to Gravity Studio.</p>` +
            '</body></html>'
        );
        finish({
          ok: true,
          email: probe.email || '',
          displayName: probe.displayName || '',
          summary: getPublicDriveAuthSummary(vaultPath)
        });
      } catch (err) {
        try {
          res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Google Drive sign-in failed</h2><p>Check Gravity Studio for details.</p>');
        } catch {}
        finish({ ok: false, error: sanitizeDriveText(err?.message || 'OAuth callback failed.') });
      }
    });

    server.on('error', (err) => {
      finish({ ok: false, error: sanitizeDriveText(err?.message || 'Could not start local OAuth callback listener.') });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const redirectUri = `http://127.0.0.1:${addr.port}/oauth2callback`;
      const authUrl = buildGoogleOAuthUrl({ clientId, redirectUri, state, codeChallenge });
      timer = setTimeout(() => {
        finish({ ok: false, error: 'Google sign-in timed out after 3 minutes. Click Sign in with Google to retry.' });
      }, timeoutMs);
      try {
        Promise.resolve(openExternal(authUrl)).catch((err) => {
          finish({ ok: false, error: sanitizeDriveText(err?.message || 'Failed to open browser for Google sign-in.') });
        });
      } catch (err) {
        finish({ ok: false, error: sanitizeDriveText(err?.message || 'Failed to open browser for Google sign-in.') });
      }
    });
  });
}

module.exports = {
  DEFAULT_VAULT_PATH,
  GOOGLE_DRIVE_SCOPES,
  sanitizeDriveText,
  readDriveAuthState,
  saveDriveAuthState,
  clearDriveAuthState,
  parseOAuthClientJson,
  saveOAuthClient,
  saveDirectAccessToken,
  buildPkceChallenge,
  buildGoogleOAuthUrl,
  getValidAccessToken,
  probeDriveAbout,
  detectLocalGoogleDriveFolder,
  getPublicDriveAuthSummary,
  launchGoogleOAuthBrowserFlow
};
