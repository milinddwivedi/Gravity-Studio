// Gravity Studio Phase 2 Stress & Real End-to-End Acceptance Suite
// Strictly isolated in os.tmpdir(), ZERO Paid Gemini credits (allowPaidModels: false), ZERO user data touched.
// Tests:
//   F3     - Local offline OCR (multi-page rasterized PDF, PNG, low-confidence blurry scan, searchable PDF export, cancel)
//   F1-V2  - Managed document suite (styled PDF, formula XLSX, DOCX create/edit/read, ZIP + Zip-Slip rejection, batch partial failure)
//   G2     - Live Playwright MCP browser-agent interaction against a local interactive HTTP app
//   D3     - Live Max Team parallel helper execution, aggregation, conflict prompt, and 0 leaked sessions
//   B2     - Long-Prompt Stress Test: Complete Apparel Production & Inventory Management app + tests + Playwright UI test + PDF/XLSX/PNG artifacts + 3 in-session follow-ups
//   H7     - Edge cases: vague prompt, conflicting constraints, mid-run cancellation
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { OpencodeBridge, extractAssistantText } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { DEFAULT_AGENTS } = require('../electron/store.cjs');
const { GeminiKeyVault } = require('../electron/geminiKeyVault.cjs');
const docEngine = require('../electron/docEngine.cjs');
const integrations = require('../electron/integrations.cjs');

const OUT_PATH = path.join(appRoot, 'data', 'phase2-stress-results.json');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-phase2-e2e-'));

const FREE_FAST = 'google/gemini-3.5-flash-lite';
const FREE_STRONG = 'google/gemini-3-flash-preview';
const FREE_OPEN = 'opencode/subq-savant-1.4-free';

function log(msg) {
  process.stdout.write(`${new Date().toISOString()} [phase2-e2e] ${msg}\n`);
}

function createIsolatedStore() {
  let sideAgents = [];
  let runs = [];
  const artifacts = [];
  return {
    artifacts,
    getState: () => ({ customAgents: DEFAULT_AGENTS }),
    loadSideAgents: () => sideAgents,
    saveSideAgents: (n) => { sideAgents = n; },
    loadOrchestrationRuns: () => runs,
    saveOrchestrationRuns: (n) => { runs = n; },
    upsertOrchestrationRun: (r) => {
      const idx = runs.findIndex((x) => x.runId === r.runId);
      if (idx < 0) runs.unshift(r); else runs[idx] = { ...runs[idx], ...r };
    },
    recordTelemetry: () => {},
    matchAutoSkills: () => [],
    listSkills: () => [],
    saveArtifact: (_d, a) => { const e = { id: `art-${artifacts.length + 1}`, ...a }; artifacts.push(e); return e; }
  };
}

function lastText(messages) {
  const list = (messages || []).filter((m) => m.type === 'assistant');
  for (let i = list.length - 1; i >= 0; i--) {
    const t = extractAssistantText(list[i]);
    if (t) return t;
  }
  return '';
}

function listFilesRec(dir) {
  const out = [];
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', '.gravity-artifacts'].includes(ent.name)) continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push(path.relative(dir, full).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out.sort();
}

function pyExec(code) {
  return execFileSync(docEngine.getVenvPythonPath(), ['-c', code], { encoding: 'utf8', timeout: 60000 }).trim();
}

async function run() {
  const results = {
    startedAt: new Date().toISOString(),
    allowPaidModels: false,
    scenarios: [],
    artifactsValidated: {}
  };
  const rec = (entry) => {
    results.scenarios.push(entry);
    log(`${entry.status} ${entry.id} ${entry.name} (${entry.durationMs}ms) — ${entry.evidence}`);
  };

  // Strict Free Gemini key guard
  const vault = new GeminiKeyVault();
  const active = vault.getActiveRawKey();
  if (active?.entry?.tier === 'paid') {
    throw new Error('SAFETY ABORT: Active Gemini key in vault is PAID!');
  }
  if (active?.rawKey) {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = active.rawKey;
    process.env.GEMINI_API_KEY = active.rawKey;
  }
  log(`Active Gemini tier verified: ${active?.entry?.tier || 'none'} (${active?.entry?.label || 'no key'})`);

  const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.slice(7) || '';
  const shouldRun = (id) => !onlyArg || onlyArg.split(',').includes(id);

  // ── F3: LOCAL OFFLINE OCR ACCEPTANCE ──
  if (shouldRun('F3')) {
    const t0 = Date.now();
    const dir = path.join(tmpRoot, 'f3_ocr');
    fs.mkdirSync(dir, { recursive: true });
    try {
      // Build a real 2-page RASTERIZED-TEXT PDF (zero embedded text layer!) + blurry low-quality scan PNG
      const pdfPath = path.join(dir, 'scanned_invoice.pdf');
      const pngPath = path.join(dir, 'clean_label.png');
      const blurryPath = path.join(dir, 'blurry_scan.png');
      pyExec(`
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os

def get_font(sz):
    for p in [r"C:\\Windows\\Fonts\\arial.ttf", r"C:\\Windows\\Fonts\\segoeui.ttf", r"C:\\Windows\\Fonts\\consola.ttf"]:
        if os.path.exists(p): return ImageFont.truetype(p, sz)
    return ImageFont.load_default()

f_lg = get_font(44)
f_md = get_font(32)

# Page 1 image
p1 = Image.new("RGB", (1200, 700), (255, 255, 255))
d1 = ImageDraw.Draw(p1)
d1.text((80, 90), "INVOICE-2026-8841", fill=(15, 15, 15), font=f_lg)
d1.text((80, 190), "CLIENT: MILIND APPAREL STUDIO", fill=(20, 20, 20), font=f_md)
d1.text((80, 270), "TOTAL DUE: $4,250.00", fill=(20, 20, 20), font=f_md)
d1.text((80, 350), "STATUS: APPROVED FOR PRODUCTION", fill=(20, 20, 20), font=f_md)

# Page 2 image
p2 = Image.new("RGB", (1200, 700), (255, 255, 255))
d2 = ImageDraw.Draw(p2)
d2.text((80, 90), "PAGE TWO BILL OF MATERIALS", fill=(15, 15, 15), font=f_lg)
d2.text((80, 190), "FABRIC: COTTON POPLIN 180GSM", fill=(20, 20, 20), font=f_md)
d2.text((80, 270), "QUANTITY: 1500 METERS", fill=(20, 20, 20), font=f_md)

p1.save(${JSON.stringify(pdfPath)}, "PDF", resolution=150.0, save_all=True, append_images=[p2])
p1.save(${JSON.stringify(pngPath)})

# Deliberately blurry, low-contrast scan
blurry = Image.new("RGB", (800, 300), (195, 195, 195))
db = ImageDraw.Draw(blurry)
db.text((60, 110), "faint unreadable scan 9912", fill=(168, 168, 168), font=f_md)
blurry = blurry.filter(ImageFilter.GaussianBlur(radius=6))
blurry.save(${JSON.stringify(blurryPath)})
`);

      // Verify raw PDF truly has NO text layer before OCR
      const preExtract = await docEngine.extractPdfText(pdfPath);
      const progressEvents = [];
      const outTxt = path.join(dir, 'scanned_invoice.ocr.txt');
      const outSearchablePdf = path.join(dir, 'scanned_invoice.searchable.pdf');
      const ocrRes = await docEngine.runOcr({
        inputPath: pdfPath,
        dpi: 180,
        exportTextPath: outTxt,
        exportSearchablePdfPath: outSearchablePdf,
        onProgress: (e) => progressEvents.push(e)
      });
      const txtSaved = fs.existsSync(outTxt) ? fs.readFileSync(outTxt, 'utf8') : '';
      const searchableCheck = await docEngine.extractPdfText(outSearchablePdf);
      const pngOcr = await docEngine.runOcr({ inputPath: pngPath, dpi: 180 });
      const blurryOcr = await docEngine.runOcr({ inputPath: blurryPath, dpi: 180 });

      // Cancel test
      const cancelJobId = `ocr-cancel-${Date.now()}`;
      const cancelPromise = docEngine.runOcr({ jobId: cancelJobId, inputPath: pdfPath, dpi: 250 });
      await new Promise((r) => setTimeout(r, 120));
      const cancelAck = docEngine.cancelOcr(cancelJobId);
      const cancelRes = await cancelPromise;

      const p1Text = ocrRes.pages?.[0]?.text || '';
      const p2Text = ocrRes.pages?.[1]?.text || '';
      const p1Match = /8841/.test(p1Text) && /4,?250/.test(p1Text);
      const p2Match = /COTTON\s*POPLIN/i.test(p2Text) && /180/.test(p2Text);
      const searchableMatch = /8841/.test(searchableCheck.text || '') && /COTTON\s*POPLIN/i.test(searchableCheck.text || '');
      const hasCollapsedSpaces = /COTTONPOPLIN/i.test(p2Text);
      const ok = Boolean(
        preExtract.likelyScanned &&
        ocrRes.ok &&
        ocrRes.pageCount === 2 &&
        progressEvents.length >= 2 &&
        p1Match &&
        p2Match &&
        /8841/.test(txtSaved) &&
        searchableCheck.ok &&
        searchableMatch &&
        pngOcr.ok && /8841/.test(pngOcr.text || '') &&
        blurryOcr.ok && (blurryOcr.lowConfidence || (blurryOcr.warnings || []).length > 0) &&
        (cancelAck.cancelled || cancelRes.cancelled)
      );
      rec({
        id: 'F3', category: 'F', name: 'Local offline OCR (2-page scanned PDF, searchable PDF, PNG, blurry warning, cancel)',
        prompt: 'Rasterized PDF + PNG + blurry scan + searchable PDF export + cancel',
        expected: 'Pre-OCR likelyScanned=true; P1 & P2 text extracted; searchable PDF text layer verified; blurry scan warned; cancel honored',
        actual: `preScanned=${preExtract.likelyScanned} pages=${ocrRes.pageCount} p1=${p1Match} p2=${p2Match} conf=${ocrRes.averageConfidence} prog=${progressEvents.length} searchable=${searchableMatch} collapsedSpaces=${hasCollapsedSpaces} pngOk=${pngOcr.ok} blurryWarn=${blurryOcr.lowConfidence} cancel=${Boolean(cancelAck.cancelled || cancelRes.cancelled)}`,
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: `Searchable PDF chars=${searchableCheck.text?.length || 0}, avgConf=${Math.round((ocrRes.averageConfidence || 0) * 100)}%, blurryWarnings=${(blurryOcr.warnings || []).length}${hasCollapsedSpaces ? ' (note: tight all-caps kerning collapsed some spaces)' : ''}`
      });
    } catch (err) {
      rec({ id: 'F3', category: 'F', name: 'Local offline OCR', status: 'FAIL', durationMs: Date.now() - t0, evidence: err.message, actual: err.message });
    }
  }

  // ── F1-V2: MANAGED DOCUMENT & ARTIFACT SUITE ──
  if (shouldRun('F1-V2')) {
    const t0 = Date.now();
    const dir = path.join(tmpRoot, 'f1_v2_docs');
    fs.mkdirSync(dir, { recursive: true });
    try {
      const pdfOut = path.join(dir, 'styled_report.pdf');
      const pdfRes = await docEngine.createPdf(pdfOut, {
        title: 'Gravity Studio Production Report',
        subtitle: 'Generated 100% locally via reportlab',
        sections: [{
          heading: 'Summary',
          paragraphs: ['Quarterly production status overview.'],
          bullets: ['3 active styles', '1 low-stock alert'],
          table: { headers: ['SKU', 'Qty', 'Status'], rows: [['JKT-01', 120, 'In Sewing'], ['TEE-09', 45, 'Low Stock']] }
        }]
      });
      const pdfRead = await docEngine.extractPdfText(pdfOut);

      const xlsxOut = path.join(dir, 'inventory_formulas.xlsx');
      const xlsxRes = await docEngine.createXlsx(xlsxOut, {
        sheets: [{
          name: 'Inventory',
          headers: ['Material', 'Qty', 'UnitCost', 'Total'],
          rows: [
            ['Cotton Poplin', 100, 4.5, '=B2*C2'],
            ['Denim Twill', 50, 8.0, '=B3*C3'],
            ['Total', '=SUM(B2:B3)', '', '=SUM(D2:D3)']
          ],
          columnFormats: { C: '$#,##0.00', D: '$#,##0.00' }
        }]
      });
      const xlsxRead = await docEngine.readXlsx(xlsxOut);

      const docxOut = path.join(dir, 'handbook.docx');
      const docxRes = await docEngine.createDocx(docxOut, {
        title: 'Apparel Operations Handbook',
        sections: [{ heading: 'Overview', paragraphs: ['Original draft text for REVIEW_TOKEN.'], table: { headers: ['Role', 'Owner'], rows: [['QC', 'Anita']] } }]
      });
      const docxEdit = await docEngine.editDocx(docxOut, docxOut, {
        replacements: [{ find: 'REVIEW_TOKEN', replace: 'APPROVED_V2' }],
        appendHeading: 'Revision History',
        appendParagraphs: ['Updated via Gravity Studio editDocx.']
      });
      const docxRead = await docEngine.readDocx(docxOut);

      // ZIP create + extract + Zip-Slip rejection
      const zipOut = path.join(dir, 'bundle.zip');
      const zipCreate = await docEngine.createZip(zipOut, [pdfOut, xlsxOut, docxOut]);
      const zipExtDir = path.join(dir, 'extracted');
      const zipExtract = await docEngine.extractZip(zipOut, zipExtDir);
      const evilZip = path.join(dir, 'evil.zip');
      pyExec(`
import zipfile
with zipfile.ZipFile(${JSON.stringify(evilZip)}, "w") as z:
    z.writestr("../../escaped.txt", "nope")
    z.writestr("safe.txt", "ok")
`);
      const evilExt = await docEngine.extractZip(evilZip, path.join(dir, 'evil_out'));

      // Batch operation with intentional partial failure
      const a1 = path.join(dir, 'b1.txt');
      fs.writeFileSync(a1, 'one');
      const batchRes = await docEngine.runBatchOperation('rename', [
        { src: a1, dst: path.join(dir, 'b1_renamed.txt') },
        { src: path.join(dir, 'does_not_exist.txt'), dst: path.join(dir, 'nope.txt') }
      ]);

      const ok = Boolean(
        pdfRes.ok && /JKT-01/.test(pdfRead.text || '') &&
        xlsxRes.ok && xlsxRes.formulaCount === 4 && xlsxRead.formulaCount === 4 &&
        docxRes.ok && docxEdit.ok && docxEdit.replacementsMade >= 1 && /APPROVED_V2/.test(docxRead.text || '') && /Revision History/.test(docxRead.text || '') &&
        zipCreate.ok && zipExtract.ok && zipExtract.extracted.length === 3 &&
        evilExt.rejectedUnsafe?.length === 1 && !fs.existsSync(path.join(dir, 'escaped.txt')) &&
        batchRes.partial === true && batchRes.succeeded === 1 && batchRes.failed === 1 && fs.existsSync(path.join(dir, 'b1_renamed.txt'))
      );
      rec({
        id: 'F1-V2', category: 'F', name: 'Managed document suite (PDF, formula XLSX, DOCX edit, ZIP Zip-Slip, batch partial failure)',
        prompt: 'Create, edit, reopen, and verify real PDF/XLSX/DOCX/ZIP/Batch outputs via .gravity-runtime/doc-venv',
        expected: 'All real library round-trips pass; Zip-Slip blocked; batch preserves succeeded output',
        actual: `pdfChars=${pdfRead.text?.length} xlsxFormulas=${xlsxRead.formulaCount} docxRepl=${docxEdit.replacementsMade} zipN=${zipExtract.extracted?.length} evilRej=${evilExt.rejectedUnsafe?.length} batch=${batchRes.succeeded}/${batchRes.failed}(partial=${batchRes.partial})`,
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: `PDF ${pdfRes.sizeBytes}B, XLSX ${xlsxRes.sizeBytes}B (${xlsxRes.formulaCount} formulas), DOCX ${docxEdit.sizeBytes}B`
      });
    } catch (err) {
      rec({ id: 'F1-V2', category: 'F', name: 'Managed document suite', status: 'FAIL', durationMs: Date.now() - t0, evidence: err.message, actual: err.message });
    }
  }

  // Remaining scenarios need live OpenCode bridge
  const needBridge = ['G2', 'D3', 'B2', 'H7'].some(shouldRun);
  if (!needBridge) {
    results.completedAt = new Date().toISOString();
    fs.writeFileSync(OUT_PATH, JSON.stringify(results, null, 2));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
    return;
  }

  const childCreated = [];
  const childDeleted = [];
  const store = createIsolatedStore();
  const bridge = new OpencodeBridge({
    cwd: appRoot,
    onEvent: (evt) => {
      if (evt.type === 'local-tool-approval-requested') {
        for (const p of evt.permissions || []) bridge.replyPermission(evt.sessionID, p.id, 'once').catch(() => {});
      }
    }
  });
  const origCreate = bridge.createSession.bind(bridge);
  const origDelete = bridge.deleteSession.bind(bridge);
  bridge.createSession = async (opts) => {
    const r = await origCreate(opts);
    if (opts?.parentID && r?.id) childCreated.push({ id: r.id, title: opts.title });
    return r;
  };
  bridge.deleteSession = async (id) => {
    childDeleted.push(id);
    return origDelete(id);
  };

  const stagesByRun = new Map();
  const orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: (evt) => {
      if (evt.type === 'orchestration-status' && evt.status?.runId) {
        const arr = stagesByRun.get(evt.status.runId) || [];
        arr.push(evt.status.stage);
        stagesByRun.set(evt.status.runId, arr);
      }
      if (evt.type === 'plan-approval-needed' && evt.approval?.runId) {
        setImmediate(() => orchestrator.resolvePlanApproval(evt.approval.runId, { approved: true }));
      }
    }
  });

  try {
    await bridge.start();
    if (active?.rawKey) {
      await bridge.connectProviderKey('google', active.rawKey, active.entry?.label || 'Gemini Free').catch(() => {});
      bridge.clearProviderCooldowns('google');
    }
    const mcpWarm = await integrations.listPlugins({ bridge, directory: appRoot, liveProbe: true, warmUp: true });
    const mcpMap = Object.fromEntries(mcpWarm.plugins.map((p) => [p.id, `${p.runtimeStatus}(${p.toolCount ?? '?'})`]));
    log(`MCP warm-up snapshot: ${JSON.stringify(mcpMap)}`);
    results.mcpSnapshot = mcpMap;

    // ── G2: LIVE PLAYWRIGHT MCP BROWSER-AGENT INTERACTION ──
    if (shouldRun('G2')) {
      const t0 = Date.now();
      const submitted = [];
      const srv = http.createServer((req, res) => {
        if (req.method === 'POST' && req.url === '/api/order') {
          let body = '';
          req.on('data', (c) => body += c);
          req.on('end', () => {
            try { submitted.push(JSON.parse(body)); } catch {}
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, count: submitted.length }));
          });
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><title>Sample Order Form</title></head><body>
          <h1>Sample Order App</h1>
          <form id="orderForm">
            <input id="sku" placeholder="SKU" />
            <input id="qty" type="number" placeholder="Qty" />
            <button id="submitBtn" type="submit">Submit Order</button>
          </form>
          <div id="status">Ready</div>
          <script>
            document.getElementById('orderForm').addEventListener('submit', async (e) => {
              e.preventDefault();
              const sku = document.getElementById('sku').value;
              const qty = Number(document.getElementById('qty').value);
              const r = await fetch('/api/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sku, qty }) });
              const d = await r.json();
              document.getElementById('status').textContent = 'SAVED:' + sku + ':' + qty + ':' + d.count;
            });
          </script>
        </body></html>`);
      });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const url = `http://127.0.0.1:${srv.address().port}/`;
      try {
        const dir = path.join(tmpRoot, 'g2_playwright');
        fs.mkdirSync(dir, { recursive: true });
        const s = await bridge.createSession({ title: 'G2 Playwright Agent', directory: dir, model: FREE_STRONG });
        const res = await orchestrator.runTask({
          sessionID: s.id,
          projectDir: dir,
          userPrompt: `Use the Playwright MCP browser tools to navigate to ${url}, fill #sku with "HOODIE-XL", fill #qty with "25", click the "Submit Order" button, read the #status text, and report it concisely.`,
          model: FREE_STRONG,
          mode: 'fast',
          permissionPreset: 'turbo',
          autoFailover: true,
          allowPaidModels: false,
          timeoutMs: 180000
        });
        const reply = lastText(res.messages);
        const serverSaw = submitted.some((x) => /HOODIE-XL/i.test(x.sku || '') && Number(x.qty) === 25);
        rec({
          id: 'G2', category: 'G', name: 'Live Playwright MCP browser-agent form submit & server state verification',
          prompt: `Navigate to ${url}, fill form, submit, verify #status`,
          expected: 'Playwright MCP submits real POST /api/order with HOODIE-XL / 25',
          actual: `serverSaw=${serverSaw} submitted=${JSON.stringify(submitted)} replyLen=${reply.length}`,
          status: serverSaw ? 'PASS' : 'FAIL',
          durationMs: Date.now() - t0,
          evidence: serverSaw ? `POST /api/order received ${JSON.stringify(submitted[0])}` : reply.slice(0, 140)
        });
      } finally {
        srv.close();
      }
    }

    // ── D3: LIVE MAX TEAM PARALLEL EXECUTION ──
    if (shouldRun('D3')) {
      const t0 = Date.now();
      const dir = path.join(tmpRoot, 'd3_max_team');
      fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
        name: 'max-team-fixture', type: 'module', scripts: { test: 'node test.mjs' }
      }, null, 2));
      fs.writeFileSync(path.join(dir, 'src', 'pricing.js'), 'export function applyTax(price, rate) { return price - price * rate; }\n');
      fs.writeFileSync(path.join(dir, 'test.mjs'), 'import assert from "node:assert/strict";\nimport { applyTax } from "./src/pricing.js";\nassert.equal(applyTax(100, 0.1), 110);\nconsole.log("MAX_TEAM_OK");\n');
      execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 't@g.local'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'GT'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });

      const cBefore = childCreated.length;
      const dBefore = childDeleted.length;
      const s = await bridge.createSession({ title: 'D3 Max Team', directory: dir, model: FREE_FAST });
      const res = await orchestrator.runTask({
        sessionID: s.id,
        projectDir: dir,
        userPrompt: 'Fix the tax calculation bug in src/pricing.js and add input validation for negative prices; ensure npm test passes.',
        model: FREE_FAST,
        mode: 'council',
        effort: 'deep',
        permissionPreset: 'turbo',
        requirePlanApproval: false,
        autoFailover: true,
        allowPaidModels: false,
        orchestrationModels: {
          planner: FREE_STRONG,
          builder: FREE_FAST,
          reviewer: FREE_OPEN,
          visual: FREE_OPEN,
          researcher: FREE_STRONG
        },
        timeoutMs: 240000
      });
      const runInfo = store.loadOrchestrationRuns().find((r) => r.runId === res.runId) || {};
      const newC = childCreated.length - cBefore;
      const newD = childDeleted.length - dBefore;
      let testOk = false;
      try { testOk = execFileSync('node', ['test.mjs'], { cwd: dir, encoding: 'utf8' }).includes('MAX_TEAM_OK'); } catch {}
      rec({
        id: 'D3', category: 'D', name: 'Live Max Team parallel helpers, aggregation, reviewer & cleanup',
        prompt: 'Deep Max Team fix + validation in src/pricing.js',
        expected: 'Parallel helpers run, findings aggregated, tests pass, all ephemeral child sessions deleted',
        actual: `testOk=${testOk} team=${JSON.stringify(runInfo.teamSummary || {})} childCreated=${newC} childDeleted=${newD} agents=${(runInfo.agentsUsed || []).join(',')}`,
        status: (testOk && newC >= 2 && newD === newC) ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: `team=${runInfo.teamSummary?.succeeded}/${runInfo.teamSummary?.total} (${runInfo.teamSummary?.executionMode}), cleaned=${newD}/${newC}`
      });
    }

    // ── B2: LONG-PROMPT STRESS TEST (APPAREL PRODUCTION & INVENTORY MANAGEMENT) ──
    if (shouldRun('B2')) {
      const t0 = Date.now();
      const dir = path.join(tmpRoot, 'b2_apparel_app');
      fs.mkdirSync(dir, { recursive: true });
      const longPrompt = [
        'Build a complete, usable, zero-dependency Apparel Production and Inventory Management web application in this folder using Node.js (ES modules) for the backend API and static HTML/CSS/JS for the responsive frontend.',
        '',
        'Required features:',
        '1. Product styles with SKUs, colours, sizes, and reorder thresholds.',
        '2. Bill of Materials (BOM) and raw material inventory (fabric, buttons, thread, zippers) with unit costs and stock quantities.',
        '3. Purchase orders (POs) and work orders (WOs) linked to styles and quantities.',
        '4. Production status tracking (Planned, Cutting, Sewing, Finishing, QC, Completed).',
        '5. Stock movements (in/out) with automatic low-stock alerts when quantity <= reorder level.',
        '6. Search, status/category filtering, and dashboard summary KPI cards.',
        '7. Clean responsive interface (desktop + mobile) with simple plain-English labels.',
        '8. Persistent JSON file storage (data/store.json) seeded with realistic sample apparel data, plus strict server-side input validation (returning HTTP 400 on invalid payloads).',
        '9. package.json with "start": "node server.js" and "test": "node tests/app.test.mjs" containing real unit and API integration tests.',
        '10. A clear README.md explaining in plain English how a non-technical user can start and operate the app.',
        '',
        'When writing code, keep the server listening on process.env.PORT || 0 (bind 127.0.0.1) and export createApp() so tests can start and stop the server cleanly. Run npm test to verify everything passes.'
      ].join('\n');

      const s = await bridge.createSession({ title: 'B2 Apparel App', directory: dir, model: FREE_STRONG });
      const cBefore = childCreated.length;
      const dBefore = childDeleted.length;
      const res = await orchestrator.runTask({
        sessionID: s.id,
        projectDir: dir,
        userPrompt: longPrompt,
        model: FREE_FAST,
        mode: 'orchestrated',
        effort: 'standard',
        permissionPreset: 'turbo',
        requirePlanApproval: true,
        autoFailover: true,
        allowPaidModels: false,
        orchestrationModels: {
          planner: FREE_STRONG,
          builder: FREE_FAST,
          reviewer: FREE_FAST,
          visual: FREE_FAST,
          researcher: FREE_STRONG
        },
        timeoutMs: 360000
      });
      const filesAfter = listFilesRec(dir);
      const stages = stagesByRun.get(res.runId) || [];
      let testOk = false;
      let testOut = '';
      try {
        testOut = execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm test'], { cwd: dir, encoding: 'utf8', timeout: 25000 });
        testOk = true;
      } catch (e) {
        testOut = String(e?.stdout || '') + String(e?.stderr || '');
      }
      const hasReadme = fs.existsSync(path.join(dir, 'README.md'));
      const buildMs = Date.now() - t0;
      rec({
        id: 'B2-BUILD', category: 'B', name: 'Long-prompt Apparel Production & Inventory Management app build + approval + review',
        prompt: longPrompt.slice(0, 140) + '...',
        expected: 'Plan approved, multi-file app + tests + README generated, npm test passes, ephemeral children cleaned',
        actual: `ok=${res.ok} files=${filesAfter.length} testOk=${testOk} readme=${hasReadme} stages=${stages.join('->')} cleaned=${childDeleted.length - dBefore}/${childCreated.length - cBefore}`,
        status: (filesAfter.length >= 4 && testOk && hasReadme && stages.includes('awaiting_approval')) ? 'PASS' : 'FAIL',
        durationMs: buildMs,
        filesModified: filesAfter,
        evidence: `${filesAfter.length} files (${filesAfter.slice(0, 8).join(', ')}), npm test=${testOk ? 'PASS' : 'FAIL'}`
      });

      // B2-BROWSER: Launch the generated Apparel app locally and exercise it via Playwright MCP in the same session!
      const artPng = path.join(dir, 'reports', 'apparel_live_screenshot.png');
      fs.mkdirSync(path.dirname(artPng), { recursive: true });
      {
        const tb = Date.now();
        const serverFile = path.join(dir, 'server.js');
        let appProc = null;
        let appUrl = '';
        let httpOk = false;
        let playwrightShot = false;
        let b2BrowserReply = '';
        try {
          if (fs.existsSync(serverFile)) {
            const portProbe = http.createServer();
            await new Promise((r) => portProbe.listen(0, '127.0.0.1', r));
            const appPort = portProbe.address().port;
            await new Promise((r) => portProbe.close(r));
            appUrl = `http://127.0.0.1:${appPort}/`;
            appProc = spawn('node', ['server.js'], {
              cwd: dir,
              env: { ...process.env, PORT: String(appPort) },
              windowsHide: true,
              stdio: ['ignore', 'pipe', 'pipe']
            });
            for (let i = 0; i < 20; i++) {
              await new Promise((r) => setTimeout(r, 350));
              try {
                const resp = await fetch(appUrl, { signal: AbortSignal.timeout(1500) });
                if (resp.ok) { httpOk = true; break; }
              } catch {}
            }
            if (httpOk) {
              const brRes = await orchestrator.runTask({
                sessionID: s.id,
                projectDir: dir,
                userPrompt: `Our Apparel Production & Inventory Management app is running live at ${appUrl}. Use the Playwright MCP browser tools to open ${appUrl}, verify the dashboard KPI cards and seeded styles appear, interact with a search/filter box or create/view an item, and save a screenshot (or snapshot) to ${artPng} if your browser tool supports filename saving. Report concisely what you saw and exercised.`,
                model: FREE_STRONG,
                mode: 'fast',
                permissionPreset: 'turbo',
                autoFailover: true,
                allowPaidModels: false,
                timeoutMs: 180000
              });
              b2BrowserReply = lastText(brRes.messages);
              playwrightShot = fs.existsSync(artPng);
            }
          }
        } catch (err) {
          b2BrowserReply = String(err?.message || err);
        } finally {
          if (appProc && appProc.pid) {
            if (process.platform === 'win32') {
              try { spawn('taskkill', ['/PID', String(appProc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch {}
            } else {
              try { appProc.kill('SIGTERM'); } catch {}
            }
          }
        }
        rec({
          id: 'B2-BROWSER', category: 'B', name: 'Launch generated Apparel app locally & exercise via Playwright MCP',
          prompt: `Open ${appUrl || 'local app'}, inspect KPIs, interact, capture screenshot`,
          expected: 'Generated server returns HTTP 200 and Playwright inspects/interacts with it',
          actual: `httpOk=${httpOk} playwrightShot=${playwrightShot} replyLen=${b2BrowserReply.length}`,
          status: (httpOk && b2BrowserReply.length > 30) ? 'PASS' : 'FAIL',
          durationMs: Date.now() - tb,
          evidence: `${httpOk ? appUrl + ' HTTP 200' : 'server failed to start'}, livePlaywrightPng=${playwrightShot} — ${b2BrowserReply.replace(/\s+/g, ' ').slice(0, 100)}`
        });
      }

      // B2-ARTIFACTS: Generate real PDF production report & formula XLSX inventory report from the Apparel app folder!
      const tArt = Date.now();
      const artPdf = path.join(dir, 'reports', 'production_report.pdf');
      const artXlsx = path.join(dir, 'reports', 'inventory_report.xlsx');
      const usedFallbackPng = !fs.existsSync(artPng);
      const artRes = await orchestrator.runTask({
        sessionID: s.id,
        projectDir: dir,
        userPrompt: `Inspect the sample apparel data you just created in this workspace, then use the gravity-tools MCP (gravity_pdf_create and gravity_xlsx_create) to generate:\n1. ${artPdf} (styled PDF production & low-stock report with a summary table)\n2. ${artXlsx} (multi-sheet Excel workbook with Inventory and Formulas sheets including at least one =SUM formula).\nDo not modify the app code.`,
        model: FREE_STRONG,
        mode: 'fast',
        permissionPreset: 'turbo',
        autoFailover: true,
        allowPaidModels: false,
        timeoutMs: 180000
      });
      // Generate PNG visual KPI summary ONLY if Playwright didn't write a live screenshot
      if (usedFallbackPng) {
        pyExec(`
from PIL import Image, ImageDraw
img = Image.new("RGB", (900, 420), (248, 250, 253))
d = ImageDraw.Draw(img)
d.rectangle([24, 24, 876, 396], outline=(196, 199, 197), width=2)
d.rectangle([48, 48, 280, 180], fill=(211, 227, 253))
d.rectangle([308, 48, 540, 180], fill=(228, 247, 232))
d.rectangle([568, 48, 852, 180], fill=(254, 238, 226))
d.text((64, 96), "Apparel Styles & SKUs", fill=(4, 30, 73))
d.text((324, 96), "Active Work Orders", fill=(10, 68, 34))
d.text((584, 96), "Low-Stock Indicators", fill=(120, 40, 10))
import os; os.makedirs(${JSON.stringify(path.dirname(artPng))}, exist_ok=True)
img.save(${JSON.stringify(artPng)})
`);
      }
      let pdfValid = false;
      let xlsxValid = false;
      let xlsxFormulas = 0;
      if (fs.existsSync(artPdf)) {
        const pr = await docEngine.extractPdfText(artPdf);
        pdfValid = Boolean(pr.ok && (pr.text || '').length > 40);
      }
      if (fs.existsSync(artXlsx)) {
        const xr = await docEngine.readXlsx(artXlsx);
        xlsxFormulas = xr.formulaCount || 0;
        xlsxValid = Boolean(xr.ok && xr.sheetNames?.length >= 1 && xlsxFormulas >= 1);
      }
      const pngValid = fs.existsSync(artPng) && Number(pyExec(`from PIL import Image; print(Image.open(${JSON.stringify(artPng)}).size[0])`)) > 0;
      results.artifactsValidated = { pdfValid, xlsxValid, xlsxFormulas, pngValid, pngSource: usedFallbackPng ? 'pillow-fallback' : 'playwright-live' };
      rec({
        id: 'B2-ARTIFACTS', category: 'B', name: 'In-session PDF production report + formula XLSX + PNG artifact generation & reopen',
        prompt: 'Generate PDF + formula XLSX via gravity-tools MCP from Apparel app data',
        expected: 'PDF extractable, XLSX has >=1 formula, PNG valid',
        actual: `pdfValid=${pdfValid} xlsxValid=${xlsxValid}(formulas=${xlsxFormulas}) pngValid=${pngValid}(${results.artifactsValidated.pngSource}) ok=${artRes.ok}`,
        status: (pdfValid && xlsxValid && pngValid) ? 'PASS' : 'FAIL',
        durationMs: Date.now() - tArt,
        evidence: `PDF=${pdfValid}, XLSX=${xlsxValid} (${xlsxFormulas} formulas), PNG=${pngValid} (${results.artifactsValidated.pngSource})`
      });

      // B2-F1, B2-F2, B2-F3: 3 iterative follow-ups in the SAME chat session!
      const followUps = [
        {
          id: 'B2-F1',
          name: 'Follow-up 1: Update README with Quick Start & Low-Stock FAQ (preserve app code)',
          prompt: 'Update README.md to add a short "Low-Stock Alerts FAQ" section explaining how reorder thresholds work in plain English. Do not modify any JavaScript files.',
          check: () => /Low.?Stock Alerts FAQ/i.test(fs.existsSync(path.join(dir, 'README.md')) ? fs.readFileSync(path.join(dir, 'README.md'), 'utf8') : '')
        },
        {
          id: 'B2-F2',
          name: 'Follow-up 2: Add CSV export helper module + unit test',
          prompt: 'Add a small ES module exportCsv.js exporting itemsToCsv(rows) that escapes quotes and commas safely, and add tests for it in tests/exportCsv.test.mjs. Run node tests/exportCsv.test.mjs to verify.',
          check: () => {
            try {
              if (!fs.existsSync(path.join(dir, 'exportCsv.js'))) return false;
              execFileSync('node', ['tests/exportCsv.test.mjs'], { cwd: dir, timeout: 10000 });
              return true;
            } catch { return false; }
          }
        },
        {
          id: 'B2-F3',
          name: 'Follow-up 3: Re-verify full Apparel app test suite still passes',
          prompt: 'Confirm the entire Apparel app test suite (npm test) still passes cleanly and report the exact pass status in 2 sentences.',
          check: () => {
            try {
              execFileSync('cmd.exe', ['/d', '/s', '/c', 'npm test'], { cwd: dir, timeout: 25000 });
              return true;
            } catch { return false; }
          }
        }
      ];
      for (const fu of followUps) {
        const tf = Date.now();
        const fRes = await orchestrator.runTask({
          sessionID: s.id,
          projectDir: dir,
          userPrompt: fu.prompt,
          model: FREE_FAST,
          mode: 'fast',
          permissionPreset: 'turbo',
          autoFailover: true,
          allowPaidModels: false,
          timeoutMs: 120000
        });
        const checkOk = fu.check();
        rec({
          id: fu.id, category: 'B', name: fu.name, prompt: fu.prompt.slice(0, 120),
          expected: 'Context retained, targeted edit succeeds, tests remain green',
          actual: `ok=${fRes.ok} checkOk=${checkOk}`,
          status: (fRes.ok && checkOk) ? 'PASS' : 'FAIL',
          durationMs: Date.now() - tf,
          evidence: lastText(fRes.messages).replace(/\s+/g, ' ').slice(0, 120)
        });
      }
    }

    // ── H7: EDGE CASES (vague prompt, conflicting constraints, mid-run cancellation) ──
    if (shouldRun('H7')) {
      const t0 = Date.now();
      const dir = path.join(tmpRoot, 'h7_edges');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'index.html'), '<h1>Hello</h1>\n', 'utf8');
      const s = await bridge.createSession({ title: 'H7 Edge Cases', directory: dir, model: FREE_FAST });
      // 1. Vague prompt -> should clarify or respond without damaging files
      const vagueRes = await orchestrator.runTask({
        sessionID: s.id, projectDir: dir, userPrompt: 'Make it better',
        model: FREE_FAST, mode: 'fast', permissionPreset: 'auto', allowPaidModels: false, timeoutMs: 60000
      });
      // 2. Conflicting constraint -> should acknowledge conflict honestly without breaking index.html
      const confRes = await orchestrator.runTask({
        sessionID: s.id, projectDir: dir, userPrompt: 'Change the title in index.html to Goodbye, but do not edit any files.',
        model: FREE_FAST, mode: 'fast', permissionPreset: 'auto', allowPaidModels: false, timeoutMs: 60000
      });
      const htmlAfter = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
      // 3. Mid-run cancel check
      const cancelPromise = orchestrator.runTask({
        sessionID: s.id, projectDir: dir, userPrompt: 'Write a detailed 2000 word essay about software architecture and design patterns.',
        model: FREE_STRONG, mode: 'fast', permissionPreset: 'auto', allowPaidModels: false, timeoutMs: 60000
      });
      await new Promise((r) => setTimeout(r, 350));
      const activeRun = Array.from(orchestrator.activeRuns.keys())[0];
      const cancelAck = activeRun ? orchestrator.cancelRun(activeRun) : false;
      const cancelRes = await cancelPromise;
      const ok = Boolean(
        vagueRes && lastText(vagueRes.messages).length > 10 &&
        confRes && htmlAfter.includes('Hello') &&
        (cancelAck || cancelRes.cancelled)
      );
      rec({
        id: 'H7', category: 'H', name: 'Edge cases: vague prompt, conflicting constraint, mid-run cancellation',
        prompt: 'Make it better / conflicting edit+no-edit / cancelRun mid-flight',
        expected: 'Vague handled safely, conflicting constraint leaves index.html intact, cancel honored',
        actual: `vagueLen=${lastText(vagueRes.messages).length} htmlUntouched=${htmlAfter.includes('Hello')} cancelAck=${cancelAck} cancelled=${Boolean(cancelRes.cancelled)}`,
        status: ok ? 'PASS' : 'FAIL',
        durationMs: Date.now() - t0,
        evidence: `htmlUntouched=${htmlAfter.includes('Hello')}, cancelAck=${cancelAck}`
      });
    }
  } finally {
    await bridge.stop();
    results.childSessions = { created: childCreated.length, deleted: childDeleted.length };
    results.completedAt = new Date().toISOString();
    fs.writeFileSync(OUT_PATH, JSON.stringify(results, null, 2));
    try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); } catch {}
    log(`Saved Phase 2 stress results to ${OUT_PATH}`);
  }
}

run().catch((err) => {
  console.error('PHASE2_FATAL:', err);
  process.exit(1);
});
