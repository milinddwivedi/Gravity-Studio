#!/usr/bin/env node
/**
 * Zero-dependency local Google Drive REST API v3 MCP server (stdio transport).
 * Backs Gravity Studio & OpenCode chat with 10 real Google Drive tools using
 * tokens managed by electron/googleDriveAuth.cjs (no raw secrets in opencode.json).
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const driveAuth = require('./googleDriveAuth.cjs');

const PROTOCOL_VERSION = '2025-03-26';
const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const MULTIPART_LIMIT_BYTES = 4 * 1024 * 1024;

const TOOLS = [
  {
    name: 'gdrive_about',
    description: 'Get the authenticated Google Drive account email, display name, and storage quota.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'gdrive_list_files',
    description: 'List files and folders inside a Google Drive folder (default: root / My Drive).',
    inputSchema: {
      type: 'object',
      properties: {
        folderId: { type: 'string', description: 'Folder ID or "root" (default: "root").' },
        limit: { type: 'number', description: 'Maximum items to return (default 50, max 200).' },
        includeTrashed: { type: 'boolean', description: 'Include trashed files (default false).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_search_files',
    description: 'Search Google Drive files by name substring, MIME type, parent folder ID, or full-text content.',
    inputSchema: {
      type: 'object',
      properties: {
        nameContains: { type: 'string', description: 'Substring to match in file name.' },
        mimeType: { type: 'string', description: 'Exact MIME type filter (e.g. application/vnd.google-apps.folder).' },
        parentId: { type: 'string', description: 'Restrict search to a parent folder ID.' },
        fullText: { type: 'string', description: 'Search inside file content.' },
        limit: { type: 'number', description: 'Maximum items to return (default 30, max 100).' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_get_file_info',
    description: 'Get metadata for a Google Drive file or folder by ID.',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'Google Drive file or folder ID.' }
      },
      required: ['fileId'],
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_create_folder',
    description: 'Create a new folder in Google Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Folder name.' },
        parentId: { type: 'string', description: 'Parent folder ID (default: "root").' }
      },
      required: ['name'],
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_upload_file',
    description: 'Upload a local file to Google Drive (supports large resumable uploads for videos and .ipynb Colab MIME type).',
    inputSchema: {
      type: 'object',
      properties: {
        localPath: { type: 'string', description: 'Absolute path of the local file to upload.' },
        name: { type: 'string', description: 'Optional destination filename in Drive.' },
        parentId: { type: 'string', description: 'Optional destination folder ID (default: "root").' },
        mimeType: { type: 'string', description: 'Optional MIME type override.' }
      },
      required: ['localPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_download_file',
    description: 'Download a Google Drive file (binary/raw) to a local path on disk.',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'Google Drive file ID to download.' },
        outputPath: { type: 'string', description: 'Local file path where the downloaded file will be saved.' }
      },
      required: ['fileId', 'outputPath'],
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_move_file',
    description: 'Move a Google Drive file or folder into a different parent folder (non-destructive).',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'File or folder ID to move.' },
        newParentId: { type: 'string', description: 'Destination parent folder ID.' }
      },
      required: ['fileId', 'newParentId'],
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_rename_file',
    description: 'Rename a Google Drive file or folder.',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'File or folder ID to rename.' },
        newName: { type: 'string', description: 'New file or folder name.' }
      },
      required: ['fileId', 'newName'],
      additionalProperties: false
    }
  },
  {
    name: 'gdrive_update_file_content',
    description: 'Update the content of an existing Google Drive file in-place, preserving its ID, URL, and permissions.',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string', description: 'Existing Google Drive file ID.' },
        localPath: { type: 'string', description: 'Absolute path to replacement local file.' },
        mimeType: { type: 'string', description: 'Optional MIME type override.' }
      },
      required: ['fileId', 'localPath'],
      additionalProperties: false
    }
  }
];

function inferMimeType(filePath, override) {
  if (override && String(override).trim()) return String(override).trim();
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const map = {
    '.ipynb': 'application/vnd.google.colaboratory',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.json': 'application/json',
    '.md': 'text/markdown',
    '.txt': 'text/plain',
    '.srt': 'text/plain',
    '.vtt': 'text/vtt',
    '.csv': 'text/csv',
    '.zip': 'application/zip',
    '.blend': 'application/octet-stream',
    '.glb': 'model/gltf-binary',
    '.otio': 'application/json'
  };
  return map[ext] || 'application/octet-stream';
}

function escapeDriveQueryValue(v) {
  return String(v || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function capToolText(text, maxChars = 24000) {
  const s = String(text || '');
  if (s.length <= maxChars) return s;
  return s.slice(0, maxChars) + `\n... [output truncated at ${maxChars} characters]`;
}

async function driveRequest(url, opts = {}, tokenOverride = '') {
  const token = tokenOverride || (await driveAuth.getValidAccessToken());
  if (!token) {
    throw new Error(
      'Google Drive is not connected yet. Open Gravity Studio → Plugins → Google Drive → Accounts to sign in with Google or paste an access token.'
    );
  }
  const retries = 3;
  let lastRes = null;
  let lastText = '';
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 30_000);
    try {
      const headers = {
        Authorization: `Bearer ${token}`,
        ...(opts.headers || {})
      };
      const res = await fetch(url, {
        method: opts.method || 'GET',
        headers,
        body: opts.body,
        signal: controller.signal
      });
      if (res.status === 429 || (res.status === 403 && attempt < retries)) {
        const cloneText = await res.clone().text().catch(() => '');
        if (res.status === 429 || /rate\s*limit|userRateLimitExceeded|quota/i.test(cloneText)) {
          await sleep(1500 * Math.pow(2, attempt));
          continue;
        }
      }
      lastRes = res;
      if (opts.rawResponse) return res;
      lastText = await res.text();
      let data = null;
      try {
        data = lastText ? JSON.parse(lastText) : null;
      } catch {
        data = null;
      }
      if (!res.ok) {
        const msg = data?.error?.message || lastText || `HTTP ${res.status}`;
        throw new Error(driveAuth.sanitizeDriveText(`Google Drive API HTTP ${res.status}: ${String(msg).slice(0, 400)}`));
      }
      return data;
    } catch (err) {
      if (err?.name === 'AbortError') {
        if (attempt < retries) {
          await sleep(1500);
          continue;
        }
        throw new Error('Google Drive API request timed out');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(driveAuth.sanitizeDriveText(`Google Drive API failed (${lastRes?.status || 'unknown'}): ${lastText.slice(0, 300)}`));
}

async function uploadMultipartOrResumable({ localPath, name, parentId, mimeType, fileId }, tokenOverride = '') {
  const abs = path.resolve(String(localPath || ''));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    throw new Error(`Local file not found: ${abs}`);
  }
  const stat = fs.statSync(abs);
  const resolvedMime = inferMimeType(abs, mimeType);
  const fileName = name ? String(name).trim() : path.basename(abs);
  const metadata = fileId
    ? { name: fileName }
    : {
        name: fileName,
        parents: [parentId && String(parentId).trim() ? String(parentId).trim() : 'root']
      };

  const targetUrl = fileId
    ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(fileId)}`
    : `${DRIVE_UPLOAD_BASE}/files`;
  const method = fileId ? 'PATCH' : 'POST';

  if (stat.size <= MULTIPART_LIMIT_BYTES) {
    const boundary = 'gravity_' + crypto.randomBytes(12).toString('hex');
    const fileBuf = fs.readFileSync(abs);
    const metaPart = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\nContent-Type: ${resolvedMime}\r\n\r\n`,
      'utf8'
    );
    const endPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    const body = Buffer.concat([metaPart, fileBuf, endPart]);
    return driveRequest(
      `${targetUrl}?uploadType=multipart&fields=id,name,mimeType,size,parents,webViewLink`,
      {
        method,
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
        timeoutMs: 60_000
      },
      tokenOverride
    );
  }

  // Resumable upload for large files (videos, archives)
  const initRes = await driveRequest(
    `${targetUrl}?uploadType=resumable&fields=id,name,mimeType,size,parents,webViewLink`,
    {
      method,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': resolvedMime,
        'X-Upload-Content-Length': String(stat.size)
      },
      body: JSON.stringify(metadata),
      rawResponse: true,
      timeoutMs: 30_000
    },
    tokenOverride
  );
  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(driveAuth.sanitizeDriveText(`Failed to start resumable upload (HTTP ${initRes.status}): ${errText.slice(0, 300)}`));
  }
  const uploadUrl = initRes.headers.get('location');
  if (!uploadUrl) throw new Error('Google Drive resumable upload did not return a Location header.');

  const fileBuf = fs.readFileSync(abs);
  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': resolvedMime,
      'Content-Length': String(stat.size)
    },
    body: fileBuf
  });
  const putText = await putRes.text();
  if (!putRes.ok) {
    throw new Error(driveAuth.sanitizeDriveText(`Resumable upload failed (HTTP ${putRes.status}): ${putText.slice(0, 300)}`));
  }
  return putText ? JSON.parse(putText) : { ok: true };
}

async function callGoogleDriveTool(name, args = {}, opts = {}) {
  const tokenOverride = opts.token || '';

  switch (name) {
    case 'gdrive_about': {
      const probe = await driveAuth.probeDriveAbout(tokenOverride);
      if (!probe.ok) throw new Error(probe.detail || 'Could not query Google Drive account.');
      return probe;
    }

    case 'gdrive_list_files': {
      const folderId = escapeDriveQueryValue(args.folderId || 'root');
      const limit = Number(args.limit) > 0 ? Math.min(Number(args.limit), 200) : 50;
      const parts = [`'${folderId}' in parents`];
      if (!args.includeTrashed) parts.push('trashed = false');
      const q = encodeURIComponent(parts.join(' and '));
      const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,parents,shared,webViewLink)');
      const data = await driveRequest(
        `${DRIVE_API_BASE}/files?q=${q}&pageSize=${limit}&orderBy=folder,name&fields=${fields}`,
        {},
        tokenOverride
      );
      return { folderId: args.folderId || 'root', count: (data?.files || []).length, files: data?.files || [] };
    }

    case 'gdrive_search_files': {
      const parts = ['trashed = false'];
      if (args.nameContains) parts.push(`name contains '${escapeDriveQueryValue(args.nameContains)}'`);
      if (args.mimeType) parts.push(`mimeType = '${escapeDriveQueryValue(args.mimeType)}'`);
      if (args.parentId) parts.push(`'${escapeDriveQueryValue(args.parentId)}' in parents`);
      if (args.fullText) parts.push(`fullText contains '${escapeDriveQueryValue(args.fullText)}'`);
      const limit = Number(args.limit) > 0 ? Math.min(Number(args.limit), 100) : 30;
      const q = encodeURIComponent(parts.join(' and '));
      const fields = encodeURIComponent('files(id,name,mimeType,size,modifiedTime,parents,shared,webViewLink)');
      const data = await driveRequest(
        `${DRIVE_API_BASE}/files?q=${q}&pageSize=${limit}&fields=${fields}`,
        {},
        tokenOverride
      );
      return { query: parts.join(' and '), count: (data?.files || []).length, files: data?.files || [] };
    }

    case 'gdrive_get_file_info': {
      const id = encodeURIComponent(String(args.fileId || '').trim());
      if (!id) throw new Error('fileId is required');
      const fields = encodeURIComponent('id,name,mimeType,size,parents,shared,modifiedTime,createdTime,webViewLink,owners(emailAddress,displayName)');
      return driveRequest(`${DRIVE_API_BASE}/files/${id}?fields=${fields}`, {}, tokenOverride);
    }

    case 'gdrive_create_folder': {
      const folderName = String(args.name || '').trim();
      if (!folderName) throw new Error('name is required');
      const parentId = String(args.parentId || 'root').trim();
      return driveRequest(
        `${DRIVE_API_BASE}/files?fields=id,name,mimeType,parents,webViewLink`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: folderName,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [parentId]
          })
        },
        tokenOverride
      );
    }

    case 'gdrive_upload_file':
      return uploadMultipartOrResumable(
        {
          localPath: args.localPath,
          name: args.name,
          parentId: args.parentId,
          mimeType: args.mimeType
        },
        tokenOverride
      );

    case 'gdrive_update_file_content': {
      const id = String(args.fileId || '').trim();
      if (!id) throw new Error('fileId is required');
      return uploadMultipartOrResumable(
        {
          fileId: id,
          localPath: args.localPath,
          mimeType: args.mimeType
        },
        tokenOverride
      );
    }

    case 'gdrive_download_file': {
      const id = encodeURIComponent(String(args.fileId || '').trim());
      if (!id) throw new Error('fileId is required');
      const outPath = path.resolve(String(args.outputPath || '').trim());
      if (!args.outputPath) throw new Error('outputPath is required');
      const res = await driveRequest(
        `${DRIVE_API_BASE}/files/${id}?alt=media`,
        { rawResponse: true, timeoutMs: 120_000 },
        tokenOverride
      );
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(driveAuth.sanitizeDriveText(`Download failed (HTTP ${res.status}): ${errText.slice(0, 300)}`));
      }
      const dir = path.dirname(outPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(outPath, buf);
      return { ok: true, fileId: args.fileId, outputPath: outPath, sizeBytes: buf.length };
    }

    case 'gdrive_move_file': {
      const id = encodeURIComponent(String(args.fileId || '').trim());
      const newParentId = String(args.newParentId || '').trim();
      if (!id || !newParentId) throw new Error('fileId and newParentId are required');
      const info = await driveRequest(
        `${DRIVE_API_BASE}/files/${id}?fields=id,name,parents,shared`,
        {},
        tokenOverride
      );
      const prevParents = Array.isArray(info?.parents) ? info.parents.filter((p) => p !== newParentId).join(',') : '';
      const qp = new URLSearchParams({ addParents: newParentId, fields: 'id,name,parents,shared,webViewLink' });
      if (prevParents) qp.set('removeParents', prevParents);
      const moved = await driveRequest(
        `${DRIVE_API_BASE}/files/${id}?${qp.toString()}`,
        { method: 'PATCH' },
        tokenOverride
      );
      return {
        ...moved,
        ...(info?.shared
          ? { warning: 'Item is shared; verify collaborator access after moving out of its previous folder.' }
          : {})
      };
    }

    case 'gdrive_rename_file': {
      const id = encodeURIComponent(String(args.fileId || '').trim());
      const newName = String(args.newName || '').trim();
      if (!id || !newName) throw new Error('fileId and newName are required');
      return driveRequest(
        `${DRIVE_API_BASE}/files/${id}?fields=id,name,mimeType,parents,webViewLink`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newName })
        },
        tokenOverride
      );
    }

    default:
      throw new Error(`Unknown Google Drive tool: ${name}`);
  }
}

function getGoogleDriveMcpTools() {
  return TOOLS.slice();
}

function writeMessage(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  if (method === 'initialize') {
    writeMessage({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'gravity-google-drive-mcp', version: '1.0.0' }
      }
    });
    return;
  }

  if (method === 'notifications/initialized' || method === 'initialized') {
    return;
  }

  if (method === 'ping') {
    writeMessage({ jsonrpc: '2.0', id, result: {} });
    return;
  }

  if (method === 'tools/list') {
    writeMessage({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    return;
  }

  if (method === 'tools/call') {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const data = await callGoogleDriveTool(toolName, toolArgs);
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: capToolText(JSON.stringify(data, null, 2)) }],
          isError: false
        }
      });
    } catch (err) {
      writeMessage({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: driveAuth.sanitizeDriveText(err?.message || 'Google Drive tool error') }],
          isError: true
        }
      });
    }
    return;
  }

  if (id !== undefined && id !== null) {
    writeMessage({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    });
  }
}

function startStdioServer() {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let newlineIdx;
    while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (!line) continue;
      try {
        const parsed = JSON.parse(line);
        Promise.resolve(handleJsonRpcMessage(parsed)).catch(() => {});
      } catch {}
    }
  });
  process.stdin.on('end', () => process.exit(0));
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  TOOLS,
  getGoogleDriveMcpTools,
  callGoogleDriveTool,
  sanitizeDriveText: driveAuth.sanitizeDriveText,
  inferMimeType
};
