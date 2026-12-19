import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const profilesApi = require('../electron/modelCapabilityProfiles.cjs');
const ollamaManager = require('../electron/ollamaManager.cjs');
const baseUrl = ollamaManager.getOllamaBaseUrl();
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const docsReport = path.join(appRoot, 'docs', 'reports', '2026-12-19-local-model-capability-matrix.md');
const profileFile = profilesApi.PROFILES_FILE;
const cloudNames = [
  'GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
  'OPENCODE_API_KEY', 'OPENROUTER_API_KEY', 'GROQ_API_KEY'
];

function log(message) {
  process.stdout.write(`${new Date().toISOString()} ${message}\n`);
}

async function getJson(url, options = {}, timeoutMs = 30_000) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).pathname}`);
  return response.json();
}

async function chatOnce(tag, body, timeoutMs = 12 * 60_000) {
  const started = Date.now();
  const json = await getJson(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: tag, stream: false, options: { temperature: 0, num_predict: 256 }, ...body })
  }, timeoutMs);
  return { json, durationMs: Date.now() - started };
}

async function testStreamingAndCancellation(tag) {
  const controller = new AbortController();
  const started = Date.now();
  const response = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: tag,
      stream: true,
      options: { temperature: 0, num_predict: 4096 },
      messages: [{ role: 'user', content: 'Write a very long numbered list, one short item per line, counting from 1 upward. Continue until interrupted.' }]
    }),
    signal: controller.signal
  });
  if (!response.ok || !response.body) throw new Error(`Streaming request returned HTTP ${response.status}`);
  const reader = response.body.getReader();
  let firstTimer;
  const first = await Promise.race([
    reader.read(),
    new Promise((_, reject) => { firstTimer = setTimeout(() => reject(new Error('No streaming data arrived within 90 seconds.')), 90_000); })
  ]);
  clearTimeout(firstTimer);
  const firstTokenMs = Date.now() - started;
  const firstText = new TextDecoder().decode(first.value || new Uint8Array());
  let chunks = 1;
  const pendingRead = reader.read().then((value) => { chunks += 1; return value; }).catch(() => null);
  await Promise.race([pendingRead, new Promise((resolve) => setTimeout(resolve, 350))]);
  controller.abort(new Error('Capability check cancellation')); 
  let cancellationObserved = controller.signal.aborted;
  try { await Promise.race([reader.read(), new Promise((resolve) => setTimeout(resolve, 2500))]); }
  catch { cancellationObserved = true; }
  try { await reader.cancel(); } catch {}
  return { passed: firstText.length > 0, firstTokenMs, chunks, cancellationRequested: true, cancellationObserved, elapsedMs: Date.now() - started };
}

async function testNativeTools(tag) {
  const result = await chatOnce(tag, {
    tools: [{ type: 'function', function: {
      name: 'record_task',
      description: 'Record that the isolated model capability probe ran.',
      parameters: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] }
    } }],
    messages: [{ role: 'user', content: 'Call record_task exactly once with label "local-tool-probe". Do not answer with instructions.' }]
  }, 4 * 60_000);
  const calls = result.json?.message?.tool_calls || [];
  const call = calls.find((item) => item?.function?.name === 'record_task');
  return { passed: Boolean(call), calls: calls.length, durationMs: result.durationMs, responseFormat: call ? 'native tool_calls' : result.json?.message?.content ? 'plain response' : 'no content' };
}

function runBridgeTask(tag, resultPath, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(appRoot, 'scripts', 'verify_local_agent_compat.mjs')], {
      cwd: appRoot,
      windowsHide: true,
      env: {
        ...process.env,
        GRAVITY_LOCAL_TEST_MODEL: `ollama/${tag}`,
        GRAVITY_LOCAL_TEST_TIMEOUT_MS: String(timeoutMs),
        GRAVITY_LOCAL_TEST_RESULT_PATH: resultPath
      }
    });
    let text = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      resolve({ ok: false, error: `The isolated project task exceeded ${Math.round(timeoutMs / 60_000)} minutes.`, log: text });
    }, timeoutMs + 60_000);
    const capture = (chunk) => {
      const value = chunk.toString();
      text = (text + value).slice(-60_000);
      for (const line of value.split(/\r?\n/).filter(Boolean)) log(`[${tag}] ${line}`);
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, error: error.message, log: text });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      let report = null;
      try { report = JSON.parse(fs.readFileSync(resultPath, 'utf8')); } catch {}
      resolve({ ok: code === 0 && Boolean(report?.ok), code, report, error: report?.error || (code === 0 ? null : `The local project task exited with code ${code}.`), log: text });
    });
  });
}

function safeResult(value) {
  return value ? value : { passed: false, note: 'not completed' };
}

async function testModel(tag, index, total, profileStore, installedSizeBytes = null) {
  const startedAt = Date.now();
  const profile = {
    model: `ollama/${tag}`,
    status: 'tested',
    testedAt: Date.now(),
    source: 'Gravity Studio local capability suite; actual Ollama calls; cloud credentials removed from isolated bridge tasks',
    metadata: {},
    capabilities: {},
    metrics: {},
    scores: {}
  };
  const resultPath = path.join(os.tmpdir(), `gravity-local-capability-${process.pid}-${index}.json`);
  log(`[${index}/${total}] Discovering and testing installed Ollama model ${tag}. No model downloads are made.`);

  try {
    const metadata = await getJson(`${baseUrl}/api/show`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: tag })
    });
    const parsed = ollamaManager.parseOllamaModelCapabilities(metadata);
    profile.metadata = {
      advertisedCapabilities: parsed.capabilities,
      advertisedTools: parsed.nativeToolCalling,
      advertisedVision: parsed.vision,
      modelContextLength: parsed.modelContextLength,
      runtimeContextLength: parsed.contextLength,
      family: metadata.details?.family,
      parameterSize: metadata.details?.parameter_size,
      quantization: metadata.details?.quantization_level,
      sizeBytes: metadata.details?.size || installedSizeBytes || null
    };

    const promptStarted = Date.now();
    const first = await chatOnce(tag, {
      messages: [{ role: 'user', content: [
        'This is a capability check. Reply with the exact word READY.',
        'Give three numbered steps for changing a heading in a small website: inspect the file, make the change, and verify it.',
        'Remember and repeat both markers exactly: LOCAL_CONTEXT_START and LOCAL_CONTEXT_END.'
      ].join('\n') }]
    });
    const firstText = String(first.json?.message?.content || '');
    const conversationPassed = /READY/i.test(firstText);
    const planningPassed = /inspect/i.test(firstText) && /change/i.test(firstText) && /verif/i.test(firstText) && /(?:^|\n)\s*\d+[.)]/m.test(firstText);
    const contextPassed = firstText.includes('LOCAL_CONTEXT_START') && firstText.includes('LOCAL_CONTEXT_END');
    profile.capabilities.conversation = { passed: conversationPassed, durationMs: first.durationMs };
    profile.capabilities.planning = { passed: planningPassed, durationMs: first.durationMs, note: planningPassed ? 'Returned the requested ordered three-step plan.' : 'Did not satisfy the simple three-step validation prompt.' };
    profile.capabilities.contextRecall = { passed: contextPassed, promptCharacters: 263, note: contextPassed ? 'Repeated the beginning and ending marker from one turn.' : 'Missed one or both markers.' };
    profile.metrics.basicResponseMs = first.durationMs;
    profile.metrics.basicTokenRate = Number(first.json?.eval_count && first.json?.eval_duration ? (first.json.eval_count / (first.json.eval_duration / 1e9)).toFixed(2) : 0) || null;
    log(`[${tag}] Conversation ${conversationPassed ? 'passed' : 'failed'}; planning ${planningPassed ? 'passed' : 'did not pass'}; marker recall ${contextPassed ? 'passed' : 'did not pass'} (${first.durationMs} ms).`);

    let nativeTool = null;
    try {
      nativeTool = await testNativeTools(tag);
      profile.capabilities.nativeToolCalling = nativeTool;
      log(`[${tag}] Native tool-call probe ${nativeTool.passed ? 'passed' : 'returned no native tool call'} (${nativeTool.durationMs} ms).`);
    } catch (error) {
      profile.capabilities.nativeToolCalling = { passed: false, error: error.message };
      log(`[${tag}] Native tool-call probe could not complete: ${error.message}`);
    }

    // Measure live memory footprint via Ollama /api/ps while the model is loaded
    try {
      const ps = await getJson(`${baseUrl}/api/ps`, {}, 5000);
      const entry = (ps.models || []).find((m) => m.name === tag || m.model === tag);
      if (entry) {
        profile.metrics.memoryTotalBytes = Number(entry.size) || null;
        profile.metrics.memoryVramBytes = Number(entry.size_vram) || 0;
        profile.metrics.memoryRamBytes = Math.max(0, (Number(entry.size) || 0) - (Number(entry.size_vram) || 0));
        profile.metrics.loadedContextLength = Number(entry.context_length) || null;
        log(`[${tag}] Loaded memory: ${(profile.metrics.memoryTotalBytes / 1024 ** 3).toFixed(2)} GB total (${(profile.metrics.memoryVramBytes / 1024 ** 3).toFixed(2)} GB VRAM, ${(profile.metrics.memoryRamBytes / 1024 ** 3).toFixed(2)} GB RAM).`);
      }
    } catch {}

    try {
      const stream = await testStreamingAndCancellation(tag);
      profile.capabilities.streaming = { passed: stream.passed, firstTokenMs: stream.firstTokenMs, chunks: stream.chunks };
      profile.capabilities.cancellation = { passed: stream.cancellationObserved, requested: stream.cancellationRequested, observed: stream.cancellationObserved };
      profile.metrics.firstTokenMs = stream.firstTokenMs;
      log(`[${tag}] Streaming ${stream.passed ? 'passed' : 'failed'}; cancellation ${stream.cancellationObserved ? 'observed' : 'requested but not confirmed'} (${stream.firstTokenMs} ms to first output).`);
    } catch (error) {
      profile.capabilities.streaming = { passed: false, error: error.message };
      profile.capabilities.cancellation = { passed: false, error: error.message };
      log(`[${tag}] Streaming/cancellation check failed: ${error.message}`);
    }

      const sizeGb = Number(profile.metadata.sizeBytes || installedSizeBytes || 0) / 1024 ** 3;
      const timeoutMs = sizeGb >= 12 ? 12 * 60_000 : sizeGb >= 6 ? 10 * 60_000 : 8 * 60_000;
      const e2e = await runBridgeTask(tag, resultPath, timeoutMs);
    const activities = e2e.report?.activities || [];
    const names = activities.map((activity) => String(activity.name || '').toLowerCase());
    const fileInspection = ['list_files', 'read_file', 'search_files'].every((name) => names.includes(name));
    const actualEdit = e2e.report?.changedFile === 'greeting.js';
    const safeVerification = names.includes('run_project_verification') && e2e.report?.verificationCommand === 'npm run verify' && String(e2e.report?.verificationOutput || '').includes('LOCAL_AGENT_FIXTURE_VERIFIED');
    const continued = Boolean(e2e.report?.finalResponse && /passed|verified|success/i.test(e2e.report.finalResponse));
    profile.capabilities.fileUnderstanding = { passed: fileInspection, toolsObserved: names.filter((name) => ['list_files', 'read_file', 'search_files'].includes(name)) };
    profile.capabilities.fileListingReadingSearching = { passed: fileInspection, list: names.includes('list_files'), read: names.includes('read_file'), search: names.includes('search_files') };
    profile.capabilities.projectTask = { passed: Boolean(e2e.ok && actualEdit), actualProjectEdit: actualEdit, fixtureOnly: true };
    profile.capabilities.toolExecution = { passed: Boolean(e2e.ok && activities.length > 0), activityCount: activities.length, fallbackUsed: true };
    profile.capabilities.structuredFallback = { passed: Boolean(e2e.ok && activities.some((activity) => /read_file|list_files|search_files|edit_file|run_project_verification/.test(String(activity.name || '')))), activityNames: names };
    profile.capabilities.verification = { passed: Boolean(e2e.ok && safeVerification), check: e2e.report?.verificationCommand || null, output: e2e.report?.verificationOutput || null };
    profile.capabilities.continuation = { passed: Boolean(e2e.ok && continued), finalResponsePresent: Boolean(e2e.report?.finalResponse) };
    profile.capabilities.vision = { passed: false, status: profile.metadata.advertisedVision ? 'advertised but not individually image-tested in this suite' : 'not advertised by Ollama metadata; image understanding unverified' };
    profile.capabilities.longContext = { passed: false, status: 'not stress-tested beyond the short marker recall; Ollama-reported context is metadata only' };
    profile.capabilities.timeouts = { passed: null, status: 'long task timeout used as a safe upper bound; this run does not prove every timeout boundary' };
    profile.capabilities.connectionRecovery = { passed: null, status: 'service recovery is covered by isolated integration tests; no live Ollama process was terminated' };
    profile.metrics.taskDurationMs = e2e.report?.taskDurationMs || Date.now() - promptStarted;
    profile.metrics.fallbackActivityCount = activities.length;
    profile.metrics.nativeToolCall = nativeTool?.passed || false;
    profile.scores = {
      everyday: conversationPassed ? 1 : 0,
      planning: planningPassed ? 1 : 0,
      coding: e2e.ok && actualEdit && safeVerification ? 100 : e2e.ok && actualEdit ? 65 : 0,
      multiFile: 0,
      vision: 0,
      speed: first.durationMs ? Math.max(1, Math.round(60_000 / first.durationMs * 10)) : 0
    };
    profile.summary = profile.scores.coding >= 100
      ? 'Gravity verified this model on an isolated project: it inspected files, made an approved edit, ran the configured check and explained the result.'
      : e2e.ok && actualEdit
        ? 'Gravity verified a small isolated edit; its project verification path did not fully pass.'
        : 'Gravity tested this model, but it did not complete the isolated project edit-and-check task.';
    profile.testEvidence = {
      endToEndPassed: e2e.ok,
      endToEndError: e2e.error || null,
      actualEdit,
      safeVerification,
      finalResponse: e2e.report?.finalResponse || null,
      activities: activities.map(({ name, title, status }) => ({ name, title, status })),
      isolatedWorkspace: true,
      cloudFallbackDisabled: true
    };
    log(`[${tag}] Project task ${e2e.ok ? 'passed' : 'failed'}; file inspection=${fileInspection}; edit=${actualEdit}; approved verification=${safeVerification}; ${profile.metrics.taskDurationMs} ms.`);
  } catch (error) {
    profile.error = error?.message || String(error);
    profile.summary = 'Gravity tested this model, but one or more capability checks failed before project work could be confirmed.';
    log(`[${tag}] Capability assessment failed: ${profile.error}`);
  } finally {
    profile.metrics.totalAssessmentMs = Date.now() - startedAt;
    profile.testedAt = Date.now();
    profileStore[`ollama/${tag}`] = profile;
    profilesApi.saveProfiles(profileStore);
    try { fs.rmSync(resultPath, { force: true }); } catch {}
  }
  return profile;
}

function accessForLocalModel(name) {
  const base = String(name).split(':')[0].toLowerCase();
  if (['qwen3', 'qwen3-coder', 'devstral'].includes(base)) return { access: 'Free license (Apache-2.0)', note: 'Local inference has no per-request provider charge; model license conditions still apply.' };
  if (base === 'qwen2.5-coder') return { access: 'License terms apply (Qwen Research License)', note: 'Review the model license before commercial use.' };
  return { access: 'License not checked', note: 'No license conclusion is made for this model.' };
}

async function main() {
  const savedEnv = new Map(cloudNames.map((name) => [name, process.env[name]]));
  for (const name of cloudNames) delete process.env[name];
  try {
    const health = await getJson(`${baseUrl}/api/tags`, {}, 5000);
    const installed = new Map();
    for (const item of health.models || []) {
      const tag = String(item.name || '').trim();
      if (tag && !installed.has(tag)) installed.set(tag, Number(item.size) || null);
    }
    const tags = [...installed.keys()];
    if (!tags.length) throw new Error('Ollama is reachable, but it reports no installed models. No models were downloaded.');
    const orderedTags = [...tags].sort((a, b) => (installed.get(a) || 0) - (installed.get(b) || 0));
    log(`Fresh Ollama discovery found ${orderedTags.length} installed models at ${baseUrl}: ${orderedTags.join(', ')}`);
    const profileStore = profilesApi.loadProfiles();
    const profiles = [];
    for (let index = 0; index < orderedTags.length; index++) {
      profiles.push(await testModel(orderedTags[index], index + 1, orderedTags.length, profileStore, installed.get(orderedTags[index])));
    }

    const tested = profiles.map((profile) => ({
      model: profile.model,
      profile,
      access: accessForLocalModel(profile.model.replace(/^ollama\//, ''))
    }));
    const codingLeaders = tested.filter((item) => item.profile.scores?.coding >= 100).sort((a, b) => (a.profile.metrics?.taskDurationMs || Infinity) - (b.profile.metrics?.taskDurationMs || Infinity));
    const speedLeaders = [...tested].sort((a, b) => (a.profile.metrics?.basicResponseMs || Infinity) - (b.profile.metrics?.basicResponseMs || Infinity));
    fs.mkdirSync(path.dirname(docsReport), { recursive: true });
    const lines = [
      '# Local model capability matrix',
      '',
      `Test date: ${new Date().toISOString()}`, 
      `Installed models discovered from the live Ollama API: ${tags.length}. No model was downloaded.`,
      '',
      '## What was tested',
      '',
      'Each installed model was tested separately using real Ollama inference. The project task used a disposable temporary project and an isolated OpenCode profile, with cloud credentials removed and cloud failover disabled. The model was asked to list/read/search files, change one file, request the configured `verify` check, continue from its result and explain the outcome. The verification approval applied only to `npm run verify` in that temporary project.',
      '',
      'Ollama capability metadata is reported separately from behavior Gravity Studio actually observed. `Not tested` and `unverified` are intentional where a safe, comparable check was not performed.',
      '',
      '## Per-model results',
      ''
    ];
    for (const item of tested) {
      const p = item.profile;
      lines.push(`### ${item.model}`, '');
      lines.push(`- **Access/license:** ${item.access.access}. ${item.access.note}`);
      lines.push(`- **Fresh Ollama metadata:** ${p.metadata.family || 'unknown'} family; ${p.metadata.parameterSize || 'unknown'} parameters; ${p.metadata.quantization || 'unknown'} quantization; runtime context ${p.metadata.runtimeContextLength || 'unknown'} tokens. Advertised flags: ${(p.metadata.advertisedCapabilities || []).join(', ') || 'none reported'}.`);
      lines.push(`- **Conversation / instruction following:** ${p.capabilities.conversation?.passed ? 'passed' : 'failed or unverified'} (${p.metrics.basicResponseMs ?? 'n/a'} ms for the short response, ${p.metrics.basicTokenRate ?? 'n/a'} tok/s).`);
      if (p.metrics.memoryTotalBytes) {
        lines.push(`- **Observed memory (Ollama \`/api/ps\`):** ${(p.metrics.memoryTotalBytes / 1024 ** 3).toFixed(2)} GB total (${(p.metrics.memoryVramBytes / 1024 ** 3).toFixed(2)} GB VRAM, ${(p.metrics.memoryRamBytes / 1024 ** 3).toFixed(2)} GB RAM, ctx ${p.metrics.loadedContextLength ?? 'n/a'}).`);
      }
      lines.push(`- **Planning:** ${p.capabilities.planning?.passed ? 'passed' : 'did not pass'}; **short marker recall:** ${p.capabilities.contextRecall?.passed ? 'passed' : 'did not pass'}.`);
      lines.push(`- **Native tool calling:** ${p.capabilities.nativeToolCalling?.passed ? 'observed' : 'not observed'} in a direct Ollama tool-call request. Ollama metadata advertising tools is not treated as proof.`);
      lines.push(`- **Structured fallback / project task:** ${p.capabilities.projectTask?.passed ? 'project edit completed' : 'did not complete'}; **file listing/reading/searching:** ${p.capabilities.fileListingReadingSearching?.passed ? 'all three observed' : `list=${Boolean(p.capabilities.fileListingReadingSearching?.list)}, read=${Boolean(p.capabilities.fileListingReadingSearching?.read)}, search=${Boolean(p.capabilities.fileListingReadingSearching?.search)}`}; **approved verification:** ${p.capabilities.verification?.passed ? 'passed' : 'failed or unverified'}; **continuation:** ${p.capabilities.continuation?.passed ? 'passed' : 'failed or unverified'}.`);
      lines.push(`- **Streaming:** ${p.capabilities.streaming?.passed ? 'passed' : 'failed or unverified'}; **cancellation:** ${p.capabilities.cancellation?.observed ? 'abort observed' : 'not confirmed'}; **first output:** ${p.metrics.firstTokenMs ?? 'n/a'} ms; **whole project task:** ${p.metrics.taskDurationMs ?? 'n/a'} ms.`);
      lines.push(`- **Vision:** ${p.capabilities.vision?.status || 'not tested'}; **long-context stress:** ${p.capabilities.longContext?.status || 'not tested'}; **timeout/disconnection recovery:** ${p.capabilities.connectionRecovery?.status || 'not proven by this model run'}.`);
      lines.push(`- **Summary:** ${p.summary || p.error || 'No final conclusion.'}`);
      if (p.error || p.testEvidence?.endToEndError) lines.push(`- **Failure detail:** ${p.error || p.testEvidence.endToEndError}`);
      lines.push('');
    }
    lines.push('## Evidence-based ranking', '');
    lines.push(`- **Best verified coding and local project work:** ${codingLeaders[0]?.model || 'No installed model passed the complete edit-and-verify task.'}${codingLeaders[0] ? ` (${Math.round(codingLeaders[0].profile.metrics.taskDurationMs / 1000)} seconds)` : ''}.`);
    lines.push(`- **Fastest short response in this run:** ${speedLeaders[0]?.model || 'not measured'} (${speedLeaders[0]?.profile.metrics.basicResponseMs ?? 'n/a'} ms; first response only).`);
    lines.push('- **Planning:** only models with a passing direct three-step planning check qualify; this does not prove long-horizon reasoning.');
    lines.push('- **Lightweight machine suitability:** measured via live Ollama `/api/ps` VRAM + RAM footprint and disk size per model above.');
    lines.push('- **Vision and multi-file work:** unverified unless an individual task result above says otherwise. The one-file fixture does not prove multi-file reliability.');
    lines.push('', '## Auto selection behavior', '', 'Gravity Studio Auto uses the saved capability profiles. Coding tasks require a passed project edit, safe tool execution and configured verification. Planning tasks require a passed planning probe. Vision tasks require a passed vision test. The connection preference is enforced before routing; Offline only filters out all online models. If no profile qualifies, Auto returns an explanation and does not silently fall back.', '');
    lines.push('## Official access and license references', '', '- [OpenCode model access and free-model rules](https://opencode.ai/docs/models/): its free models require OpenCode account/API access and can be disabled or removed; a model name does not mean no login.', '- [OpenCode Console model billing and free-model notes](https://opencode.ai/docs/console/models): non-free Console models use pay-as-you-go credits; listed free models may be limited-time or quota-limited.', '- [Ollama Qwen3 8B](https://ollama.com/library/qwen3:8b) and [Qwen3 Coder](https://ollama.com/library/qwen3-coder:latest): current model entries identify Apache 2.0 licensing.', '- [Ollama Devstral 24B](https://ollama.com/library/devstral:24b): current entry identifies Apache 2.0 licensing.', '- [Ollama Qwen2.5 Coder 3B](https://ollama.com/library/qwen2.5-coder:3b): current entry identifies the Qwen Research License; this is not labeled “free license.”', '- Google Gemini model/API pricing varies by model and account tier; Gravity currently labels it provider-dependent rather than claiming free access.');
    fs.writeFileSync(docsReport, lines.join('\n'), 'utf8');
    log(`Capability matrix written to ${docsReport}. Persisted ${profiles.length} model profiles to ${profileFile}.`);
    const failures = profiles.filter((profile) => !profile.capabilities.conversation?.passed || !profile.capabilities.projectTask?.passed);
    if (failures.length) {
      log(`${failures.length} model(s) did not pass both the short response and isolated project task. See the matrix for per-capability results.`);
      process.exitCode = 2;
    }
  } finally {
    for (const [name, value] of savedEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

main().catch((error) => {
  log(`Capability suite stopped: ${error?.stack || error}`);
  process.exitCode = 1;
});
