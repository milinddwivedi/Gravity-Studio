const { spawn, execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const APP_ROOT = path.resolve(__dirname, '..');
const RUNTIME_DIR = path.join(APP_ROOT, '.gravity-runtime');
const VENV_DIR = path.join(RUNTIME_DIR, 'doc-venv');
const REQUIREMENTS_FILE = path.join(__dirname, 'doc-runtime-requirements.txt');
const WORKER_SCRIPT = path.join(__dirname, 'docWorker.py');

const activeOcrJobs = new Map();
let cachedHealth = null;
let setupInFlight = null;

function getVenvPythonPath() {
  if (process.platform === 'win32') {
    return path.join(VENV_DIR, 'Scripts', 'python.exe');
  }
  return path.join(VENV_DIR, 'bin', 'python');
}

function runWorkerCommand(args, { jobId = null, onProgress = null, timeoutMs = 180000 } = {}) {
  const pythonPath = getVenvPythonPath();
  if (!fs.existsSync(pythonPath)) {
    return Promise.resolve({
      ok: false,
      runtimeMissing: true,
      error: 'Local document/OCR runtime is not set up yet. Click "Set Up Local OCR Engine" to install it privately inside .gravity-runtime/doc-venv.'
    });
  }

  return new Promise((resolve) => {
    const child = spawn(pythonPath, [WORKER_SCRIPT, ...args], {
      cwd: APP_ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1'
      }
    });

    const jobState = { child, cancelled: false };
    if (jobId) activeOcrJobs.set(jobId, jobState);

    let buffer = '';
    let stderr = '';
    let finalResult = null;
    let settled = false;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (jobId) activeOcrJobs.delete(jobId);
      resolve(payload);
    };

    const timer = setTimeout(() => {
      killChildTree(child);
      finish({ ok: false, error: `Document worker timed out after ${Math.round(timeoutMs / 1000)}s.` });
    }, timeoutMs);

    const handleLine = (line) => {
      const trimmed = String(line || '').trim();
      if (!trimmed) return;
      try {
        const evt = JSON.parse(trimmed);
        if (evt.type === 'progress' && typeof onProgress === 'function') {
          onProgress({ jobId, ...evt });
        } else if (evt.type === 'result') {
          finalResult = evt;
        }
      } catch {
        // Ignore stray non-JSON library banner lines
      }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const l of lines) handleLine(l);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (err) => {
      finish({ ok: false, error: err?.message || 'Failed to launch local document worker.' });
    });
    child.on('close', (code) => {
      if (buffer) handleLine(buffer);
      if (jobState.cancelled) {
        finish({ ok: false, cancelled: true, error: 'Cancelled by user.' });
        return;
      }
      if (finalResult) {
        finish(finalResult);
        return;
      }
      finish({
        ok: false,
        error: stderr.trim() || `Local document worker exited with code ${code}.`
      });
    });
  });
}

function killChildTree(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore'
      });
      return;
    } catch {}
  }
  try {
    child.kill('SIGTERM');
  } catch {}
}

function cancelOcr(jobId) {
  const cleanId = String(jobId || '').trim();
  if (!cleanId) return { ok: false, cancelled: false };
  const entry = activeOcrJobs.get(cleanId);
  if (!entry) return { ok: false, cancelled: false };
  entry.cancelled = true;
  killChildTree(entry.child);
  activeOcrJobs.delete(cleanId);
  return { ok: true, cancelled: true, jobId: cleanId };
}

function invalidateDocRuntimeCache() {
  cachedHealth = null;
}

async function getDocRuntimeStatus({ force = false } = {}) {
  if (!force && cachedHealth && Date.now() - cachedHealth.checkedAt < 60_000) {
    return cachedHealth.value;
  }
  const pythonPath = getVenvPythonPath();
  const installing = Boolean(setupInFlight);
  if (!fs.existsSync(pythonPath)) {
    const value = {
      ready: false,
      installing,
      venvPath: VENV_DIR,
      pythonPath,
      packages: {},
      missingPackages: ['doc-venv not created yet'],
      error: 'Local OCR & Document engine is not installed yet.'
    };
    cachedHealth = { checkedAt: Date.now(), value };
    return value;
  }
  const res = await runWorkerCommand(['health'], { timeoutMs: 25000 });
  const value = {
    ready: Boolean(res.ok),
    installing,
    venvPath: VENV_DIR,
    pythonPath,
    pythonVersion: res.python || '',
    packages: res.packages || {},
    missingPackages: res.missingPackages || [],
    error: res.ok ? '' : (res.error || 'One or more document/OCR packages are missing.')
  };
  cachedHealth = { checkedAt: Date.now(), value };
  return value;
}

function hasCommand(cmd) {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

function spawnTracked(cmd, args, onLine, timeoutMs = 300000) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: APP_ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    let settled = false;
    const done = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      killChildTree(child);
      done({ ok: false, error: `Command timed out: ${cmd}` });
    }, timeoutMs);
    const onData = (chunk) => {
      const txt = chunk.toString('utf8');
      output += txt;
      if (output.length > 8000) output = output.slice(-8000);
      if (typeof onLine === 'function') {
        const last = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop();
        if (last) onLine(last);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => done({ ok: false, error: err?.message || String(err) }));
    child.on('close', (code) => done({ ok: code === 0, code, output }));
  });
}

async function setupDocRuntime(onProgress) {
  if (setupInFlight) return setupInFlight;
  setupInFlight = (async () => {
    const emitProg = (percent, message) => {
      if (typeof onProgress === 'function') {
        onProgress({ stage: 'setup', percent, message });
      }
    };
    try {
      fs.mkdirSync(RUNTIME_DIR, { recursive: true });
      const useUv = hasCommand('uv');
      emitProg(10, useUv ? 'Creating private Python runtime with uv...' : 'Creating private Python virtual environment...');

      const pyPath = getVenvPythonPath();
      if (!fs.existsSync(pyPath)) {
        const venvRes = useUv
          ? await spawnTracked('uv', ['venv', VENV_DIR, '--python', '3.13'], (l) => emitProg(20, l))
          : await spawnTracked('python', ['-m', 'venv', VENV_DIR], (l) => emitProg(20, l));
        if (!venvRes.ok) {
          return { ok: false, error: venvRes.error || venvRes.output || 'Failed to create virtual environment.' };
        }
      }

      emitProg(35, 'Installing offline OCR & document packages (project-local only)...');
      const installRes = useUv
        ? await spawnTracked(
            'uv',
            ['pip', 'install', '--python', pyPath, '-r', REQUIREMENTS_FILE],
            (l) => emitProg(65, l.slice(0, 120)),
            420000
          )
        : await spawnTracked(
            pyPath,
            ['-m', 'pip', 'install', '-r', REQUIREMENTS_FILE],
            (l) => emitProg(65, l.slice(0, 120)),
            480000
          );
      if (!installRes.ok) {
        return { ok: false, error: installRes.error || installRes.output || 'Failed to install OCR/document packages.' };
      }

      invalidateDocRuntimeCache();
      emitProg(92, 'Verifying installed OCR & document packages...');
      const status = { ...(await getDocRuntimeStatus({ force: true })), installing: false };
      cachedHealth = { checkedAt: Date.now(), value: status };
      emitProg(100, status.ready ? 'Local OCR & Document engine is ready.' : 'Setup finished with missing packages.');
      return { ok: status.ready, status };
    } finally {
      setupInFlight = null;
    }
  })();
  return setupInFlight;
}

function withTempSpec(specObj, fn) {
  const specPath = path.join(os.tmpdir(), `gravity-doc-spec-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`);
  fs.writeFileSync(specPath, JSON.stringify(specObj, null, 2), 'utf8');
  return Promise.resolve()
    .then(() => fn(specPath))
    .finally(() => {
      try { fs.unlinkSync(specPath); } catch {}
    });
}

async function runOcr({
  jobId = null,
  inputPath,
  exportTextPath = '',
  exportSearchablePdfPath = '',
  dpi = 200,
  lowConfidenceThreshold = 0.72,
  onProgress = null
}) {
  const id = jobId || `ocr-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const args = [
    'ocr',
    '--input', String(inputPath),
    '--dpi', String(dpi),
    '--low-confidence-threshold', String(lowConfidenceThreshold)
  ];
  if (exportTextPath) args.push('--export-text', String(exportTextPath));
  if (exportSearchablePdfPath) args.push('--export-pdf', String(exportSearchablePdfPath));
  const res = await runWorkerCommand(args, { jobId: id, onProgress, timeoutMs: 300000 });
  return { jobId: id, ...res };
}

function extractPdfText(inputPath) {
  return runWorkerCommand(['pdf-extract', '--input', String(inputPath)], { timeoutMs: 60000 });
}

function inspectPdfDeep(inputPath, { maxVisualPages = 4, dpi = 150, ocrVisual = true } = {}) {
  return runWorkerCommand(
    [
      'pdf-inspect',
      '--input', String(inputPath),
      '--max-visual-pages', String(maxVisualPages),
      '--dpi', String(dpi),
      '--ocr-visual', ocrVisual ? '1' : '0'
    ],
    { timeoutMs: 120000 }
  );
}

function createPdf(outputPath, specObj) {
  return withTempSpec(specObj, (specPath) =>
    runWorkerCommand(['pdf-create', '--spec', specPath, '--output', String(outputPath)], { timeoutMs: 90000 })
  );
}

function createXlsx(outputPath, specObj) {
  return withTempSpec(specObj, (specPath) =>
    runWorkerCommand(['xlsx-create', '--spec', specPath, '--output', String(outputPath)], { timeoutMs: 90000 })
  );
}

function readXlsx(inputPath, { maxRows = 350, queryTerms = [] } = {}) {
  const args = ['xlsx-read', '--input', String(inputPath), '--max-rows', String(maxRows)];
  if (Array.isArray(queryTerms) && queryTerms.length > 0) {
    args.push('--query', JSON.stringify(queryTerms.slice(0, 20)));
  }
  return runWorkerCommand(args, { timeoutMs: 60000 });
}

function editXlsx(inputPath, outputPath, specObj) {
  return withTempSpec(specObj, (specPath) => {
    const args = ['xlsx-edit', '--input', String(inputPath), '--spec', specPath];
    if (outputPath) args.push('--output', String(outputPath));
    return runWorkerCommand(args, { timeoutMs: 90000 });
  });
}

function createDocx(outputPath, specObj) {
  return withTempSpec(specObj, (specPath) =>
    runWorkerCommand(['docx-create', '--spec', specPath, '--output', String(outputPath)], { timeoutMs: 90000 })
  );
}

function editDocx(inputPath, outputPath, specObj) {
  return withTempSpec(specObj, (specPath) => {
    const args = ['docx-edit', '--input', String(inputPath), '--spec', specPath];
    if (outputPath) args.push('--output', String(outputPath));
    return runWorkerCommand(args, { timeoutMs: 90000 });
  });
}

function readDocx(inputPath, { extractImages = false, ocrImages = false } = {}) {
  const args = ['docx-read', '--input', String(inputPath)];
  if (extractImages) args.push('--extract-images');
  if (ocrImages) args.push('--ocr-images');
  return runWorkerCommand(args, { timeoutMs: 90000 });
}

function readPptx(inputPath, { extractImages = false, ocrImages = false } = {}) {
  const args = ['pptx-read', '--input', String(inputPath)];
  if (extractImages) args.push('--extract-images');
  if (ocrImages) args.push('--ocr-images');
  return runWorkerCommand(args, { timeoutMs: 90000 });
}

function createZip(outputPath, files) {
  return withTempSpec({ files }, (specPath) =>
    runWorkerCommand(['zip-create', '--spec', specPath, '--output', String(outputPath)], { timeoutMs: 90000 })
  );
}

function extractZip(inputPath, outputDir) {
  return runWorkerCommand(['zip-extract', '--input', String(inputPath), '--output', String(outputDir)], { timeoutMs: 90000 });
}

function inspectZip(inputPath) {
  return runWorkerCommand(['zip-inspect', '--input', String(inputPath)], { timeoutMs: 45000 });
}

function runBatchOperation(operation, items) {
  return withTempSpec({ operation, items }, (specPath) =>
    runWorkerCommand(['batch', '--spec', specPath], { timeoutMs: 120000 })
  );
}

module.exports = {
  APP_ROOT,
  RUNTIME_DIR,
  VENV_DIR,
  REQUIREMENTS_FILE,
  getVenvPythonPath,
  getDocRuntimeStatus,
  invalidateDocRuntimeCache,
  setupDocRuntime,
  runOcr,
  cancelOcr,
  extractPdfText,
  inspectPdfDeep,
  createPdf,
  createXlsx,
  readXlsx,
  editXlsx,
  createDocx,
  editDocx,
  readDocx,
  readPptx,
  createZip,
  extractZip,
  inspectZip,
  runBatchOperation
};
