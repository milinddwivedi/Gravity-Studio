const { exec, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const activeProcesses = new Map();

function killPidTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    exec(`taskkill /pid ${Number(pid)} /T /F`, { windowsHide: true }, () => {});
  } else {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
    }
  }
}

function getSanitizedTerminalEnv() {
  const env = { ...process.env };
  const blocked = [
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'GEMINI_API_KEY',
    'OPENROUTER_API_KEY',
    'GROQ_API_KEY',
    'OPENCODE_PASSWORD'
  ];
  for (const key of blocked) {
    delete env[key];
  }
  return env;
}

function runCommand(projectDir, command, onChunk) {
  const cleanCmd = String(command || '').trim();
  if (!cleanCmd) {
    return Promise.resolve({ ok: false, exitCode: -1, durationMs: 0, output: 'Empty command' });
  }
  const cwd = projectDir || process.cwd();
  if (!fs.existsSync(cwd)) {
    return Promise.resolve({ ok: false, exitCode: -1, durationMs: 0, output: `Folder does not exist: ${cwd}` });
  }
  const key = path.resolve(cwd).toLowerCase();

  if (activeProcesses.has(key)) {
    const prev = activeProcesses.get(key);
    killPidTree(prev.pid);
    activeProcesses.delete(key);
  }

  const started = Date.now();
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const bin = isWin ? process.env.ComSpec || 'cmd.exe' : '/bin/sh';
    const args = isWin ? ['/d', '/s', '/c', `"${cleanCmd}"`] : ['-lc', cleanCmd];

    let child;
    try {
      child = spawn(bin, args, {
        cwd,
        windowsHide: true,
        windowsVerbatimArguments: isWin,
        shell: false,
        env: getSanitizedTerminalEnv()
      });
    } catch (err) {
      resolve({
        ok: false,
        exitCode: -1,
        durationMs: Date.now() - started,
        output: err?.message || 'Failed to spawn command'
      });
      return;
    }

    activeProcesses.set(key, child);
    let output = '';
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    const pushChunk = (stream, chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      if (output.length > 120000) output = output.slice(-120000);
      if (typeof onChunk === 'function') {
        onChunk({ projectDir: cwd, stream, text });
      }
    };

    const timer = setTimeout(() => {
      killPidTree(child.pid);
      if (activeProcesses.get(key) === child) activeProcesses.delete(key);
      finish({
        ok: false,
        exitCode: -1,
        durationMs: Date.now() - started,
        output: output + '\n[Command timed out after 120s]'
      });
    }, 120000);

    child.stdout.on('data', (d) => pushChunk('stdout', d));
    child.stderr.on('data', (d) => pushChunk('stderr', d));

    child.on('close', (code) => {
      clearTimeout(timer);
      if (activeProcesses.get(key) === child) activeProcesses.delete(key);
      finish({
        ok: code === 0,
        exitCode: typeof code === 'number' ? code : -1,
        durationMs: Date.now() - started,
        output
      });
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      if (activeProcesses.get(key) === child) activeProcesses.delete(key);
      finish({
        ok: false,
        exitCode: -1,
        durationMs: Date.now() - started,
        output: err.message
      });
    });
  });
}

function killCommand(projectDir) {
  const key = path.resolve(String(projectDir || process.cwd())).toLowerCase();
  const proc = activeProcesses.get(key);
  if (!proc) return false;
  killPidTree(proc.pid);
  activeProcesses.delete(key);
  return true;
}

module.exports = {
  runCommand,
  killCommand
};
