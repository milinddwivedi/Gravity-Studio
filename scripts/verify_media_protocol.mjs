'use strict';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mediaProtocol = require('../electron/mediaProtocol.cjs');

const SAMPLE_MP4 =
  process.argv[2] ||
  'M:\\VIDEO PRODUCTION STUDIO\\outputs\\20261226-mantis-shrimp-cinematic-v2\\mantis-shrimp-cinematic.mp4';

async function main() {
  assert.ok(fs.existsSync(SAMPLE_MP4), `Sample MP4 missing: ${SAMPLE_MP4}`);
  const stat = await fs.promises.stat(SAMPLE_MP4);
  const total = stat.size;
  assert.ok(total > 2_500_000, `Sample MP4 unexpectedly small: ${total}`);
  const rawFile = await fs.promises.readFile(SAMPLE_MP4);

  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    console.log(`[PASS] ${name}`);
    passed++;
  };

  await check('detectMediaMime covers video/audio containers including .ogv', () => {
    assert.equal(mediaProtocol.detectMediaMime('clip.mp4'), 'video/mp4');
    assert.equal(mediaProtocol.detectMediaMime('clip.m4v'), 'video/mp4');
    assert.equal(mediaProtocol.detectMediaMime('clip.webm'), 'video/webm');
    assert.equal(mediaProtocol.detectMediaMime('clip.ogv'), 'video/ogg');
    assert.equal(mediaProtocol.detectMediaMime('track.wav'), 'audio/wav');
  });

  await check('parseByteRange handles bounded, open-ended, suffix, and invalid ranges', () => {
    assert.equal(mediaProtocol.parseByteRange(null, 1000), null);
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=0-99', 1000), { start: 0, end: 99 });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=100-', 1000), { start: 100, end: 999 });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=-200', 1000), { start: 800, end: 999 });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=-99999', 1000), { start: 0, end: 999 });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=500-99999', 1000), { start: 500, end: 999 });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=1000-', 1000), { invalid: true });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=500-200', 1000), { invalid: true });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=-0', 1000), { invalid: true });
    assert.deepEqual(mediaProtocol.parseByteRange('bytes=-', 1000), { invalid: true });
  });

  await check('GET full returns 200 with ETag, Last-Modified, Accept-Ranges, no no-store', async () => {
    const res = await mediaProtocol.createLocalMediaResponse({
      request: new Request('gravity-media://local/?path=test.mp4', { method: 'GET' }),
      safePath: SAMPLE_MP4,
      stat
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Accept-Ranges'), 'bytes');
    assert.equal(res.headers.get('Content-Length'), String(total));
    assert.equal(res.headers.get('Content-Type'), 'video/mp4');
    assert.ok(res.headers.get('ETag'));
    assert.ok(res.headers.get('Last-Modified'));
    assert.ok(!/no-store/i.test(res.headers.get('Cache-Control') || ''), 'Must NOT send Cache-Control: no-store');
    await res.body?.cancel();
  });

  await check('HEAD returns 200 with empty body and exact Content-Length', async () => {
    const res = await mediaProtocol.createLocalMediaResponse({
      request: new Request('gravity-media://local/?path=test.mp4', { method: 'HEAD' }),
      safePath: SAMPLE_MP4,
      stat
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Length'), String(total));
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.length, 0);
  });

  await check('Open-ended Range: bytes=0- returns full 206 (NOT clamped at 4 MB) and cancels cleanly', async () => {
    const res = await mediaProtocol.createLocalMediaResponse({
      request: new Request('gravity-media://local/?path=test.mp4', {
        headers: { Range: 'bytes=0-' }
      }),
      safePath: SAMPLE_MP4,
      stat
    });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('Content-Range'), `bytes 0-${total - 1}/${total}`);
    assert.equal(res.headers.get('Content-Length'), String(total));
    const reader = res.body.getReader();
    const c1 = await reader.read();
    assert.ok(!c1.done && c1.value.byteLength > 0);
    assert.ok(Buffer.from(c1.value).equals(rawFile.subarray(0, c1.value.byteLength)));
    const c2 = await reader.read();
    assert.ok(!c2.done && c2.value.byteLength > 0);
    await reader.cancel('simulated seek scrub');
  });

  await check('Mid-file bounded seek matches exact bytes', async () => {
    const start = 2_000_000;
    const end = 2_065_535;
    const res = await mediaProtocol.createLocalMediaResponse({
      request: new Request('gravity-media://local/?path=test.mp4', {
        headers: { Range: `bytes=${start}-${end}` }
      }),
      safePath: SAMPLE_MP4,
      stat
    });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('Content-Range'), `bytes ${start}-${end}/${total}`);
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(body.length, end - start + 1);
    assert.ok(body.equals(rawFile.subarray(start, end + 1)));
  });

  await check('Suffix range bytes=-65536 returns exact tail bytes', async () => {
    const suffix = 65536;
    const res = await mediaProtocol.createLocalMediaResponse({
      request: new Request('gravity-media://local/?path=test.mp4', {
        headers: { Range: `bytes=-${suffix}` }
      }),
      safePath: SAMPLE_MP4,
      stat
    });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('Content-Range'), `bytes ${total - suffix}-${total - 1}/${total}`);
    const body = Buffer.from(await res.arrayBuffer());
    assert.ok(body.equals(rawFile.subarray(total - suffix)));
  });

  await check('Out-of-bounds range returns 416', async () => {
    const res = await mediaProtocol.createLocalMediaResponse({
      request: new Request('gravity-media://local/?path=test.mp4', {
        headers: { Range: 'bytes=999999999-' }
      }),
      safePath: SAMPLE_MP4,
      stat
    });
    assert.equal(res.status, 416);
    assert.equal(res.headers.get('Content-Range'), `bytes */${total}`);
  });

  await check('20x rapid random seek + mid-stream cancel stress test', async () => {
    for (let i = 0; i < 20; i++) {
      const start = Math.floor(((i * 997_001) % (total - 200_000)));
      const res = await mediaProtocol.createLocalMediaResponse({
        request: new Request('gravity-media://local/?path=test.mp4', {
          headers: { Range: `bytes=${start}-` }
        }),
        safePath: SAMPLE_MP4,
        stat
      });
      assert.equal(res.status, 206);
      const reader = res.body.getReader();
      const chunk = await reader.read();
      assert.ok(!chunk.done && chunk.value.byteLength > 0);
      assert.ok(Buffer.from(chunk.value).equals(rawFile.subarray(start, start + chunk.value.byteLength)));
      await reader.cancel('rapid scrub');
    }
  });

  console.log(`\nMEDIA PROTOCOL VERIFICATION: ${passed}/9 PASS`);
}

main().catch((err) => {
  console.error('FAILED:', err);
  process.exit(1);
});
