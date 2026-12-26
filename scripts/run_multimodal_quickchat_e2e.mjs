import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { StudioStore, DEFAULT_AGENTS } = require('../electron/store.cjs');
const { OpencodeBridge, extractAssistantText } = require('../electron/opencodeBridge.cjs');
const { GravityOrchestrator } = require('../electron/orchestrator.cjs');
const { GeminiKeyVault } = require('../electron/geminiKeyVault.cjs');
const docEngine = require('../electron/docEngine.cjs');
const attachmentProcessor = require('../electron/attachmentProcessor.cjs');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const dataDir = path.join(appRoot, 'data');

function buildFixtureFiles(dir) {
  const imgPath = path.join(dir, 'badge.png');
  const pdfEmbedPath = path.join(dir, 'pdf_embed.png');
  const pdfPath = path.join(dir, 'brief.pdf');
  const xlsxPath = path.join(dir, 'inventory.xlsx');

  execFileSync(docEngine.getVenvPythonPath(), ['-c', `
from PIL import Image, ImageDraw, ImageFont
from reportlab.pdfgen import canvas
from openpyxl import Workbook

try:
    f = ImageFont.truetype("arial.ttf", 34)
except Exception:
    f = ImageFont.load_default()

# 1. Standalone image with client code
im1 = Image.new("RGB", (540, 150), "white")
d1 = ImageDraw.Draw(im1)
d1.rectangle([6, 6, 534, 144], outline="#1a73e8", width=4)
d1.text((28, 52), "CLIENT-CODE: NOVA-442", fill="black", font=f)
im1.save(r"${imgPath.replace(/\\/g, '\\\\')}")

# 2. PDF containing selectable text + embedded rasterized image
im2 = Image.new("RGB", (520, 140), "white")
d2 = ImageDraw.Draw(im2)
d2.rectangle([6, 6, 514, 134], outline="#c5221f", width=4)
d2.text((28, 48), "APPROVAL-PIN: 8819", fill="black", font=f)
im2.save(r"${pdfEmbedPath.replace(/\\/g, '\\\\')}")

c = canvas.Canvas(r"${pdfPath.replace(/\\/g, '\\\\')}")
c.setFont("Helvetica-Bold", 18)
c.drawString(72, 720, "Executive Project Brief")
c.setFont("Helvetica", 13)
c.drawString(72, 685, "Contract Budget: $18,500")
c.drawString(72, 660, "Verify the approval PIN inside the embedded stamp below:")
c.drawImage(r"${pdfEmbedPath.replace(/\\/g, '\\\\')}", 72, 510, width=360, height=96)
c.save()

# 3. Excel workbook matching NOVA-442
wb = Workbook()
ws = wb.active
ws.title = "Orders"
ws.append(["ClientCode", "Units", "BudgetUSD", "Status"])
ws.append(["NOVA-442", 120, 18500, "Approved"])
ws.append(["ORION-109", 45, 7200, "Pending"])
wb.save(r"${xlsxPath.replace(/\\/g, '\\\\')}")
`]);

  return [
    attachmentProcessor.stageAttachment({ path: imgPath, sessionId: 'mm-e2e' }),
    attachmentProcessor.stageAttachment({ path: pdfPath, sessionId: 'mm-e2e' }),
    attachmentProcessor.stageAttachment({ path: xlsxPath, sessionId: 'mm-e2e' })
  ];
}

async function main() {
  const vault = new GeminiKeyVault({ vaultPath: path.join(dataDir, 'gemini-keys.vault.json') });
  if (vault.getPublicState().activeTier !== 'free') {
    throw new Error('SAFETY ABORT: Active Gemini key tier is not free!');
  }

  const telemetryPath = path.join(dataDir, 'telemetry.json');
  const orchPath = path.join(dataDir, 'orchestration-runs.json');
  const prevTelemetry = fs.existsSync(telemetryPath) ? fs.readFileSync(telemetryPath, 'utf8') : null;
  const prevOrch = fs.existsSync(orchPath) ? fs.readFileSync(orchPath, 'utf8') : null;

  const store = new StudioStore();
  const bridge = new OpencodeBridge();
  const orchestrator = new GravityOrchestrator({ bridge, store, onEvent: () => {} });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-mm-quick-e2e-'));
  const results = [];

  try {
    console.log('[SETUP] Creating 3 real fixture files (PNG + PDF with embedded image + XLSX)...');
    const stagedAtts = buildFixtureFiles(tmpDir);
    await bridge.start();

    const prompt =
      'Cross-reference all 3 attached files and answer clearly with exact file citations: (1) the CLIENT-CODE from the attached image, (2) the Contract Budget from the PDF text, (3) the APPROVAL-PIN shown inside the embedded image in the PDF, and (4) how many units in the Excel sheet match that client code.';

    const runCase = async (id, label, modelKey) => {
      const started = Date.now();
      console.log(`\n[RUN] ${id}: ${label} (model=${modelKey})`);
      const sess = await bridge.createSession({
        directory: store.getQuickChatsDir(),
        title: `MM Quick E2E ${id}`
      });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: prompt,
        attachments: stagedAtts,
        model: modelKey,
        mode: 'fast',
        effort: 'standard',
        permissionPreset: 'auto',
        requirePlanApproval: false,
        autoFailover: false,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: {
          planner: modelKey,
          builder: modelKey,
          reviewer: modelKey,
          visual: modelKey,
          researcher: modelKey
        }
      });
      const elapsedMs = Date.now() - started;
      const assistantMsgs = (res.messages || []).filter((m) => m.type === 'assistant');
      const reply = assistantMsgs.length ? extractAssistantText(assistantMsgs[assistantMsgs.length - 1]) : '';
      const checks = {
        ok: Boolean(res.ok),
        hasClientCode: /NOVA.?442/i.test(reply),
        hasBudget: /18,?500/.test(reply),
        hasApprovalPin: /8819/.test(reply),
        hasUnits: /\b120\b/.test(reply),
        noImageError: !/does not support image input/i.test(reply)
      };
      const pass = Object.values(checks).every(Boolean);
      const entry = {
        id,
        label,
        model: modelKey,
        elapsedMs,
        verdict: pass ? 'PASS' : 'FAIL',
        checks,
        replyPreview: reply.slice(0, 700)
      };
      results.push(entry);
      console.log(`[${entry.verdict}] ${id} (${elapsedMs}ms) checks=${JSON.stringify(checks)}`);
      console.log(`   REPLY: ${reply.replace(/\s+/g, ' ').slice(0, 260)}`);
    };

    await runCase('M1', 'Quick Chat + 3 files (vision-native free model)', 'opencode/deepseek-v4.1-flash-free');
    await runCase('M2', 'Quick Chat + 3 files (text-only free model via OCR fallback)', 'opencode/nemotron-3.5-lightning-free');

    const outPath = path.join(appRoot, 'docs', 'quality', 'multimodal-quickchat-e2e-results.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          allowPaidModels: false,
          summary: {
            total: results.length,
            passed: results.filter((r) => r.verdict === 'PASS').length,
            failed: results.filter((r) => r.verdict === 'FAIL').length
          },
          results
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
    console.log(`\n[MM E2E SUMMARY] saved=${outPath} passed=${results.filter((r) => r.verdict === 'PASS').length}/${results.length}`);
    if (results.some((r) => r.verdict !== 'PASS')) process.exitCode = 1;
  } finally {
    try { bridge.stop(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(path.join(attachmentProcessor.ATTACHMENTS_DIR, 'mm-e2e'), { recursive: true, force: true }); } catch {}
    try {
      if (prevTelemetry !== null) fs.writeFileSync(telemetryPath, prevTelemetry, 'utf8');
      if (prevOrch !== null) fs.writeFileSync(orchPath, prevOrch, 'utf8');
    } catch {}
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
