'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const docEngine = require('./docEngine.cjs');
const videoEngine = require('./videoEngine.cjs');
const { isSensitivePath } = require('./permissionPolicy.cjs');

const APP_ROOT = path.resolve(__dirname, '..');
const ATTACHMENTS_DIR = path.join(APP_ROOT, 'data', 'attachments');
const MAX_ATTACHMENTS = 20;
const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MiB (matches OpenCode server cap)
const MAX_MEDIA_FILE_BYTES = 100 * 1024 * 1024; // 100 MiB local staging cap for video/audio
const MAX_INLINE_PREVIEW_BYTES = 4 * 1024 * 1024;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.tif', '.tiff']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.ogv', '.mkv', '.avi', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.flac']);
const CODE_EXTS = new Set([
  '.js', '.jsx', '.ts', '.tsx', '.cjs', '.mjs', '.py', '.java', '.go', '.rs',
  '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php', '.sql', '.sh', '.ps1', '.bat',
  '.css', '.scss', '.sass', '.less', '.html', '.htm', '.xml', '.yaml', '.yml', '.toml', '.ini'
]);
const TEXT_EXTS = new Set(['.txt', '.md', '.mdx', '.json', '.log', '.env.example', '.cfg', '.conf', '.eml', '.rtf', '.ics']);

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xlsm': 'application/vnd.ms-excel.sheet.macroEnabled.12',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.zip': 'application/zip',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.json': 'application/json',
  '.eml': 'message/rfc822',
  '.rtf': 'application/rtf',
  '.ics': 'text/calendar',
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.ts': 'text/typescript',
  '.py': 'text/x-python',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac'
};

const QUERY_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'about',
  'have', 'has', 'had', 'will', 'would', 'should', 'could', 'what', 'when',
  'where', 'which', 'while', 'were', 'been', 'being', 'does', 'did', 'done',
  'also', 'very', 'just', 'like', 'some', 'more', 'most', 'only', 'both',
  'each', 'other', 'such', 'than', 'then', 'them', 'they', 'their', 'there',
  'here', 'these', 'those', 'make', 'made', 'give', 'tell', 'show', 'find',
  'look', 'check', 'read', 'file', 'files', 'attached', 'attachment', 'please',
  'analyze', 'analyse', 'review', 'audit', 'compare', 'cross', 'reference',
  'summary', 'summarize', 'explain', 'help', 'using', 'based', 'between', 'across',
  'every', 'report', 'document', 'sheet', 'page', 'data', 'create', 'update',
  'modify', 'edit', 'write', 'need', 'want', 'all', 'any', 'can', 'how', 'why'
]);

function sanitizeSegment(raw, fallback = 'file') {
  const clean = String(raw || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, '-')
    .replace(/_+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80);
  return clean || fallback;
}

function detectMime(name, providedMime = '') {
  const m = String(providedMime || '').trim().toLowerCase();
  if (m && m !== 'application/octet-stream') return m;
  const ext = path.extname(String(name || '')).toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

function detectKind(name, mime = '') {
  const ext = path.extname(String(name || '')).toLowerCase();
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('image/') || IMAGE_EXTS.has(ext)) return 'image';
  if (m.startsWith('video/') || VIDEO_EXTS.has(ext)) return 'video';
  if (m.startsWith('audio/') || AUDIO_EXTS.has(ext)) return 'audio';
  if (m === 'application/pdf' || ext === '.pdf') return 'pdf';
  if (ext === '.docx' || m.includes('wordprocessingml')) return 'docx';
  if (ext === '.pptx' || m.includes('presentationml')) return 'pptx';
  if (ext === '.xlsx' || ext === '.xlsm' || ext === '.xls' || m.includes('spreadsheetml') || m.includes('sheet.macroenabled')) return 'xlsx';
  if (ext === '.csv' || ext === '.tsv' || m === 'text/csv' || m === 'text/tab-separated-values') return 'csv';
  if (ext === '.zip' || m === 'application/zip' || m === 'application/x-zip-compressed') return 'zip';
  if (CODE_EXTS.has(ext)) return 'code';
  if (TEXT_EXTS.has(ext) || m.startsWith('text/') || m === 'application/json') return 'text';
  return 'binary';
}

function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function modelSupportsVision(modelKey, modelInfo = null) {
  if (modelInfo && modelInfo.vision === true) return true;
  if (modelInfo && modelInfo.vision === false) return false;
  const key = String(modelKey || '').toLowerCase();
  if (!key) return false;
  if (
    /^google\/gemini-/i.test(key) ||
    key === 'opencode/deepseek-v4.1-flash-free' ||
    key === 'opencode/mimo-v2.6-flash-free' ||
    key === 'opencode/nemotron-3.5-super-vl-free' ||
    /(?:^|[-_/])(?:vl|vision|gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|sonnet|opus|gemini)(?:$|[-_/.])/i.test(key)
  ) {
    return true;
  }
  if (
    key === 'opencode/nemotron-3.5-lightning-free' ||
    key === 'opencode/subq-savant-1.4-free' ||
    /^ollama\/qwen3-coder/i.test(key)
  ) {
    return false;
  }
  return false;
}

function modelSupportsNativePdf(modelKey, modelInfo = null) {
  if (modelInfo && modelInfo.nativePdf === true) return true;
  const key = String(modelKey || '').toLowerCase();
  return (
    /^google\/gemini-/i.test(key) ||
    key === 'opencode/deepseek-v4.1-flash-free' ||
    key === 'opencode/mimo-v2.6-flash-free' ||
    /claude-(?:3|4)|sonnet|opus/i.test(key)
  );
}

function extractQueryTerms(userPrompt = '', maxTerms = 18) {
  const raw = String(userPrompt || '');
  if (!raw.trim()) return [];
  const terms = new Set();

  // 1. Quoted phrases
  const quoteRx = /["'`]([^"'`]{2,48})["'`]/g;
  let m;
  while ((m = quoteRx.exec(raw)) !== null) {
    const t = m[1].trim().toLowerCase();
    if (t.length >= 2 && !QUERY_STOP_WORDS.has(t)) terms.add(t);
  }

  // 2. Codes / uppercase acronyms / IDs like NOVA-442, WFX, MH, CUST_01, SDD
  const codeRx = /\b(?:[A-Z]{2,}[A-Z0-9_-]{0,18}|[A-Za-z]+[-_]\d+[A-Za-z0-9_-]*)\b/g;
  while ((m = codeRx.exec(raw)) !== null) {
    const t = m[0].trim().toLowerCase();
    if (t.length >= 2 && !QUERY_STOP_WORDS.has(t)) terms.add(t);
  }

  // 3. Domain words (>3 chars)
  const words = raw.toLowerCase().split(/[^a-z0-9_-]+/).filter(Boolean);
  for (const w of words) {
    if (w.length < 4 || QUERY_STOP_WORDS.has(w) || /^\d+$/.test(w)) continue;
    terms.add(w);
    if (terms.size >= maxTerms) break;
  }

  return Array.from(terms).slice(0, maxTerms);
}

function parseCsvText(rawText, delimiter = ',') {
  let text = String(rawText || '');
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (text[i + 1] === '\n') i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  // Drop trailing completely empty rows
  while (rows.length > 0 && rows[rows.length - 1].every((c) => !String(c || '').trim())) {
    rows.pop();
  }
  return rows;
}

function summarizeDelimitedRows(rows = [], queryTerms = []) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { headers: [], totalRows: 0, dataRows: 0, columnSummaries: [], matchedRows: [] };
  }
  const headers = rows[0].map((v, i) => String(v || '').trim() || `Col${i + 1}`);
  const data = rows.slice(1);
  const colSummaries = [];
  for (let c = 0; c < Math.min(headers.length, 24); c++) {
    const counts = new Map();
    let nonEmpty = 0;
    for (const r of data) {
      const val = String(r[c] ?? '').trim();
      if (!val) continue;
      nonEmpty++;
      if (counts.size <= 25) {
        counts.set(val, (counts.get(val) || 0) + 1);
      }
    }
    if (counts.size > 0 && counts.size <= 20) {
      const top = Array.from(counts.entries())
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 8)
        .map(([val, cnt]) => `${val} (${cnt})`);
      colSummaries.push(`- **${headers[c]}** (${nonEmpty} filled, ${counts.size} distinct): ${top.join(', ')}`);
    } else {
      colSummaries.push(`- **${headers[c]}** (${nonEmpty} filled, ${counts.size >= 25 ? '25+' : counts.size} distinct)`);
    }
  }

  const matchedRows = [];
  if (Array.isArray(queryTerms) && queryTerms.length > 0) {
    for (let i = 1; i < rows.length && matchedRows.length < 30; i++) {
      const hay = rows[i].map((v) => String(v ?? '')).join(' ').toLowerCase();
      if (queryTerms.some((t) => hay.includes(t))) {
        matchedRows.push({ rowNumber: i + 1, values: rows[i] });
      }
    }
  }

  return {
    headers,
    totalRows: rows.length,
    dataRows: data.length,
    columnSummaries: colSummaries,
    matchedRows
  };
}

function parseDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;,]+)?(?:;base64)?,([\s\S]*)$/i);
  if (!m) return null;
  const mime = (m[1] || 'application/octet-stream').trim().toLowerCase();
  const isBase64 = /;base64,/i.test(String(dataUrl).slice(0, 120));
  const buf = isBase64
    ? Buffer.from(m[2], 'base64')
    : Buffer.from(decodeURIComponent(m[2]), 'utf8');
  return { mime, buffer: buf };
}

function stageAttachment({ name, path: sourcePath, dataUrl, mime = '', sessionId = 'draft' } = {}) {
  const safeSession = sanitizeSegment(sessionId || 'draft', 'draft');
  const targetDir = path.join(ATTACHMENTS_DIR, safeSession);
  fs.mkdirSync(targetDir, { recursive: true });

  let buffer = null;
  let finalName = String(name || '').trim();
  let finalMime = String(mime || '').trim();

  if (sourcePath) {
    const abs = path.resolve(String(sourcePath));
    if (isSensitivePath(abs)) {
      throw new Error(`Blocked attachment of sensitive file: ${path.basename(abs)}`);
    }
    if (!fs.existsSync(abs)) {
      throw new Error(`File not found: ${abs}`);
    }
    const stat = fs.statSync(abs);
    if (!stat.isFile()) {
      throw new Error(`Attachment must be a file: ${path.basename(abs)}`);
    }
    const estKind = detectKind(path.basename(abs), finalMime);
    const sizeCap = (estKind === 'video' || estKind === 'audio') ? MAX_MEDIA_FILE_BYTES : MAX_FILE_BYTES;
    if (stat.size > sizeCap) {
      throw new Error(`"${path.basename(abs)}" exceeds the ${Math.round(sizeCap / (1024 * 1024))} MB attachment limit (${formatBytes(stat.size)}).`);
    }
    buffer = fs.readFileSync(abs);
    if (!finalName) finalName = path.basename(abs);
  } else if (dataUrl) {
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) {
      throw new Error(`Invalid attachment data URL for "${finalName || 'file'}".`);
    }
    if (parsed.buffer.length > MAX_FILE_BYTES) {
      throw new Error(`"${finalName || 'file'}" exceeds the 20 MB attachment limit (${formatBytes(parsed.buffer.length)}).`);
    }
    buffer = parsed.buffer;
    if (!finalMime) finalMime = parsed.mime;
    if (!finalName) {
      const extFromMime = Object.entries(MIME_BY_EXT).find(([, v]) => v === finalMime)?.[0] || '.bin';
      finalName = `attachment-${Date.now()}${extFromMime}`;
    }
  } else {
    throw new Error('Attachment requires either a local file path or a data URL.');
  }

  if (isSensitivePath(finalName)) {
    throw new Error(`Blocked attachment of sensitive file: ${finalName}`);
  }

  finalMime = detectMime(finalName, finalMime);
  const kind = detectKind(finalName, finalMime);
  const id = `att-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const storedName = `${Date.now()}-${crypto.randomBytes(2).toString('hex')}-${sanitizeSegment(finalName, 'file')}`;
  const stagedPath = path.join(targetDir, storedName);
  fs.writeFileSync(stagedPath, buffer);

  const previewDataUrl =
    kind === 'image' && buffer.length <= MAX_INLINE_PREVIEW_BYTES
      ? `data:${finalMime};base64,${buffer.toString('base64')}`
      : undefined;

  return {
    id,
    name: finalName,
    kind,
    mime: finalMime,
    sizeBytes: buffer.length,
    stagedPath,
    ...(previewDataUrl ? { previewDataUrl } : {})
  };
}

function readDataUrlFromDisk(filePath, mime) {
  const buf = fs.readFileSync(filePath);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function markdownTableFromRows(rows = [], maxRows = 45, maxCols = 24) {
  if (!Array.isArray(rows) || rows.length === 0) return '(empty)';
  const safeCell = (v) =>
    String(v === null || v === undefined ? '' : v)
      .replace(/\|/g, '\\|')
      .replace(/\r?\n/g, ' ')
      .trim()
      .slice(0, 120);
  const capped = rows.slice(0, maxRows);
  const colCount = Math.min(maxCols, Math.max(1, ...capped.map((r) => (Array.isArray(r) ? r.length : 0))));
  const header = Array.from({ length: colCount }, (_, i) => safeCell(capped[0]?.[i] ?? `Col${i + 1}`));
  const sep = header.map(() => '---');
  const lines = [`| ${header.join(' | ')} |`, `| ${sep.join(' | ')} |`];
  for (let i = 1; i < capped.length; i++) {
    const r = Array.isArray(capped[i]) ? capped[i] : [];
    lines.push(`| ${Array.from({ length: colCount }, (_, c) => safeCell(r[c])).join(' | ')} |`);
  }
  if (rows.length > maxRows) {
    lines.push(`... (${rows.length - maxRows} more rows in full staged file)`);
  }
  return lines.join('\n');
}

function formatXlsxBlock(xlRes, maxBudget) {
  const sheets = Array.isArray(xlRes.sheets) ? xlRes.sheets : [];
  const totalRows = Number(xlRes.totalRows || sheets.reduce((s, sh) => s + Number(sh.rowCount || sh.rows?.length || 0), 0));
  const lines = [];

  // Always emit full workbook overview first so NO sheet is ever hidden
  lines.push(`**Workbook Overview:** ${sheets.length} sheet(s) · ${totalRows} total rows · ${xlRes.formulaCount || 0} formula cell(s)`);
  lines.push(`| Sheet | Rows | Columns | Formulas | Headers |`);
  lines.push(`| --- | --- | --- | --- | --- |`);
  for (const sh of sheets) {
    const hdrPreview = (Array.isArray(sh.headers) ? sh.headers : [])
      .slice(0, 8)
      .map((h) => String(h).replace(/\|/g, '\\|').slice(0, 32))
      .join(', ');
    const more = Array.isArray(sh.headers) && sh.headers.length > 8 ? ` (+${sh.headers.length - 8} more)` : '';
    lines.push(`| \`${sh.name}\` | ${sh.rowCount ?? sh.rows?.length ?? 0} | ${sh.colCount ?? 0} | ${sh.formulaCount ?? 0} | ${hdrPreview}${more} |`);
  }

  // Per-sheet allocation guarantees EVERY sheet gets representation
  const sheetCount = Math.max(1, sheets.length);
  const perSheetBudget = Math.max(850, Math.floor((Math.max(maxBudget, 3200) - lines.join('\n').length) / sheetCount));

  for (const sh of sheets.slice(0, 14)) {
    const sec = [`\n#### Sheet: \`${sh.name}\` (${sh.rowCount ?? sh.rows?.length ?? 0} rows × ${sh.colCount ?? 0} cols)`];
    // Concise column summaries for large sheets
    if (Array.isArray(sh.columnSummaries) && sh.columnSummaries.length > 0 && Number(sh.rowCount || 0) > 15) {
      const catNotes = sh.columnSummaries
        .filter((cs) => cs.type === 'categorical' || cs.type === 'number')
        .slice(0, 8)
        .map((cs) => {
          if (cs.type === 'number') {
            return `  - **${cs.column}** (numeric): min=${cs.min}, max=${cs.max}, sum=${cs.sum}`;
          }
          const vals = (cs.topValues || []).slice(0, 6).map((tv) => `${tv.value} (${tv.count})`).join(', ');
          return `  - **${cs.column}** (${cs.distinct} distinct): ${vals}`;
        });
      if (catNotes.length > 0) {
        sec.push(`*Full-sheet column profile (all ${sh.rowCount} rows):*\n${catNotes.join('\n')}`);
      }
    }

    // Query-matched rows (exact row numbers across ALL rows)
    if (Array.isArray(sh.matchedRows) && sh.matchedRows.length > 0) {
      const hdr = sh.headers || [];
      const mrRows = [
        ['Excel Row', ...hdr],
        ...sh.matchedRows.slice(0, 18).map((mr) => [mr.excelRow, ...(mr.values || [])])
      ];
      sec.push(`*Query-matched rows (${sh.matchedRows.length} match${sh.matchedRows.length === 1 ? '' : 'es'}):*\n${markdownTableFromRows(mrRows, 19)}`);
    }

    // Sample rows capped proportionally so small sheets show in full and large sheets stay crisp
    const rows = Array.isArray(sh.rows) ? sh.rows : [];
    const maxSampleRows = Number(sh.rowCount || rows.length) <= 45 ? rows.length : Math.max(10, Math.min(28, Math.floor(perSheetBudget / 95)));
    if (rows.length > 0) {
      sec.push(markdownTableFromRows(rows, maxSampleRows));
      if (sh.truncated && rows.length <= maxSampleRows) {
        sec.push(`... (${Number(sh.rowCount) - rows.length} additional rows exist in the full staged workbook)`);
      }
    } else {
      sec.push('(empty sheet)');
    }

    const joined = sec.join('\n');
    lines.push(joined.length > perSheetBudget + 900 ? joined.slice(0, perSheetBudget + 900) + '\n... [sheet excerpt capped]' : joined);
  }

  return lines.join('\n');
}

function safeReadUtf8Capped(filePath, maxChars) {
  const raw = fs.readFileSync(filePath, 'utf8');
  if (raw.length <= maxChars) return { text: raw, truncated: false, totalChars: raw.length };
  return { text: raw.slice(0, maxChars) + '\n... [truncated]', truncated: true, totalChars: raw.length };
}

function allocateProportionalBudgets(naturalLengths = [], totalBudget = 72000) {
  const n = naturalLengths.length;
  if (n === 0) return [];
  const totalNatural = naturalLengths.reduce((a, b) => a + b, 0);
  if (totalNatural <= totalBudget) {
    return naturalLengths.map((len) => Math.max(len, 1000));
  }
  // Give smaller files 100% of what they need, redistribute remaining budget to larger files
  const budgets = new Array(n).fill(0);
  const capped = new Set();
  let remainingBudget = totalBudget;
  for (let iter = 0; iter < n; iter++) {
    const activeIndices = [];
    for (let i = 0; i < n; i++) {
      if (!capped.has(i)) activeIndices.push(i);
    }
    if (activeIndices.length === 0) break;
    const share = Math.max(1200, Math.floor(remainingBudget / activeIndices.length));
    let anySettled = false;
    for (const idx of activeIndices) {
      if (naturalLengths[idx] <= share) {
        budgets[idx] = naturalLengths[idx];
        remainingBudget -= naturalLengths[idx];
        capped.add(idx);
        anySettled = true;
      }
    }
    if (!anySettled) {
      for (const idx of activeIndices) {
        budgets[idx] = Math.max(1200, Math.floor(remainingBudget / activeIndices.length));
      }
      break;
    }
  }
  return budgets;
}

function buildLocalDocToolsDirective(outputDir = '') {
  const pyExe = docEngine.getVenvPythonPath();
  const workerScript = path.join(__dirname, 'docWorker.py');
  const outNote = outputDir
    ? `Always save newly created or modified files inside: \`${outputDir}\``
    : `Save newly created or modified files inside the authorized workspace output folder.`;
  return [
    `<local_document_tools>`,
    `You have a real, offline Python document/OCR engine available via terminal if the user wants to CREATE, MODIFY, CONVERT, or OCR a file:`,
    `- Python: \`"${pyExe}"\``,
    `- Worker: \`"${workerScript}"\``,
    `- Subcommands (always pass JSON spec file via \`--spec <tmp.json>\` when modifying/creating):`,
    `  - \`xlsx-edit --input <src.xlsx> --output <dst.xlsx> --spec <spec.json>\` (supports \`updateCells\`, \`appendRows\`, \`addSheets\`, \`deleteSheets\`; preserves existing sheets & styles)`,
    `  - \`xlsx-create --output <dst.xlsx> --spec <spec.json>\``,
    `  - \`docx-edit --input <src.docx> --output <dst.docx> --spec <spec.json>\``,
    `  - \`docx-create --output <dst.docx> --spec <spec.json>\``,
    `  - \`pdf-create --output <dst.pdf> --spec <spec.json>\``,
    `  - \`ocr --input <file> --export-text <out.txt> --export-pdf <out.pdf>\``,
    `  - \`zip-create --output <dst.zip> --spec <spec.json>\``,
    `- ${outNote}`,
    `- **STRICT SAFETY RULE:** NEVER overwrite or modify the user's original source files outside the output folder (e.g. Downloads). Always write modified copies to the output folder and verify the saved file by reopening it with \`xlsx-read\`, \`docx-read\`, or \`pdf-extract\`.`,
    `</local_document_tools>`
  ].join('\n');
}

function buildLocalVideoToolsDirective(outputDir = '') {
  const pyExe = videoEngine.getVenvPythonPath();
  const workerScript = videoEngine.VIDEO_WORKER_SCRIPT;
  const eng = typeof videoEngine.getInstalledCreativeEngines === 'function'
    ? videoEngine.getInstalledCreativeEngines(outputDir)
    : {};
  const outNote = outputDir
    ? `Always save rendered/edited videos, contact sheets, GIFs, and SRTs inside: \`${outputDir}\``
    : `Save rendered/edited videos inside the authorized workspace output folder.`;
  const extraEngines = [
    eng.blender ? `- **Blender 3D (headless):** \`"${eng.blender}"\` (\`--background --python <script.py> -- --output <out.mp4>\`)` : '',
    eng.manim ? `- **Manim Community (vector/math animation, zero-LaTeX safe):** \`"${eng.manim}"\` (isolated venv with OpenTimelineIO: \`"${eng.manimPython}"\`)` : '',
    eng.remotionDir ? `- **Remotion + Three.js + GSAP Studio:** \`${eng.remotionDir}\` (\`remotionBin\`: \`"${eng.remotionBin}"\`, Three.js=${eng.hasThreeJs}, GSAP=${eng.hasGsap}; pass \`--gl=angle\` for WebGL/Three.js)` : '',
    eng.studioEngineScript ? `- **Unified Studio CLI & Asset Library:** \`"${pyExe}" "${eng.studioEngineScript}" <hardware|intake|analyze|project|acquire|brief|probe|scenes|auto-cut|render|polish|qa|blender|manim|remotion|render-html|tts|transcribe|mix-audio|otio-export>\` (dynamic Iconify SVGs, Wikimedia/Wikipedia real photography, 8-mood stereo music & 8-kind SFX synthesis, plus optional assets in \`${eng.studioDir}\\resources\`)` : '',
    eng.studioDir ? `- **Autonomous AI-Directed Studio (Zero Forced Defaults):** Run \`studio_engine.py intake --deep-media --verify-news\` BEFORE creative decisions, follow \`${eng.studioDir}\\AGENTS.md\` + 18 modular skills, pull real photos/icons via \`studio_engine.py acquire images|icons\`, build bespoke living animation (\`render-html\`, custom Remotion \`--entry\` with \`viralMotion.tsx\` / \`painterlyMotion.tsx\`, Blender 3D, or Manim), keep ZERO AI meta-labels (\`Scene 01\`, \`The Hook\`, \`Founder Story\`), and NEVER auto-select \`VerticalReelKinetic\`.` : ''
  ].filter(Boolean);
  return [
    `<local_video_tools>`,
    `CREATIVE DIRECTION POLICY (NO FORCED TEMPLATES, PALETTES, OR BENCHMARKS): Develop an original, topic-matched visual concept, script, duration, motion language, and audio direction from the user's intent and resolved sources. Never default to dark-navy/amber slide decks, fixed 15s runtimes, \`VerticalReelKinetic\`, or universal \`-16 LUFS\`. Prefer real acquired photography/footage, kinetic word-synced captions, dynamic animation/motion, and beat-synced SFX over static cards. Never fabricate frame-exact analysis of unaccessed/DRM videos.`,
    `You have a real, 100% local multi-engine Video Creation, Animation & Nonlinear Editing Suite:`,
    `- Python: \`"${pyExe}"\``,
    `- Fast Worker: \`"${workerScript}"\``,
    ...extraEngines,
    `- Subcommands (write a JSON spec file inside \`${outputDir || 'the output folder'}\` first, then run ONE clean command with NO shell chaining):`,
    `  - \`create --spec <spec.json> --output <out.mp4> [--contact-sheet <cs.jpg>] [--export-gif <out.gif>]\``,
    `    - Spec fields: \`style\` (\`"cinematic"\` | \`"realistic"\` | \`"cartoon"\` | \`"paper-plane"\` | \`"3d"\` | \`"2d"\`), \`resolution\` (\`"480p"\` | \`"720p"\` | \`"1080p"\`), \`aspect\` (\`"16:9"\` | \`"9:16"\` | \`"1:1"\` | \`"4:5"\`), \`fps\` (default 24), \`durationSec\`, \`accentColor\` (\`"#hex"\`), \`transition\` (\`"fade"\` | \`"wipe-left"\` | \`"slide-up"\` | \`"cut"\`), \`music\` (\`"ambient"\` | \`"cinematic"\` | \`"upbeat"\` | \`"playful"\` | \`"lofi"\`), \`musicPath\` (optional WAV/MP3), \`musicVolume\` (0.05–1.0), \`voiceoverText\` (offline Windows TTS narration!), \`ttsEngine\` (\`"offline"\` | \`"edge"\`), \`scenes\`: \`[{ style, durationSec, kicker, title, subtitle, caption, speech, narration, imagePath, shape ("cube"|"octahedron"|"3d-bars"), grade ("golden-hour"|"cinematic"|"noir"|"warm"|"cool"|"vivid"), stopMotion (bool), bgTop, bgBottom, metrics }]\``,
    `  - \`edit --spec <spec.json> --output <out.mp4> [--contact-sheet <cs.jpg>] [--export-srt <out.srt>]\``,
    `    - Operations (\`operation\`): \`"polish"\` (ONE-PASS footage upgrade: \`input, startSec, endSec, preset: "cinematic"|"clean-editorial"|"warm"|"vivid"|"noir", denoise, sharpen, normalizeAudio, fadeInSec, fadeOutSec, aspect, title, musicPath, musicVolume, encoder: "auto"|"nvenc"|"cpu"\` — ideal for 60–70 MB real videos!), \`"trim"\` (\`input, startSec, endSec\`), \`"concat"\` (\`inputs[], transition, transitionDuration, aspect, resolution\`), \`"reframe"\` (\`input, aspect, mode: "blur-bg"|"crop"|"letterbox"\`), \`"speed"\` (\`input, factor: 0.25..4.0\`), \`"overlay"\` (\`input, imagePath, position, scaleWidth, opacity\`), \`"grade"\` (\`input, preset: "cinematic"|"noir"|"warm"|"cool"|"vintage"|"vivid"|"sharpen"\`), \`"captions"\` (\`input, entries: [{start,end,text}], style: "subtitle"|"lower-third"\`), \`"audio"\` (\`input, music, voiceoverText, musicVolume\`), \`"export-gif"\` (\`input, width, fps\`).`,
    `  - \`probe --input <video.mp4> [--contact-sheet <cs.jpg>] [--frames 6]\``,
    `- ${outNote}`,
    `- **STRICT SAFETY RULE:** NEVER modify or overwrite the user's original source video files. Always write new MP4/GIF/SRT outputs into the output folder and report the verified duration, resolution, codec, and audio status returned by the tool.`,
    `</local_video_tools>`
  ].join('\n');
}

async function extractAttachmentRecord(att, index, { visionSupported, nativePdfSupported, queryTerms, nativeFiles }) {
  const name = att.name || path.basename(att.stagedPath || `attachment-${index + 1}`);
  const mime = detectMime(name, att.mime);
  const kind = att.kind || detectKind(name, mime);
  const sizeBytes = Number(att.sizeBytes || (att.stagedPath && fs.existsSync(att.stagedPath) ? fs.statSync(att.stagedPath).size : 0));
  const meta = {
    id: att.id || `att-${index + 1}`,
    name,
    kind,
    mime,
    sizeBytes,
    stagedPath: att.stagedPath,
    ...(kind === 'image' && att.previewDataUrl ? { previewDataUrl: att.previewDataUrl } : {}),
    visionSent: false
  };

  const record = {
    index,
    name,
    kind,
    mime,
    sizeBytes,
    stagedPath: att.stagedPath,
    meta,
    header: '',
    prefix: '',
    fullBody: '',
    statsLabel: formatBytes(sizeBytes),
    summaryLine: '',
    nonVisionImageHit: 0,
    xlsxRes: null
  };

  if (kind === 'image') {
    const dataUrl =
      att.previewDataUrl ||
      att.dataUrl ||
      (att.stagedPath && sizeBytes <= MAX_FILE_BYTES ? readDataUrlFromDisk(att.stagedPath, mime) : '');
    if (!meta.previewDataUrl && dataUrl && sizeBytes <= MAX_INLINE_PREVIEW_BYTES) {
      meta.previewDataUrl = dataUrl;
    }
    record.header = `### Attachment ${index + 1}: \`${name}\` (Image · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    if (visionSupported && dataUrl) {
      nativeFiles.push({ uri: dataUrl, name });
      meta.visionSent = true;
      let ocrLine = '';
      if (att.stagedPath && !mime.includes('svg')) {
        try {
          const ocrRes = await docEngine.runOcr({ inputPath: att.stagedPath, dpi: 200 });
          if (ocrRes?.ok && ocrRes.text) {
            const txt = String(ocrRes.text).replace(/^===\s*Page\s*\d+\s*===\s*/im, '').trim();
            if (txt) {
              const conf = Math.round((ocrRes.averageConfidence || 0) * 100);
              ocrLine = `\n[Companion offline OCR text (${conf}% confidence) — cross-check with the attached image directly]:\n${txt.slice(0, 4500)}`;
              meta.extractionNote = `Image sent directly + offline OCR (${conf}%)`;
              record.statsLabel = `Image · OCR ${conf}%`;
            }
          }
        } catch {}
      }
      if (!meta.extractionNote) {
        meta.extractionNote = 'Image sent directly to vision model';
        record.statsLabel = 'Image (native vision)';
      }
      record.fullBody = `Native image attached directly for visual inspection.${ocrLine}`;
    } else {
      record.nonVisionImageHit = 1;
      let ocrBody = '(No readable text extracted from this image.)';
      if (att.stagedPath && !mime.includes('svg')) {
        try {
          const ocrRes = await docEngine.runOcr({ inputPath: att.stagedPath, dpi: 200 });
          if (ocrRes?.ok && ocrRes.text) {
            const txt = String(ocrRes.text).trim();
            const conf = Math.round((ocrRes.averageConfidence || 0) * 100);
            ocrBody = `[Offline OCR extracted text (${conf}% confidence)]:\n${txt}`;
            meta.extractionNote = `Offline OCR (${conf}% confidence — text-only model)`;
            record.statsLabel = `Image · OCR ${conf}%`;
          } else if (ocrRes?.error) {
            ocrBody = `(Offline OCR could not read text: ${ocrRes.error})`;
          }
        } catch (err) {
          ocrBody = `(Offline OCR failed: ${err.message})`;
        }
      }
      record.fullBody = `*Note: Selected model is text-only; raw image bytes were withheld and replaced with offline OCR text below.*\n${ocrBody}`;
    }
    record.summaryLine = meta.extractionNote || record.statsLabel;
    return record;
  }

  if (kind === 'pdf') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (PDF · ${formatBytes(sizeBytes)})`;
    let pdfRes = null;
    if (att.stagedPath) {
      try {
        pdfRes = await docEngine.inspectPdfDeep(att.stagedPath, { maxVisualPages: 4, dpi: 150, ocrVisual: true });
      } catch {}
      if (!pdfRes?.ok) {
        try { pdfRes = await docEngine.extractPdfText(att.stagedPath); } catch {}
      }
    }
    if (pdfRes?.ok) {
      meta.pageCount = pdfRes.pageCount || 1;
      meta.embeddedImageCount = pdfRes.totalEmbeddedImages || 0;
      const pageInfo = `${meta.pageCount} page${meta.pageCount === 1 ? '' : 's'}${meta.embeddedImageCount > 0 ? `, ${meta.embeddedImageCount} embedded image${meta.embeddedImageCount === 1 ? '' : 's'}` : ''}`;
      record.statsLabel = pageInfo;
      let visualNote = '';
      if (nativePdfSupported && att.stagedPath && sizeBytes <= 10 * 1024 * 1024) {
        nativeFiles.push({ uri: readDataUrlFromDisk(att.stagedPath, 'application/pdf'), name });
        meta.visionSent = true;
        visualNote = 'Native PDF attached directly (model can inspect both selectable text and embedded images/layout).';
      } else if (visionSupported && Array.isArray(pdfRes.visualPages) && pdfRes.visualPages.length > 0) {
        for (const vp of pdfRes.visualPages.slice(0, 4)) {
          if (vp?.dataUrl) {
            nativeFiles.push({ uri: vp.dataUrl, name: `${path.parse(name).name}-page-${vp.page}.jpg` });
            meta.visionSent = true;
          }
        }
        visualNote = `Rendered ${Math.min(4, pdfRes.visualPages.length)} visual PDF page image(s) attached for visual inspection.`;
      } else if (!visionSupported) {
        record.nonVisionImageHit = meta.embeddedImageCount > 0 ? 1 : 0;
        visualNote = 'Text-only model: supplied full page-by-page text plus offline OCR of embedded images/scans.';
      }
      meta.extractionNote = `${pageInfo}${pdfRes.likelyScanned ? ' · scanned' : ''}${meta.visionSent ? ' · visual attached' : ' · text+OCR'}`;
      record.summaryLine = `${pageInfo} · ${String(pdfRes.text || '').length.toLocaleString()} chars`;
      record.prefix = `Details: ${pageInfo}${visualNote ? `\n${visualNote}` : ''}\nPath: \`${att.stagedPath || name}\``;
      record.fullBody = String(pdfRes.text || '') || '(No extractable text found in PDF.)';
    } else {
      record.prefix = `Path: \`${att.stagedPath || name}\``;
      record.fullBody = `(Could not extract PDF text: ${pdfRes?.error || 'local document runtime unavailable'}).`;
      record.summaryLine = 'PDF extraction unavailable';
    }
    return record;
  }

  if (kind === 'docx') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (Word DOCX · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    const dxRes = att.stagedPath
      ? await docEngine.readDocx(att.stagedPath, { extractImages: visionSupported, ocrImages: !visionSupported }).catch(() => null)
      : null;
    if (dxRes?.ok) {
      const parts = [];
      if (dxRes.orderedMarkdown) {
        parts.push(String(dxRes.orderedMarkdown));
      } else {
        if (dxRes.text) parts.push(String(dxRes.text));
        if (Array.isArray(dxRes.tables) && dxRes.tables.length > 0) {
          dxRes.tables.forEach((tbl, ti) => {
            parts.push(`\n**Table ${ti + 1}:**\n${markdownTableFromRows(tbl, 45)}`);
          });
        }
      }
      const imgs = Array.isArray(dxRes.embeddedImages) ? dxRes.embeddedImages : [];
      if (imgs.length > 0) {
        meta.embeddedImageCount = imgs.length;
        if (visionSupported) {
          imgs.slice(0, 3).forEach((ei) => {
            if (ei?.dataUrl) {
              nativeFiles.push({ uri: ei.dataUrl, name: `${path.parse(name).name}-${ei.name}` });
              meta.visionSent = true;
            }
          });
          parts.push(`\n[Embedded images attached directly for visual inspection: ${imgs.slice(0, 3).map((e) => e.name).join(', ')}]`);
        } else {
          record.nonVisionImageHit = 1;
          const ocrParts = imgs
            .filter((e) => e.ocrText && e.ocrText.trim())
            .map((e) => `- **${e.name}** (${Math.round((e.ocrConfidence || 0) * 100)}% OCR conf):\n  ${e.ocrText.trim().replace(/\n/g, '\n  ')}`);
          if (ocrParts.length > 0) {
            parts.push(`\n**[Offline OCR from ${ocrParts.length} embedded DOCX image(s)]:**\n${ocrParts.join('\n')}`);
          }
        }
      }
      const stats = `${dxRes.paragraphCount || 0} paragraphs${dxRes.tables?.length ? `, ${dxRes.tables.length} tables` : ''}${imgs.length ? `, ${imgs.length} images` : ''}`;
      meta.extractionNote = stats;
      record.statsLabel = stats;
      record.summaryLine = stats;
      record.fullBody = parts.join('\n\n') || '(Empty document)';
    } else {
      record.fullBody = `(Could not read DOCX: ${dxRes?.error || 'reader unavailable'})`;
      record.summaryLine = 'DOCX read failed';
    }
    return record;
  }

  if (kind === 'pptx') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (PowerPoint PPTX · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    const pptRes = att.stagedPath
      ? await docEngine.readPptx(att.stagedPath, { extractImages: visionSupported, ocrImages: !visionSupported }).catch(() => null)
      : null;
    if (pptRes?.ok) {
      const parts = [String(pptRes.text || '')];
      const imgs = Array.isArray(pptRes.embeddedImages) ? pptRes.embeddedImages : [];
      if (imgs.length > 0) {
        meta.embeddedImageCount = imgs.length;
        if (visionSupported) {
          imgs.slice(0, 3).forEach((ei) => {
            if (ei?.dataUrl) {
              nativeFiles.push({ uri: ei.dataUrl, name: `${path.parse(name).name}-${ei.name}` });
              meta.visionSent = true;
            }
          });
        } else {
          record.nonVisionImageHit = 1;
          const ocrParts = imgs
            .filter((e) => e.ocrText && e.ocrText.trim())
            .map((e) => `- **${e.name}** (${Math.round((e.ocrConfidence || 0) * 100)}% OCR conf): ${e.ocrText.trim().replace(/\n/g, ' | ')}`);
          if (ocrParts.length > 0) {
            parts.push(`\n**[Offline OCR from embedded slide image(s)]:**\n${ocrParts.join('\n')}`);
          }
        }
      }
      const stats = `${pptRes.slideCount || 0} slide${pptRes.slideCount === 1 ? '' : 's'}${imgs.length ? `, ${imgs.length} images` : ''}`;
      meta.extractionNote = stats;
      record.statsLabel = stats;
      record.summaryLine = stats;
      record.fullBody = parts.filter(Boolean).join('\n\n') || '(Empty presentation)';
    } else {
      record.fullBody = `(Could not read PPTX: ${pptRes?.error || 'reader unavailable'})`;
      record.summaryLine = 'PPTX read failed';
    }
    return record;
  }

  if (kind === 'xlsx') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (Excel XLSX · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    const xlRes = att.stagedPath
      ? await docEngine.readXlsx(att.stagedPath, { maxRows: 350, queryTerms }).catch(() => null)
      : null;
    if (xlRes?.ok && Array.isArray(xlRes.sheets)) {
      record.xlsxRes = xlRes;
      meta.sheetCount = xlRes.sheets.length;
      const totalRows = Number(xlRes.totalRows || xlRes.sheets.reduce((s, sh) => s + Number(sh.rowCount || 0), 0));
      const sheetSummary = xlRes.sheets.map((sh) => `${sh.name}: ${sh.rowCount ?? sh.rows?.length ?? 0}r`).join(', ');
      meta.extractionNote = `${xlRes.sheets.length} sheet${xlRes.sheets.length === 1 ? '' : 's'} · ${totalRows} rows`;
      record.statsLabel = `${xlRes.sheets.length} sheets · ${totalRows} rows`;
      record.summaryLine = `${xlRes.sheets.length} sheets (${sheetSummary})`;
      record.fullBody = formatXlsxBlock(xlRes, 22000);
    } else {
      record.fullBody = `(Could not read XLSX: ${xlRes?.error || 'reader unavailable'})`;
      record.summaryLine = 'XLSX read failed';
    }
    return record;
  }

  if (kind === 'csv') {
    const ext = path.extname(name).toLowerCase();
    const delim = ext === '.tsv' || mime.includes('tab-separated') ? '\t' : ',';
    record.header = `### Attachment ${index + 1}: \`${name}\` (${delim === '\t' ? 'TSV' : 'CSV'} · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    if (att.stagedPath && fs.existsSync(att.stagedPath)) {
      const raw = fs.readFileSync(att.stagedPath, 'utf8');
      const rows = parseCsvText(raw, delim);
      const summary = summarizeDelimitedRows(rows, queryTerms);
      const stats = `${summary.totalRows} rows (${summary.dataRows} data) · ${summary.headers.length} cols`;
      meta.extractionNote = stats;
      record.statsLabel = stats;
      record.summaryLine = `${stats}; headers: ${summary.headers.slice(0, 6).join(', ')}`;
      const parts = [
        `**CSV Overview:** ${stats}`,
        `**Headers:** ${summary.headers.map((h) => `\`${h}\``).join(', ')}`
      ];
      if (summary.columnSummaries.length > 0) {
        parts.push(`*Full-file column profile (all ${summary.dataRows} data rows):*\n${summary.columnSummaries.slice(0, 10).join('\n')}`);
      }
      if (summary.matchedRows.length > 0) {
        const mrTable = [
          ['CSV Row', ...summary.headers],
          ...summary.matchedRows.slice(0, 20).map((m) => [m.rowNumber, ...m.values])
        ];
        parts.push(`*Query-matched rows (${summary.matchedRows.length} match${summary.matchedRows.length === 1 ? '' : 'es'}):*\n${markdownTableFromRows(mrTable, 21)}`);
      }
      parts.push(`*Sample rows:*\n${markdownTableFromRows(rows, 35)}`);
      record.fullBody = parts.join('\n\n');
    } else if (att.contextText) {
      record.fullBody = String(att.contextText);
      record.summaryLine = `${record.fullBody.length} chars inline`;
    }
    return record;
  }

  if (kind === 'zip') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (ZIP Archive · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    const zRes = att.stagedPath ? await docEngine.inspectZip(att.stagedPath).catch(() => null) : null;
    if (zRes?.ok) {
      const stats = `${zRes.entryCount} entries · ${formatBytes(zRes.totalUncompressedBytes)} uncompressed`;
      meta.extractionNote = stats;
      record.statsLabel = stats;
      record.summaryLine = stats;
      const list = (zRes.entries || []).slice(0, 120).map((e) => `- ${e.name}${e.isDir ? '/' : ` (${formatBytes(e.size)})`}`).join('\n');
      const warn = Array.isArray(zRes.unsafeEntries) && zRes.unsafeEntries.length > 0
        ? `\n⚠️ Unsafe archive path(s) detected: ${zRes.unsafeEntries.join(', ')}`
        : '';
      record.fullBody = `${stats}${warn}\n\n${list || '(empty archive)'}`;
    } else {
      record.fullBody = `(Could not inspect ZIP: ${zRes?.error || 'reader unavailable'})`;
    }
    return record;
  }

  if (kind === 'text' || kind === 'code') {
    const label = kind === 'code' ? 'Code' : 'Text';
    record.header = `### Attachment ${index + 1}: \`${name}\` (${label} · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    if (att.stagedPath && fs.existsSync(att.stagedPath)) {
      const read = safeReadUtf8Capped(att.stagedPath, 120000);
      const stats = `${read.totalChars.toLocaleString()} chars`;
      meta.extractionNote = `${stats}${read.truncated ? ' (large)' : ''}`;
      record.statsLabel = stats;
      record.summaryLine = stats;
      record.fullBody = `\`\`\`\n${read.text}\n\`\`\``;
    } else if (att.contextText) {
      record.fullBody = String(att.contextText);
      record.summaryLine = `${record.fullBody.length} chars inline`;
    }
    return record;
  }

  if (kind === 'video') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (Video · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    const probe = att.stagedPath
      ? await videoEngine.probeVideo(att.stagedPath, { frames: 4, inlineContactSheet: true }).catch(() => null)
      : null;
    if (probe?.ok) {
      meta.durationSec = probe.durationSec;
      meta.width = probe.width;
      meta.height = probe.height;
      const stats = `${probe.width}x${probe.height} · ${probe.durationSec}s · ${probe.fps}fps · ${probe.hasAudio ? `audio:${probe.audioCodec}` : 'silent'}`;
      meta.extractionNote = stats;
      record.statsLabel = stats;
      record.summaryLine = stats;
      const sheetUrl = probe.contactSheetDataUrl;
      if (visionSupported && sheetUrl) {
        nativeFiles.push({ uri: sheetUrl, name: `${path.parse(name).name}-contact-sheet.jpg` });
        meta.visionSent = true;
        record.fullBody = `Video metadata: ${stats}\nCodecs: video=${probe.videoCodec}, audio=${probe.audioCodec || 'none'}, motionDelta=${probe.motionDelta}, blankOrFrozen=${probe.isBlankOrFrozen}\nA timestamped 2x2 contact sheet of representative frames is attached directly for visual inspection.`;
      } else {
        record.nonVisionImageHit = 1;
        let ocrText = '';
        if (sheetUrl) {
          const parsed = parseDataUrl(sheetUrl);
          if (parsed?.buffer) {
            const tmpSheet = path.join(path.dirname(att.stagedPath), `cs-${Date.now()}.jpg`);
            try {
              fs.writeFileSync(tmpSheet, parsed.buffer);
              const ocrRes = await docEngine.runOcr({ inputPath: tmpSheet, dpi: 150 }).catch(() => null);
              if (ocrRes?.ok && ocrRes.text) ocrText = `\n[Offline OCR from video contact sheet]:\n${ocrRes.text.slice(0, 2500)}`;
            } finally {
              try { fs.unlinkSync(tmpSheet); } catch {}
            }
          }
        }
        record.fullBody = `Video metadata: ${stats}\nCodecs: video=${probe.videoCodec}, audio=${probe.audioCodec || 'none'}, motionDelta=${probe.motionDelta}, blankOrFrozen=${probe.isBlankOrFrozen}\n(Text-only model: raw frames withheld; OCR below if on-screen text was detected.)${ocrText}`;
      }
    } else {
      record.fullBody = `(Could not probe video: ${probe?.error || 'video worker unavailable'})`;
      record.summaryLine = 'Video probe unavailable';
    }
    return record;
  }

  if (kind === 'audio') {
    record.header = `### Attachment ${index + 1}: \`${name}\` (Audio · ${formatBytes(sizeBytes)})`;
    record.prefix = `Path: \`${att.stagedPath || name}\``;
    record.statsLabel = `Audio · ${formatBytes(sizeBytes)}`;
    record.summaryLine = record.statsLabel;
    record.fullBody = `Audio file staged at \`${att.stagedPath || name}\` — can be used directly as \`musicPath\` or \`voiceoverPath\` in \`videoWorker.py\`.`;
    return record;
  }

  record.header = `### Attachment ${index + 1}: \`${name}\` (File · ${formatBytes(sizeBytes)})`;
  record.prefix = `Path: \`${att.stagedPath || name}\``;
  record.fullBody = '(Binary file — inspect via tools if needed.)';
  record.summaryLine = formatBytes(sizeBytes);
  return record;
}

async function prepareAttachmentsForTurn(
  rawAttachments = [],
  {
    modelKey = '',
    modelInfo = null,
    userPrompt = '',
    maxTotalContextChars = null,
    sessionId = 'chat',
    allowDeliverableTools = false,
    allowVideoTools = false,
    outputDir = ''
  } = {}
) {
  const rawList = Array.isArray(rawAttachments) ? rawAttachments : [];
  const droppedCount = Math.max(0, rawList.length - MAX_ATTACHMENTS);
  const list = rawList.slice(0, MAX_ATTACHMENTS);
  if (list.length === 0) {
    return {
      contextBlock: '',
      nativeFiles: [],
      metadataAttachments: [],
      warnings: [],
      visionSupported: modelSupportsVision(modelKey, modelInfo)
    };
  }

  const visionSupported = modelSupportsVision(modelKey, modelInfo);
  const nativePdfSupported = modelSupportsNativePdf(modelKey, modelInfo);
  const effectiveBudget = Number.isFinite(maxTotalContextChars) && maxTotalContextChars > 0
    ? maxTotalContextChars
    : /^ollama\//i.test(String(modelKey || ''))
      ? 14000
      : 72000;
  const queryTerms = extractQueryTerms(userPrompt);

  const nativeFiles = [];
  const metadataAttachments = [];
  const warnings = [];
  if (droppedCount > 0) {
    warnings.push(`Only the first ${MAX_ATTACHMENTS} attachments were processed; ${droppedCount} extra attachment(s) exceeded the per-message limit.`);
  }
  const records = [];
  let nonVisionImageCount = 0;

  // Pass 1: Stage & extract every attachment with full structure + query awareness
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw) continue;
    let att = raw;
    if (!att.stagedPath || !fs.existsSync(att.stagedPath)) {
      try {
        if (att.dataUrl || att.previewDataUrl || att.path) {
          att = {
            ...att,
            ...stageAttachment({
              name: att.name || att.label || `attachment-${i + 1}`,
              path: att.path,
              dataUrl: att.dataUrl || att.previewDataUrl,
              mime: att.mime,
              sessionId
            })
          };
        }
      } catch (err) {
        warnings.push(`Could not stage "${raw.name || 'file'}": ${err.message}`);
        continue;
      }
    }
    const rec = await extractAttachmentRecord(att, i, {
      visionSupported,
      nativePdfSupported,
      queryTerms,
      nativeFiles
    });
    if (rec.summaryLine) rec.meta.summaryLine = rec.summaryLine;
    nonVisionImageCount += rec.nonVisionImageHit;
    records.push(rec);
    metadataAttachments.push(rec.meta);
  }

  if (records.length === 0) {
    return {
      contextBlock: '',
      nativeFiles,
      metadataAttachments,
      warnings,
      visionSupported
    };
  }

  // Pass 2: Proportional budget reallocation (small files get 100%, large files share remaining space fairly)
  const manifestLines = [
    `<attachment_manifest count="${records.length}">`,
    `| # | File | Type | Stats | Staged Path |`,
    `| --- | --- | --- | --- | --- |`,
    ...records.map((r, idx) =>
      `| ${idx + 1} | \`${r.name}\` | ${r.kind.toUpperCase()} | ${r.statsLabel} | \`${r.stagedPath || r.name}\` |`
    ),
    `</attachment_manifest>`
  ];
  const overhead = manifestLines.join('\n').length + 900;
  const bodyBudgetTotal = Math.max(4000, effectiveBudget - overhead);
  const naturalLengths = records.map((r) => r.fullBody.length);
  const allocated = allocateProportionalBudgets(naturalLengths, bodyBudgetTotal);

  const blocks = records.map((r, idx) => {
    const cap = allocated[idx];
    let body = r.fullBody;
    if (r.xlsxRes && r.fullBody.length > cap) {
      body = formatXlsxBlock(r.xlsxRes, cap);
      if (body.length > cap) {
        body = body.slice(0, cap) + `\n... [excerpt capped — full workbook at \`${r.stagedPath}\`]`;
      }
    } else if (body.length > cap) {
      body = body.slice(0, cap) + `\n... [excerpt capped at ${cap.toLocaleString()} chars — full file at \`${r.stagedPath}\`]`;
    }
    return [r.header, r.prefix, '', body].filter((v) => v !== undefined).join('\n');
  });

  if (nonVisionImageCount > 0) {
    warnings.push(
      'Selected model does not support native image viewing — Gravity Studio ran local offline OCR so it can read text inside your image/PDF/DOCX/PPTX visuals. Switch to DeepSeek V4.1 Flash, MiMo V2.6 Flash, or Gemini for full visual inspection.'
    );
  }

  const directiveLines = [
    `<cross_file_analysis_directive>`,
    `- Analyze ALL ${records.length} attached file(s) together alongside the user's request.`,
    `- Connect facts, numbers, labels, IDs, rules, tables, and visual details across every attached image, PDF text layer, embedded visual/OCR text, Word document, presentation, spreadsheet, and CSV.`,
    `- Always cite the exact filename (and page, slide, sheet name, or row number when applicable) for every finding.`,
    `- If any file conflicts with another or a detail is not present in the excerpts, say so explicitly — do NOT guess or invent values.`,
    `- Full untrimmed copies of every attachment live at the staged paths listed in \`<attachment_manifest>\` if deeper programmatic inspection or conversion is needed.`,
    `</cross_file_analysis_directive>`
  ];

  const contextParts = [
    manifestLines.join('\n'),
    `<attached_files count="${records.length}">`,
    blocks.join('\n\n---\n\n'),
    `</attached_files>`,
    directiveLines.join('\n')
  ];
  if (allowDeliverableTools) {
    contextParts.push(buildLocalDocToolsDirective(outputDir));
  }
  if (allowVideoTools) {
    contextParts.push(buildLocalVideoToolsDirective(outputDir));
  }

  return {
    contextBlock: contextParts.join('\n\n'),
    nativeFiles,
    metadataAttachments,
    warnings,
    visionSupported
  };
}

function shouldRehydratePriorFiles(userPrompt = '', priorAttachments = []) {
  const prompt = String(userPrompt || '').toLowerCase();
  if (!prompt.trim() || !Array.isArray(priorAttachments) || priorAttachments.length === 0) return [];
  const matched = [];
  for (const att of priorAttachments) {
    const name = String(att?.name || '').toLowerCase();
    const stem = name ? path.parse(name).name.toLowerCase() : '';
    const tokens = stem.split(/[\s._-]+/).filter((t) => t.length >= 4 && !QUERY_STOP_WORDS.has(t));
    if ((name && prompt.includes(name)) || (stem.length >= 5 && prompt.includes(stem))) {
      matched.push(att);
    } else if (tokens.length >= 2 && tokens.filter((t) => prompt.includes(t)).length >= 2) {
      matched.push(att);
    }
  }
  if (matched.length > 0) return matched.slice(0, 3);
  const genericRefRx =
    /\b(?:that\s+file|the\s+file|those\s+files|attached\s+files?|previous(?:ly)?\s+attached|earlier\s+(?:file|doc|pdf|sheet|excel|csv|image|screenshot|video|clip|footage)|this\s+(?:video|clip|footage|recording|audio|reel|short)|the\s+(?:doc|docx|document|pdf|spreadsheet|excel|xlsx|workbook|csv|deck|pptx|presentation|image|screenshot|report|guide|sdd|mapping|video|videos|clip|clips|footage|recording|mp4|mov|webm|mkv|avi|audio|reel|short)|same\s+(?:file|workbook|document|sheet|video|clip)|other\s+sheet|update\s+it|modify\s+it|edit\s+it|polish\s+it|based\s+on\s+(?:those|that|it|them))\b/i;
  if (genericRefRx.test(prompt)) {
    return priorAttachments.slice(-3);
  }
  return [];
}

async function buildFollowUpAttachmentContext(
  priorAttachments = [],
  { userPrompt = '', modelKey = '', modelInfo = null, maxChars = 18000 } = {}
) {
  const priors = (Array.isArray(priorAttachments) ? priorAttachments : []).filter(Boolean);
  if (priors.length === 0) return { contextBlock: '', nativeFiles: [] };

  const headerLines = [
    `<previously_attached_files count="${priors.length}">`,
    ...priors.map(
      (a, i) =>
        `- ${i + 1}. \`${a.name}\` (${a.kind}${a.summaryLine || a.extractionNote ? `, ${a.summaryLine || a.extractionNote}` : ''}) — path: \`${a.stagedPath || a.name}\``
    ),
    `If the user refers to an earlier attachment, use the excerpts below or inspect the staged path directly.`,
    `</previously_attached_files>`
  ];

  const toRehydrate = shouldRehydratePriorFiles(userPrompt, priors).filter(
    (a) => a.stagedPath && fs.existsSync(a.stagedPath)
  );
  if (toRehydrate.length === 0) {
    return { contextBlock: headerLines.join('\n'), nativeFiles: [] };
  }

  const visionSupported = modelSupportsVision(modelKey, modelInfo);
  const nativePdfSupported = modelSupportsNativePdf(modelKey, modelInfo);
  const queryTerms = extractQueryTerms(userPrompt);
  const nativeFiles = [];
  const recs = [];
  for (let i = 0; i < toRehydrate.length; i++) {
    const rec = await extractAttachmentRecord(toRehydrate[i], i, {
      visionSupported,
      nativePdfSupported,
      queryTerms,
      nativeFiles: nativeFiles.length < 2 ? nativeFiles : []
    }).catch(() => null);
    if (rec) recs.push(rec);
  }
  if (recs.length === 0) {
    return { contextBlock: headerLines.join('\n'), nativeFiles };
  }

  const budgets = allocateProportionalBudgets(
    recs.map((r) => r.fullBody.length),
    Math.max(4000, maxChars - 500)
  );
  const blocks = recs.map((r, idx) => {
    const cap = budgets[idx];
    let body = r.fullBody;
    if (r.xlsxRes && r.fullBody.length > cap) {
      body = formatXlsxBlock(r.xlsxRes, cap);
    }
    if (body.length > cap) body = body.slice(0, cap) + '\n... [follow-up excerpt capped]';
    return `${r.header}\n${r.prefix}\n\n${body}`;
  });

  return {
    contextBlock: [
      headerLines.join('\n'),
      `<rehydrated_prior_attachments count="${recs.length}">`,
      blocks.join('\n\n---\n\n'),
      `</rehydrated_prior_attachments>`
    ].join('\n\n'),
    nativeFiles
  };
}

module.exports = {
  ATTACHMENTS_DIR,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  modelSupportsVision,
  modelSupportsNativePdf,
  detectMime,
  detectKind,
  formatBytes,
  extractQueryTerms,
  parseCsvText,
  summarizeDelimitedRows,
  allocateProportionalBudgets,
  stageAttachment,
  prepareAttachmentsForTurn,
  buildFollowUpAttachmentContext,
  buildLocalVideoToolsDirective
};
