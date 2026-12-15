const { app, BrowserWindow, dialog, ipcMain, shell, webContents } = require('electron');
const fs = require('fs');
const path = require('path');
const { OpencodeBridge } = require('./opencodeBridge.cjs');
const { GravityOrchestrator } = require('./orchestrator.cjs');
const { StudioStore, APP_ROOT } = require('./store.cjs');

let mainWindow = null;
let bridge = null;
let store = null;
let orchestrator = null;

const isAuditMode = process.argv.includes('--audit-screenshots');
const devUrl = process.env.VITE_DEV_SERVER_URL;

function emitToRenderer(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('engine:event', payload);
  }
}

async function createWindow() {
  const iconPath = path.join(APP_ROOT, 'build', 'icon.png');
  const hasIcon = fs.existsSync(iconPath);

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 920,
    minWidth: 1080,
    minHeight: 680,
    title: 'Gravity Studio',
    backgroundColor: '#F8F9FA',
    autoHideMenuBar: true,
    ...(hasIcon ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });

  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.join(APP_ROOT, 'dist', 'index.html'));
  }

  if (isAuditMode) {
    await runVisualAudit(mainWindow);
  }
}

async function runVisualAudit(win) {
  const auditDir = path.join(APP_ROOT, '.audit');
  fs.mkdirSync(auditDir, { recursive: true });
  const consoleLogs = [];
  win.webContents.on('console-message', (event) => {
    const level = event.level;
    const message = event.message;
    if (level >= 2 && !String(message).includes('Insecure Content-Security-Policy')) {
      consoleLogs.push({ level, message, line: event.lineNumber, sourceId: event.sourceId });
    }
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    consoleLogs.push({ level: 3, message: 'render-process-gone: ' + JSON.stringify(details) });
  });

  const snap = async (filename) => {
    await win.webContents.executeJavaScript(
      'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'
    );
    await new Promise((r) => setTimeout(r, 600));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(auditDir, filename), img.toPNG());
  };

  try {
    await new Promise((r) => setTimeout(r, 1400));
    await snap('01-light-chat-team.png');

    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setRightTab('plan'), window.__gravityAudit.openSlashMenu(true))`
    );
    await snap('02-plan-and-slash-menu.png');

    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.openSlashMenu(false), window.__gravityAudit.setTheme('dark', 'emerald'), window.__gravityAudit.setRightTab('browser'))`
    );
    await snap('03-dark-emerald-browser.png');

    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setTheme('light', 'google-blue'), window.__gravityAudit.setNav('skills'))`
    );
    await snap('04-skills-library.png');

    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setNav('agents')`
    );
    await snap('05-agents-studio.png');

    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setNav('chats'), window.__gravityAudit.openSettings(true))`
    );
    await snap('06-accounts-and-team-roles.png');
  } catch (err) {
    consoleLogs.push({ level: 3, message: 'Audit error: ' + err.message });
  }

  fs.writeFileSync(path.join(auditDir, 'console.json'), JSON.stringify(consoleLogs, null, 2), 'utf8');
  app.quit();
}

function registerIpc() {
  ipcMain.handle('engine:status', async () => {
    if (!bridge) return { engine: { ok: false }, ollama: { ok: false, models: [] }, mcp: [] };
    return bridge.getStatus();
  });

  ipcMain.handle('engine:models', async (_e, directory) => bridge.listModels(directory));
  ipcMain.handle('engine:mcp', async (_e, directory) => bridge.listMcpServers(directory));

  ipcMain.handle('chat:list-sessions', async (_e, directory) => bridge.listSessions(directory));
  ipcMain.handle('chat:create-session', async (_e, payload) => bridge.createSession(payload));
  ipcMain.handle('chat:delete-session', async (_e, sessionID) => bridge.deleteSession(sessionID));
  ipcMain.handle('chat:set-model', async (_e, { sessionID, model }) =>
    bridge.setSessionModel(sessionID, model)
  );
  ipcMain.handle('chat:messages', async (_e, sessionID) => bridge.getMessages(sessionID));
  ipcMain.handle('chat:diffs', async (_e, sessionID) => bridge.getDiffs(sessionID));
  ipcMain.handle('chat:reply-permission', async (_e, { sessionID, requestID, decision, message }) =>
    bridge.replyPermission(sessionID, requestID, decision, message)
  );
  ipcMain.handle('chat:interrupt', async (_e, sessionID) => bridge.interruptSession(sessionID));
  ipcMain.handle('chat:send-prompt', async (_e, payload) => bridge.sendPromptAndWait(payload));

  // Orchestrator, Side Agents & Artifacts
  ipcMain.handle('orchestrator:run', async (_e, payload) => orchestrator.runTask(payload));
  ipcMain.handle('orchestrator:approve-plan', async (_e, { runId, approved, feedback }) =>
    orchestrator.resolvePlanApproval(runId, { approved, feedback })
  );
  ipcMain.handle('orchestrator:cancel', async (_e, runId) => orchestrator.cancelRun(runId));
  ipcMain.handle('side-agents:list', async (_e, projectDir) =>
    orchestrator.listSideAgents(projectDir)
  );
  ipcMain.handle('side-agents:spawn', async (_e, payload) =>
    orchestrator.spawnSideAgent(payload)
  );
  ipcMain.handle('side-agents:message', async (_e, payload) =>
    orchestrator.messageSideAgent(payload)
  );
  ipcMain.handle('artifacts:list', async (_e, projectDir) => store.listArtifacts(projectDir));
  ipcMain.handle('artifacts:save', async (_e, { projectDir, title, kind, content }) =>
    store.saveArtifact(projectDir, { title, kind, content })
  );
  ipcMain.handle('artifacts:delete', async (_e, { projectDir, artifactId }) =>
    store.deleteArtifact(projectDir, artifactId)
  );

  ipcMain.handle('store:get-state', async () => store.getState());
  ipcMain.handle('store:update-state', async (_e, patch) => store.updateState(patch));

  ipcMain.handle('dialog:pick-folder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Choose a Project Folder'
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('skills:list', async (_e, projectDir) => {
    const localSkills = store.listSkills(projectDir);
    let builtinSkills = [];
    try {
      const fromEngine = await bridge.listBuiltinSkills(projectDir);
      builtinSkills = fromEngine
        .filter((s) => s.path && s.path.startsWith('skill://'))
        .map((s) => ({
          id: `builtin:${s.id}`,
          slug: s.id,
          scope: 'builtin',
          readOnly: true,
          sourceLabel: 'Built-in',
          filePath: s.path,
          name: s.name || s.id,
          description: s.description || '',
          instructions: ''
        }));
    } catch {}
    return [...localSkills, ...builtinSkills];
  });
  ipcMain.handle('skills:save', async (_e, payload) => store.saveSkill(payload));
  ipcMain.handle('skills:delete', async (_e, filePath) => store.deleteSkill(filePath));

  ipcMain.handle('files:list', async (_e, dirPath) => store.listFiles(dirPath));
  ipcMain.handle('files:read', async (_e, filePath) => store.readTextFile(filePath));
  ipcMain.handle('files:write', async (_e, { filePath, content }) =>
    store.writeTextFile(filePath, content)
  );

  ipcMain.handle('browser:capture', async (_e, webContentsId) => {
    const wc = webContents.fromId(Number(webContentsId));
    if (!wc || wc.isDestroyed()) throw new Error('Browser view is not ready yet');
    const img = await wc.capturePage();
    const dataUrl = img.toDataURL();
    let pageInfo = { url: wc.getURL(), title: wc.getTitle(), summary: '' };
    try {
      const extracted = await wc.executeJavaScript(`
        (() => {
          const headings = Array.from(document.querySelectorAll('h1, h2, h3')).slice(0, 8).map(el => el.innerText.trim()).filter(Boolean);
          const text = (document.body && document.body.innerText ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 1400);
          return { url: location.href, title: document.title, headings, summary: text };
        })()
      `);
      pageInfo = { ...pageInfo, ...extracted };
    } catch {}
    return {
      ...pageInfo,
      screenshotDataUrl: dataUrl
    };
  });

  ipcMain.handle('shell:open-external', async (_e, url) => {
    if (url && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('provider:connect-key', async (_e, { providerId, key }) => {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) throw new Error('API key cannot be empty');

    const envMap = {
      openrouter: ['OPENROUTER_API_KEY'],
      google: ['GOOGLE_GENERATIVE_AI_API_KEY', 'GEMINI_API_KEY'],
      groq: ['GROQ_API_KEY']
    };
    for (const envName of envMap[providerId] || []) {
      await store.saveWindowsEnvVar(envName, cleanKey);
    }

    try {
      await bridge.connectProviderKey(providerId, cleanKey);
    } catch {}
    return { ok: true };
  });

  ipcMain.handle('spiral:create-backup', async () => store.createSpiralBackup());
  ipcMain.handle('spiral:list-backups', async () => store.listSpiralBackups());
  ipcMain.handle('spiral:restore-backup', async (_e, backupName) =>
    store.restoreSpiralBackup(backupName)
  );
  ipcMain.handle('spiral:rebuild-and-reload', async () => {
    const res = await store.rebuildApp();
    if (res.ok && mainWindow && !mainWindow.isDestroyed()) {
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.loadFile(path.join(APP_ROOT, 'dist', 'index.html'));
        }
      }, 350);
    }
    return res;
  });
}

app.whenReady().then(async () => {
  store = new StudioStore();
  bridge = new OpencodeBridge({
    cwd: APP_ROOT,
    onEvent: emitToRenderer
  });
  orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: emitToRenderer
  });
  registerIpc();
  await createWindow();

  if (!isAuditMode) {
    bridge.start().then(() => {
      emitToRenderer({ type: 'engine-ready' });
    }).catch((err) => {
      emitToRenderer({ type: 'engine-error', message: err.message });
    });
  }
});

app.on('before-quit', () => {
  if (bridge) bridge.stop();
});

app.on('window-all-closed', () => {
  if (bridge) bridge.stop();
  app.quit();
});
