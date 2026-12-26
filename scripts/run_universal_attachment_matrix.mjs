import crypto from 'crypto';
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
const DOWNLOADS_DIR = 'M:\\Downloads';

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function getDownloadsSnapshot() {
  if (!fs.existsSync(DOWNLOADS_DIR)) return { files: [], hashes: {} };
  const files = fs.readdirSync(DOWNLOADS_DIR).filter((f) => !f.toLowerCase().endsWith('.ini'));
  const hashes = {};
  for (const f of files) {
    hashes[f] = sha256(path.join(DOWNLOADS_DIR, f));
  }
  return { files, hashes };
}

function buildSyntheticFixtures(tmpDir) {
  const pptxPath = path.join(tmpDir, 'launch_brief.pptx');
  const docxPath = path.join(tmpDir, 'campaign_notes.docx');
  const stampPath = path.join(tmpDir, 'campaign_stamp.png');

  execFileSync(docEngine.getVenvPythonPath(), ['-c', `
import zipfile
from PIL import Image, ImageDraw, ImageFont
from docx import Document

try:
    f = ImageFont.truetype("arial.ttf", 34)
except Exception:
    f = ImageFont.load_default()

im = Image.new("RGB", (520, 120), "white")
d = ImageDraw.Draw(im)
d.rectangle([4, 4, 516, 116], outline="#0b57d0", width=4)
d.text((24, 38), "TAGLINE-KEY: BOLD-2027", fill="black", font=f)
im.save(r"${stampPath.replace(/\\/g, '\\\\')}")

doc = Document()
doc.add_heading("Campaign Visual Spec", level=1)
doc.add_paragraph("Primary channel: LinkedIn carousel + 30s launch reel.")
doc.add_picture(r"${stampPath.replace(/\\/g, '\\\\')}")
doc.save(r"${docxPath.replace(/\\/g, '\\\\')}")

with zipfile.ZipFile(r"${pptxPath.replace(/\\/g, '\\\\')}", "w") as z:
    z.writestr("ppt/slides/slide1.xml", '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Aurora Launch Deck</a:t></a:r></a:p><a:p><a:r><a:t>Target Market: Mid-market Apparel Brands</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>')
    z.writestr("ppt/notesSlides/notesSlide1.xml", '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>Launch window: Q1 2027</a:t></a:r></a:p></p:notes>')
`]);
  return { pptxPath, docxPath };
}

function findUserScreenshots() {
  const uploadDir = 'C:\\Users\\milin\\.gemini\\antigravity\\brain\\648df632-1694-4057-baa9-56135dba68ad\\.user_uploaded';
  if (!fs.existsSync(uploadDir)) return [];
  const imgs = fs.readdirSync(uploadDir)
    .filter((f) => /\.(png|jpg|jpeg)$/i.test(f))
    .map((f) => ({ name: f, full: path.join(uploadDir, f), size: fs.statSync(path.join(uploadDir, f)).size }))
    .filter((x) => x.size > 15000 && x.size < 600000)
    .sort((a, b) => b.size - a.size);
  return imgs.slice(0, 2).map((x) => x.full);
}

async function main() {
  const onlyArg = process.argv.find((a) => a.startsWith('--only='))
    || (process.argv.indexOf('--only') >= 0 ? process.argv[process.argv.indexOf('--only') + 1] : '');
  const onlySet = onlyArg
    ? new Set(String(onlyArg).replace(/^--only=/, '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean))
    : null;
  const shouldRun = (id) => !onlySet || onlySet.has(id.toUpperCase());

  const vault = new GeminiKeyVault({ vaultPath: path.join(dataDir, 'gemini-keys.vault.json') });
  if (vault.getPublicState().activeTier !== 'free') {
    throw new Error('SAFETY ABORT: Active Gemini key tier is not free!');
  }

  const telemetryPath = path.join(dataDir, 'telemetry.json');
  const orchPath = path.join(dataDir, 'orchestration-runs.json');
  const statePath = path.join(dataDir, 'studio-state.json');
  const prevTelemetry = fs.existsSync(telemetryPath) ? fs.readFileSync(telemetryPath, 'utf8') : null;
  const prevOrch = fs.existsSync(orchPath) ? fs.readFileSync(orchPath, 'utf8') : null;
  const prevState = fs.existsSync(statePath) ? fs.readFileSync(statePath, 'utf8') : null;

  const dlBefore = getDownloadsSnapshot();
  console.log(`[SAFETY] Snapshotted ${dlBefore.files.length} file(s) in M:\\Downloads:`, dlBefore.files);

  const store = new StudioStore();
  const bridge = new OpencodeBridge();
  const orchestrator = new GravityOrchestrator({ bridge, store, onEvent: () => {} });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gravity-u-matrix-'));
  const results = [];
  const stagedSessionDirs = new Set();

  const stageReadOnly = (fp, sid) => {
    stagedSessionDirs.add(path.join(attachmentProcessor.ATTACHMENTS_DIR, sid));
    return attachmentProcessor.stageAttachment({ path: fp, sessionId: sid });
  };

  try {
    await bridge.start();
    const dlByName = (rx) => {
      const hit = dlBefore.files.find((f) => rx.test(f));
      return hit ? path.join(DOWNLOADS_DIR, hit) : null;
    };

    const runScenario = async (id, label, fn) => {
      if (!shouldRun(id)) {
        console.log(`[SKIP] ${id}: ${label}`);
        return;
      }
      const started = Date.now();
      console.log(`\n[RUN] ${id}: ${label}`);
      try {
        const out = await fn();
        const elapsedMs = Date.now() - started;
        const pass = Object.values(out.checks || {}).every(Boolean);
        const rec = {
          id,
          label,
          model: out.model || '',
          mode: out.mode || '',
          agent: out.agent || '',
          elapsedMs,
          verdict: pass ? 'PASS' : 'FAIL',
          checks: out.checks || {},
          replyPreview: String(out.reply || '').slice(0, 650),
          extra: out.extra || undefined
        };
        results.push(rec);
        console.log(`[${rec.verdict}] ${id} (${elapsedMs}ms) agent=${rec.agent} checks=${JSON.stringify(rec.checks)}`);
        console.log(`   REPLY: ${rec.replyPreview.replace(/\s+/g, ' ').slice(0, 260)}`);
      } catch (err) {
        const elapsedMs = Date.now() - started;
        results.push({ id, label, elapsedMs, verdict: 'FAIL', error: err?.message || String(err) });
        console.log(`[FAIL] ${id} (${elapsedMs}ms) ERROR: ${err?.message || err}`);
      }
    };

    const getLastReply = (res) => {
      const assistantMsgs = (res?.messages || []).filter((m) => m.type === 'assistant');
      return assistantMsgs.length ? extractAssistantText(assistantMsgs[assistantMsgs.length - 1]) : '';
    };

    // U1: All 6 M:\Downloads files — Consultant Cross-File Audit (Quick Chat, Fast, deepseek-v4.1-flash-free)
    await runScenario('U1', 'All 6 M:\\Downloads files · Consultant Cross-File Audit (Quick Chat · DeepSeek)', async () => {
      const atts = dlBefore.files.map((f) => stageReadOnly(path.join(DOWNLOADS_DIR, f), 'u1-all6'));
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U1 All-6 Audit' });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt:
          'Perform a functional reconciliation across ALL 6 attached files. State clearly with exact filenames: (1) all 6 sheet names in RD_MH_Exact_Mapping.xlsx, (2) total row count in RD_MH_Exact_Mapping.csv, (3) what documents define the linkage rules and SDD, and (4) any key discrepancy or takeaway from the PDF crux report.',
        attachments: atts,
        model: 'opencode/deepseek-v4.1-flash-free',
        mode: 'fast',
        effort: 'standard',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/deepseek-v4.1-flash-free', builder: 'opencode/deepseek-v4.1-flash-free', reviewer: 'opencode/deepseek-v4.1-flash-free' }
      });
      const reply = getLastReply(res);
      const sheetHits = ['Read Me', 'Exact Mapping', 'Source Nodes', 'Linkage Rules', 'Field IDs', 'Integration Tests'].filter((s) =>
        reply.toLowerCase().includes(s.toLowerCase())
      );
      return {
        model: 'opencode/deepseek-v4.1-flash-free',
        mode: 'fast (quick)',
        agent: res?.executionPattern || '',
        reply,
        checks: {
          ok: Boolean(res.ok),
          mentionsAll6Sheets: sheetHits.length === 6,
          hasRowCount: /228|227/.test(reply),
          citesDocs: /SDD|Configuration|Logic|Crux/i.test(reply),
          substantial: reply.length >= 250
        },
        extra: { sheetHits }
      };
    });

    // U2: Real XLSX Deliverable Creation/Modification (Quick Chat, nemotron-3.5-lightning-free)
    await runScenario('U2', 'Real XLSX Modification Deliverable in Quick Chat (Nemotron text-only)', async () => {
      const xlsx = dlByName(/\.xlsx$/i);
      const logicDoc = dlByName(/Mapping_Logic\.docx$/i);
      const atts = [xlsx, logicDoc].filter(Boolean).map((p) => stageReadOnly(p, 'u2-xlsx-edit'));
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U2 XLSX Deliverable' });
      const outDir = store.getQuickChatOutputsDir(sess.id);
      const targetOut = path.join(outDir, 'RD_MH_Exact_Mapping_with_Summary.xlsx');
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: `Create an updated copy of RD_MH_Exact_Mapping.xlsx saved specifically to "${targetOut}" using the local Python document worker's xlsx-edit subcommand (do NOT modify M:\\Downloads). Preserve all original sheets and add a new sheet named "Executive Summary" with a table containing at least 3 Excel formula rows (using =COUNTA(...) referencing 'Exact Mapping'!A2:A228, 'Source Nodes'!A2:A273, and 'Linkage Rules'!A2:A33). Reopen and verify the saved workbook.`,
        attachments: atts,
        model: 'opencode/nemotron-3.5-lightning-free',
        mode: 'fast',
        effort: 'standard',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/nemotron-3.5-lightning-free', builder: 'opencode/nemotron-3.5-lightning-free', reviewer: 'opencode/nemotron-3.5-lightning-free' }
      });
      const reply = getLastReply(res);
      let fileCheck = { ok: false };
      if (fs.existsSync(targetOut)) {
        fileCheck = await docEngine.readXlsx(targetOut, { maxRows: 20 });
      }
      return {
        model: 'opencode/nemotron-3.5-lightning-free',
        mode: 'fast (quick)',
        agent: res?.executionPattern || '',
        reply,
        checks: {
          ok: Boolean(res.ok),
          outputExists: fs.existsSync(targetOut),
          reopensCleanly: Boolean(fileCheck.ok),
          hasSummarySheet: Boolean(fileCheck.sheetNames?.some((n) => /summary/i.test(n))),
          preservesOriginalSheets: Boolean(fileCheck.sheetNames?.length >= 7),
          hasFormulas: Number(fileCheck.formulaCount || 0) >= 2
        },
        extra: { outputPath: targetOut, sheetNames: fileCheck.sheetNames, formulaCount: fileCheck.formulaCount }
      };
    });

    // U3: Clarification /grill with Attached SDD & Config Guide (subq-savant-1.4-free)
    await runScenario('U3', 'Clarification /grill with real SDD + Config Guide (SubQ Savant)', async () => {
      const sdd = dlByName(/SDD\.docx$/i);
      const cfg = dlByName(/Configuration_Guide\.docx$/i);
      const atts = [sdd, cfg].filter(Boolean).map((p) => stageReadOnly(p, 'u3-grill'));
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U3 Grill SDD' });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        grillOnly: true,
        userPrompt: '/grill Based on the attached WFX-NetSuite SDD and Configuration Guide, ask me 4 clarifying questions before we finalize the rollout checklist.',
        attachments: atts,
        model: 'opencode/subq-savant-1.4-free',
        mode: 'fast',
        effort: 'quick',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/subq-savant-1.4-free', builder: 'opencode/subq-savant-1.4-free', reviewer: 'opencode/subq-savant-1.4-free' }
      });
      const reply = getLastReply(res);
      return {
        model: 'opencode/subq-savant-1.4-free',
        mode: 'grill',
        agent: res?.executionPattern || 'grill',
        reply,
        checks: {
          ok: Boolean(res.ok),
          asksQuestions: (reply.match(/\?/g) || []).length >= 3,
          groundedInDocs: /WFX|NetSuite|hierarchy|mapping|version|node/i.test(reply)
        }
      };
    });

    // U4: Multi-Turn Follow-Up Attachment Memory (NO re-attach! mimo-v2.6-flash-free)
    await runScenario('U4', 'Multi-Turn Follow-Up Attachment Memory without re-attaching (MiMo)', async () => {
      const xlsx = dlByName(/\.xlsx$/i);
      const pdf = dlByName(/\.pdf$/i);
      const atts = [xlsx, pdf].filter(Boolean).map((p) => stageReadOnly(p, 'u4-memory'));
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U4 Follow-Up Memory' });
      const t1 = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: 'Briefly list the names of the attached files and confirm you can read them.',
        attachments: atts,
        model: 'opencode/mimo-v2.6-flash-free',
        mode: 'fast',
        effort: 'quick',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/mimo-v2.6-flash-free', builder: 'opencode/mimo-v2.6-flash-free', reviewer: 'opencode/mimo-v2.6-flash-free' }
      });
      // Turn 2: NO attachments passed!
      const t2 = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: 'In the earlier Excel workbook, tell me what the "Field IDs" and "Integration Tests" sheets contain (row counts and headers).',
        attachments: [],
        model: 'opencode/mimo-v2.6-flash-free',
        mode: 'fast',
        effort: 'quick',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/mimo-v2.6-flash-free', builder: 'opencode/mimo-v2.6-flash-free', reviewer: 'opencode/mimo-v2.6-flash-free' }
      });
      const reply = getLastReply(t2);
      return {
        model: 'opencode/mimo-v2.6-flash-free',
        mode: 'fast (multi-turn memory)',
        agent: t2?.executionPattern || '',
        reply,
        checks: {
          turn1Ok: Boolean(t1.ok),
          turn2Ok: Boolean(t2.ok),
          recallsFieldIds: /Field IDs/i.test(reply) && /\b5\b/.test(reply),
          recallsIntegrationTests: /Integration Tests/i.test(reply) && /\b21\b/.test(reply)
        }
      };
    });

    // U5: Creative & Visual Critique on 2 Real User Screenshots (deepseek-v4.1-flash-free)
    await runScenario('U5', 'Creative & Visual Critique on 2 real UI screenshots (DeepSeek Vision)', async () => {
      const shots = findUserScreenshots();
      if (shots.length < 2) {
        return { model: 'opencode/deepseek-v4.1-flash-free', checks: { hasScreenshots: false }, reply: 'Skipped: fewer than 2 screenshots found.' };
      }
      const atts = shots.map((p) => stageReadOnly(p, 'u5-vision'));
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U5 Screenshot Critique' });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: 'Compare both attached UI screenshots visually as a UX/Creative reviewer: describe what is shown in Screenshot 1 vs Screenshot 2, and list 2 concrete UI/UX polish improvements.',
        attachments: atts,
        model: 'opencode/deepseek-v4.1-flash-free',
        mode: 'fast',
        effort: 'standard',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/deepseek-v4.1-flash-free', builder: 'opencode/deepseek-v4.1-flash-free', reviewer: 'opencode/deepseek-v4.1-flash-free' }
      });
      const reply = getLastReply(res);
      return {
        model: 'opencode/deepseek-v4.1-flash-free',
        mode: 'fast (vision)',
        agent: res?.executionPattern || '',
        reply,
        checks: {
          ok: Boolean(res.ok),
          comparesBoth: /screenshot\s*1|first|image\s*1/i.test(reply) && /screenshot\s*2|second|image\s*2/i.test(reply),
          noImageError: !/does not support image input/i.test(reply),
          substantial: reply.length >= 250
        }
      };
    });

    // U6: Project Coding + Spec Attachment in Plan & Build (isolated temp project, mixed free models)
    await runScenario('U6', 'Project Coding + Attached Spec in Plan & Build (Mixed Free Models)', async () => {
      const projDir = path.join(tmpDir, 'mini-app');
      fs.mkdirSync(projDir, { recursive: true });
      fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({ name: 'mini-app', scripts: { test: 'node test.js' } }, null, 2));
      fs.writeFileSync(path.join(projDir, 'calc.js'), 'function computeDiscount(price) { return price * 0.05; }\nmodule.exports = { computeDiscount };\n');
      fs.writeFileSync(path.join(projDir, 'test.js'), 'const assert = require("assert");\nconst { computeDiscount } = require("./calc");\nassert.strictEqual(computeDiscount(100), 15);\nconsole.log("TEST_OK");\n');
      const specFile = path.join(tmpDir, 'discount-spec.txt');
      fs.writeFileSync(specFile, 'BUSINESS RULE: VIP-2027 discount rate is strictly 15% (0.15) of price.');
      const atts = [stageReadOnly(specFile, 'u6-proj-spec')];

      const sess = await bridge.createSession({ directory: projDir, title: 'U6 Plan & Build Spec' });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: projDir,
        conversationKind: 'project',
        userPrompt: 'Plan and update calc.js to follow the exact discount rule specified in the attached discount-spec.txt and create a SHORT_NOTES.md file summarizing the rule, then make sure npm test passes.',
        attachments: atts,
        model: 'opencode/deepseek-v4.1-flash-free',
        mode: 'orchestrated',
        effort: 'standard',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: {
          planner: 'opencode/subq-savant-1.4-free',
          builder: 'opencode/deepseek-v4.1-flash-free',
          reviewer: 'opencode/mimo-v2.6-flash-free'
        }
      });
      const updated = fs.readFileSync(path.join(projDir, 'calc.js'), 'utf8');
      return {
        model: 'mixed (subq + deepseek + mimo)',
        mode: 'orchestrated (Plan & Build)',
        agent: res?.executionPattern || '',
        reply: getLastReply(res),
        checks: {
          ok: Boolean(res.ok),
          updatedRule: /0\.15/.test(updated),
          verificationPassed: Boolean(res?.verification?.ok)
        }
      };
    });

    // U7: Max Team · Standard in Quick Chat with Real M:\Downloads Docs (mixed free models)
    await runScenario('U7', 'Max Team · Standard in Quick Chat (PDF + DOCX + XLSX · Mixed Free)', async () => {
      const pdf = dlByName(/\.pdf$/i);
      const docx = dlByName(/SDD\.docx$/i);
      const xlsx = dlByName(/\.xlsx$/i);
      const atts = [pdf, docx, xlsx].filter(Boolean).map((p) => stageReadOnly(p, 'u7-maxteam'));
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U7 Max Team Audit' });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: 'Produce a concise executive readiness & risk brief combining the attached Crux Report PDF, SDD DOCX, and Exact Mapping XLSX. Cite exact filenames and call out the top 3 risks before go-live.',
        attachments: atts,
        model: 'opencode/deepseek-v4.1-flash-free',
        mode: 'council',
        effort: 'standard',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: {
          planner: 'opencode/subq-savant-1.4-free',
          builder: 'opencode/deepseek-v4.1-flash-free',
          reviewer: 'opencode/mimo-v2.6-flash-free',
          researcher: 'opencode/nemotron-3.5-lightning-free',
          visual: 'opencode/deepseek-v4.1-flash-free'
        }
      });
      const reply = getLastReply(res);
      return {
        model: 'mixed (max team)',
        mode: 'council (deep)',
        agent: res?.executionPattern || '',
        reply,
        checks: {
          ok: Boolean(res.ok),
          citesSources: /SDD|Crux|Exact.?Mapping/i.test(reply),
          hasRisks: /risk|gap|caveat|issue|blocker/i.test(reply),
          substantial: reply.length >= 250
        }
      };
    });

    // U8: Creative Strategy with Synthetic PPTX + Embedded-Image DOCX on Text-Only Model
    await runScenario('U8', 'Creative Strategy + PPTX & Embedded-Image DOCX on Text-Only Model (Nemotron)', async () => {
      const { pptxPath, docxPath } = buildSyntheticFixtures(tmpDir);
      const atts = [stageReadOnly(pptxPath, 'u8-creative'), stageReadOnly(docxPath, 'u8-creative')];
      const sess = await bridge.createSession({ directory: store.getQuickChatsDir(), title: 'U8 Creative PPTX+DOCX' });
      const res = await orchestrator.runTask({
        sessionID: sess.id,
        projectDir: store.getQuickChatsDir(),
        conversationKind: 'quick',
        userPrompt: 'As a creative director, propose 2 LinkedIn launch post concepts combining the attached Aurora deck (including speaker notes) and the Campaign Visual Spec DOCX (including the TAGLINE-KEY stamped in the embedded image).',
        attachments: atts,
        model: 'opencode/nemotron-3.5-lightning-free',
        mode: 'fast',
        effort: 'standard',
        autoFailover: true,
        allowPaidModels: false,
        networkPreference: 'online',
        customAgents: DEFAULT_AGENTS,
        orchestrationModels: { planner: 'opencode/nemotron-3.5-lightning-free', builder: 'opencode/nemotron-3.5-lightning-free', reviewer: 'opencode/nemotron-3.5-lightning-free' }
      });
      const reply = getLastReply(res);
      return {
        model: 'opencode/nemotron-3.5-lightning-free',
        mode: 'fast (creative + OCR)',
        agent: res?.executionPattern || '',
        reply,
        checks: {
          ok: Boolean(res.ok),
          hasSlideContent: /Aurora|Apparel/i.test(reply),
          hasSpeakerNote: /Q1\s*2027/i.test(reply),
          hasEmbeddedDocxOcr: /BOLD.?2027/i.test(reply),
          noImageError: !/does not support image input/i.test(reply)
        }
      };
    });

    // Verify M:\Downloads is 100% UNMODIFIED
    const dlAfter = getDownloadsSnapshot();
    const downloadsUntouched = dlBefore.files.every((f) => dlAfter.hashes[f] === dlBefore.hashes[f]);
    console.log(`\n[SAFETY] M:\\Downloads untouched: ${downloadsUntouched ? 'YES (SHA-256 identical)' : 'NO — VIOLATION!'}`);

    const outPath = path.join(appRoot, 'docs', 'quality', 'universal-attachment-matrix-results.json');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    let mergedResults = results;
    if (onlySet && fs.existsSync(outPath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(outPath, 'utf8'));
        const byId = new Map((existing.results || []).map((r) => [r.id, r]));
        for (const r of results) byId.set(r.id, r);
        mergedResults = Array.from(byId.values()).sort((a, b) => String(a.id).localeCompare(String(b.id)));
      } catch {}
    }
    const passed = mergedResults.filter((r) => r.verdict === 'PASS').length;
    fs.writeFileSync(
      outPath,
      JSON.stringify(
        {
          timestamp: new Date().toISOString(),
          allowPaidModels: false,
          downloadsUntouched,
          downloadsFiles: dlBefore.files,
          summary: {
            total: mergedResults.length,
            passed,
            failed: mergedResults.length - passed
          },
          results: mergedResults
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
    console.log(`\n[UNIVERSAL MATRIX SUMMARY] saved=${outPath} passed=${passed}/${mergedResults.length}`);
    if (!downloadsUntouched || passed < mergedResults.length) process.exitCode = 1;
  } finally {
    try { bridge.stop(); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    for (const sd of stagedSessionDirs) {
      try { fs.rmSync(sd, { recursive: true, force: true }); } catch {}
    }
    try {
      if (prevTelemetry !== null) fs.writeFileSync(telemetryPath, prevTelemetry, 'utf8');
      if (prevOrch !== null) fs.writeFileSync(orchPath, prevOrch, 'utf8');
      if (prevState !== null) fs.writeFileSync(statePath, prevState, 'utf8');
    } catch {}
  }
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
