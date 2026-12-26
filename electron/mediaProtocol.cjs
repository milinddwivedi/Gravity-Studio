'use strict';

/**
 * RFC 9110 cancel-safe local media streaming helper for Electron's `gravity-media://` protocol.
 *
 * Fixes Chromium/Electron <video> seeking failures caused by:
 *   1. Artificially truncating open-ended `Range: bytes=START-` requests at 4 MB
 *   2. Using `Readable.toWeb(fs.createReadStream(...))` which mishandles mid-stream cancellation on scrub
 *   3. Sending `Cache-Control: no-store` (breaks Chromium MultiBufferDataSource range buffering)
 *   4. Missing suffix range (`bytes=-SUFFIX`) and `HEAD` support
 */

const fs = require('fs');
const path = require('path');

const STREAM_CHUNK_BYTES = 128 * 1024; // 128 KiB pull chunks
const SMALL_SLICE_LIMIT = 512 * 1024;  // Direct single-read fast path for probes / small slices

const MEDIA_MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
};

function detectMediaMime(filePath, fallbackMime = '') {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (MEDIA_MIME_BY_EXT[ext]) return MEDIA_MIME_BY_EXT[ext];
  const fb = String(fallbackMime || '').trim().toLowerCase();
  if (fb) return fb;
  return 'application/octet-stream';
}

/**
 * Parse a single RFC 9110 `bytes=...` Range header against `totalSize`.
 * Returns:
 *   - null when no Range header is present
 *   - { invalid: true } when malformed or unsatisfiable (caller returns 416)
 *   - { start, end } inclusive byte offsets when valid
 */
function parseByteRange(rangeHeader, totalSize) {
  if (!rangeHeader || typeof rangeHeader !== 'string') return null;
  const trimmed = rangeHeader.trim();
  if (!trimmed) return null;
  if (!Number.isFinite(totalSize) || totalSize <= 0) return { invalid: true };

  // Support standard single byte range (ignore multi-range lists by rejecting cleanly or taking first)
  const m = trimmed.match(/^bytes\s*=\s*(\d*)\s*-\s*(\d*)$/i);
  if (!m) return { invalid: true };

  const startStr = m[1];
  const endStr = m[2];
  if (!startStr && !endStr) return { invalid: true };

  // Suffix range: bytes=-SUFFIX (last SUFFIX bytes, used for tail moov atom probes)
  if (!startStr && endStr) {
    const suffix = parseInt(endStr, 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    const start = Math.max(0, totalSize - suffix);
    return { start, end: totalSize - 1 };
  }

  const start = parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0 || start >= totalSize) {
    return { invalid: true };
  }

  // Open-ended range: bytes=START- (do NOT artificially clamp at 4 MB!)
  if (!endStr) {
    return { start, end: totalSize - 1 };
  }

  const rawEnd = parseInt(endStr, 10);
  if (!Number.isFinite(rawEnd) || rawEnd < start) {
    return { invalid: true };
  }
  return { start, end: Math.min(rawEnd, totalSize - 1) };
}

function buildBaseHeaders(stat, mime) {
  const mtimeMs = Number.isFinite(stat?.mtimeMs) ? Math.floor(stat.mtimeMs) : Date.now();
  const mtimeDate = stat?.mtime instanceof Date ? stat.mtime : new Date(mtimeMs);
  return {
    'Content-Type': mime || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'ETag': `"${Number(stat?.size || 0)}-${mtimeMs}"`,
    'Last-Modified': mtimeDate.toUTCString(),
    'Cache-Control': 'private, no-cache'
  };
}

/**
 * Create a cancel-safe Web Fetch `Response` for a local media file.
 * Properly supports `HEAD`, `200`, `206` (bounded, open-ended, suffix), and `416`.
 */
async function createLocalMediaResponse({ request, safePath, stat, mime = '' }) {
  const method = String(request?.method || 'GET').toUpperCase();
  const total = Number(stat?.size || 0);
  const contentType = detectMediaMime(safePath, mime);
  const baseHeaders = buildBaseHeaders(stat, contentType);

  if (total === 0) {
    return new Response(method === 'HEAD' ? null : new Uint8Array(0), {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': '0'
      }
    });
  }

  const rangeHeader = request?.headers?.get ? request.headers.get('range') : null;
  const parsed = parseByteRange(rangeHeader, total);

  if (parsed && parsed.invalid) {
    return new Response(method === 'HEAD' ? null : 'Range Not Satisfiable', {
      status: 416,
      headers: {
        ...baseHeaders,
        'Content-Range': `bytes */${total}`
      }
    });
  }

  const isPartial = Boolean(parsed);
  const start = isPartial ? parsed.start : 0;
  const end = isPartial ? parsed.end : total - 1;
  const chunkSize = end - start + 1;

  const headers = {
    ...baseHeaders,
    'Content-Length': String(chunkSize),
    ...(isPartial ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {})
  };
  const status = isPartial ? 206 : 200;

  if (method === 'HEAD') {
    return new Response(null, { status, headers });
  }

  // Fast direct-read path for small bounded probes (e.g. moov atom / tail header reads)
  if (chunkSize <= SMALL_SLICE_LIMIT) {
    const fh = await fs.promises.open(safePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(chunkSize);
      let filled = 0;
      while (filled < chunkSize) {
        const { bytesRead } = await fh.read(buf, filled, chunkSize - filled, start + filled);
        if (!bytesRead || bytesRead <= 0) break;
        filled += bytesRead;
      }
      const payload = filled === chunkSize ? buf : buf.subarray(0, filled);
      return new Response(payload, { status, headers: { ...headers, 'Content-Length': String(payload.byteLength) } });
    } finally {
      await fh.close().catch(() => {});
    }
  }

  // Cancel-safe pull-based Web ReadableStream backed by FileHandle (zero mid-scrub leaks/errors)
  const fh = await fs.promises.open(safePath, 'r');
  let offset = start;
  let closed = false;
  const closeHandle = async () => {
    if (closed) return;
    closed = true;
    await fh.close().catch(() => {});
  };

  const stream = new ReadableStream({
    async pull(controller) {
      if (closed) return;
      const remaining = end - offset + 1;
      if (remaining <= 0) {
        await closeHandle();
        try { controller.close(); } catch {}
        return;
      }
      const toRead = Math.min(STREAM_CHUNK_BYTES, remaining);
      const buf = Buffer.allocUnsafe(toRead);
      try {
        const { bytesRead } = await fh.read(buf, 0, toRead, offset);
        if (closed) return;
        if (!bytesRead || bytesRead <= 0) {
          await closeHandle();
          try { controller.close(); } catch {}
          return;
        }
        offset += bytesRead;
        controller.enqueue(bytesRead === toRead ? new Uint8Array(buf.buffer, buf.byteOffset, bytesRead) : new Uint8Array(buf.subarray(0, bytesRead)));
        if (offset > end) {
          await closeHandle();
          try { controller.close(); } catch {}
        }
      } catch (err) {
        await closeHandle();
        try { controller.error(err); } catch {}
      }
    },
    async cancel() {
      await closeHandle();
    }
  });

  return new Response(stream, { status, headers });
}

module.exports = {
  STREAM_CHUNK_BYTES,
  SMALL_SLICE_LIMIT,
  detectMediaMime,
  parseByteRange,
  createLocalMediaResponse
};
