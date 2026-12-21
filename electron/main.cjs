const { app, BrowserWindow, dialog, ipcMain, session, shell, webContents } = require('electron');
if (!app.isPackaged) {
  process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
}
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { OpencodeBridge } = require('./opencodeBridge.cjs');
const { GravityOrchestrator } = require('./orchestrator.cjs');
const { StudioStore, APP_ROOT } = require('./store.cjs');
const verifier = require('./verifier.cjs');
const integrations = require('./integrations.cjs');
const terminal = require('./terminal.cjs');
const worktrees = require('./worktrees.cjs');
const ollamaManager = require('./ollamaManager.cjs');
const { GeminiKeyVault } = require('./geminiKeyVault.cjs');
const { isSensitivePath } = require('./permissionPolicy.cjs');
const docEngine = require('./docEngine.cjs');

function assertSafeWorkspaceFileAccess(filePath, { allowReadOnlyArtifact = true } = {}) {
  const raw = String(filePath || '').trim();
  if (!raw) throw new Error('File path is required.');
  const abs = path.resolve(raw);
  if (isSensitivePath(abs)) {
    throw new Error(`Blocked access to sensitive path: ${path.basename(abs)}`);
  }
  const projectRoots = [
    ...((store?.getState?.()?.projects || []).map((p) => p?.path).filter(Boolean)),
    APP_ROOT,
    path.resolve(APP_ROOT, '..')
  ];
  const insideAny = projectRoots.some((root) => {
    try {
      const resolvedRoot = path.resolve(String(root));
      const rel = path.relative(resolvedRoot, abs);
      if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
        return false;
      }
      if (!allowReadOnlyArtifact && rel.replace(/\\/g, '/').startsWith('.gravity-artifacts/')) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  });
  if (!insideAny) {
    throw new Error('Blocked access to file outside registered project folders.');
  }
  return abs;
}

let mainWindow = null;
let bridge = null;
let store = null;
let orchestrator = null;
let geminiVault = null;

async function applyActiveGeminiKey(entry, rawKey, { restartBridge = true } = {}) {
  if (rawKey) {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = rawKey;
    process.env.GEMINI_API_KEY = rawKey;
    if (entry?.tier === 'free' && store) {
      await store.saveWindowsEnvVar('GOOGLE_GENERATIVE_AI_API_KEY', rawKey).catch(() => {});
      await store.saveWindowsEnvVar('GEMINI_API_KEY', rawKey).catch(() => {});
    }
  }
  const label = entry?.label || (entry?.tier === 'paid' ? 'Gemini Paid' : 'Gemini Free');
  if (bridge && rawKey) {
    if (bridge.started) {
      await bridge.connectProviderKey('google', rawKey, label);
    }
    bridge.clearProviderCooldowns('google');
  }
  if (bridge && restartBridge && !isAuditMode) {
    bridge.stop();
    await bridge.start();
    if (rawKey) {
      await bridge.connectProviderKey('google', rawKey, label);
      const check = await bridge.verifyActiveProviderKey('google', rawKey);
      if (!check.ok) {
        throw new Error(`Failed to activate ${label} Google key in OpenCode engine`);
      }
      bridge.clearProviderCooldowns('google');
    }
    emitToRenderer({ type: 'engine-ready' });
  } else if (bridge && bridge.started && rawKey) {
    const check = await bridge.verifyActiveProviderKey('google', rawKey);
    if (!check.ok) {
      throw new Error(`Failed to activate ${label} Google key in OpenCode engine`);
    }
  }
  if (geminiVault) {
    emitToRenderer({ type: 'gemini-vault-updated', vault: geminiVault.getPublicState() });
  }
}

const isAuditMode = process.argv.includes('--audit-screenshots');
const isPaidModelAuditMode = process.argv.includes('--run-paid-model-audit');
const devUrl = process.env.VITE_DEV_SERVER_URL;

function emitToRenderer(payload) {
  if (payload?.type === 'local-tool-activity' && store && payload.sessionID && payload.activity) {
    try { store.upsertLocalToolActivity(payload.sessionID, payload.activity); } catch {}
  }
  if (
    payload.type === 'session-messages-updated' &&
    orchestrator &&
    Array.isArray(payload.permissions) &&
    payload.permissions.length > 0
  ) {
    const policyPreset = orchestrator.getPermissionPolicyForSession
      ? orchestrator.getPermissionPolicyForSession(payload.sessionID)
      : orchestrator.activePermissionPolicy || 'auto';
    orchestrator
      .enforcePermissionPreset(
        payload.sessionID,
        payload.permissions,
        policyPreset
      )
      .catch(() => {});
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('engine:event', payload);
  }
}

async function createWindow() {
  const iconPath = path.join(APP_ROOT, 'build', 'icon.png');
  const hasIcon = fs.existsSync(iconPath);
  const savedBounds = (!isAuditMode && store?.getState()?.settings?.windowBounds) || {};
  const initW = Math.max(1080, Number(savedBounds.width) || 1460);
  const initH = Math.max(680, Number(savedBounds.height) || 920);

  mainWindow = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: 1080,
    minHeight: 680,
    title: 'Gravity Studio',
    backgroundColor: '#FFFFFF',
    autoHideMenuBar: true,
    ...(hasIcon ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      backgroundThrottling: false
    }
  });

  if (!isAuditMode) {
    let resizeTimer = null;
    const saveBounds = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const [width, height] = mainWindow.getSize();
      try {
        const cur = store.getState().settings || {};
        store.updateState({ settings: { ...cur, windowBounds: { width, height } } });
      } catch {}
    };
    mainWindow.on('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(saveBounds, 400);
    });
  }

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
  const uiE2eResults = {};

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

  const settle = async (ms = 450) => {
    await Promise.race([
      win.webContents.executeJavaScript(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'
      ),
      new Promise((r) => setTimeout(r, 300))
    ]);
    await new Promise((r) => setTimeout(r, ms));
  };

  const snap = async (filename) => {
    await settle(500);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(auditDir, filename), img.toPNG());
  };

  try {
    await settle(1200);

    // 1. E2E Test: Dynamic Auto-Expanding Composer (1, 2, 5, 10, 30 lines + reset)
    const measureLine = async (lineCount) => {
      const text =
        lineCount === 0
          ? ''
          : Array.from({ length: lineCount }, (_, i) => `Line ${i + 1}: verifying dynamic composer`).join('\n');
      await win.webContents.executeJavaScript(
        `window.__gravityAudit && window.__gravityAudit.setDraft(${JSON.stringify(text)})`
      );
      await settle(120);
      return win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-testid="chat-composer"]');
        if (!el) return null;
        return {
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
          clientWidth: el.clientWidth
        };
      })()`);
    };

    const h1 = await measureLine(1);
    const h2 = await measureLine(2);
    const h5 = await measureLine(5);
    const h10 = await measureLine(10);
    const h30 = await measureLine(30);
    await snap('01-expanded-composer.png');
    const hCleared = await measureLine(0);
    const composerControls = await win.webContents.executeJavaScript(`(() => {
      const composer = document.querySelector('[data-testid="chat-composer"]');
      const model = document.querySelector('[data-testid="chat-model-picker-btn"]');
      const right = document.querySelector('[data-testid="chat-composer-right-controls"]');
      if (!composer || !model || !right) return null;
      const box = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
      const composerBox = box(composer), modelBox = box(model), rightBox = box(right);
      return { composer: composerBox, model: modelBox, right: rightBox, pass: modelBox.right <= rightBox.left + 1 && rightBox.right <= composerBox.right + 1 };
    })()`);

    uiE2eResults.dynamicComposer = {
      h1,
      h2,
      h5,
      h10,
      h30,
      hCleared,
      composerControls,
      pass: Boolean(
        h1 &&
          h2 &&
          h5 &&
          h10 &&
          h30 &&
          hCleared &&
          h5.clientHeight > h1.clientHeight &&
          h10.clientHeight > h5.clientHeight &&
          h30.clientHeight <= 225 &&
          h30.scrollHeight > h30.clientHeight &&
          hCleared.clientHeight <= 52 &&
          h1.clientWidth === h10.clientWidth &&
          composerControls?.pass
      )
    };

    // 2. E2E Test: Multi-Tab Browser + file:// blocking
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setRightTab('browser')`
    );
    await settle(350);
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="browser-new-tab"]');
      if (btn) btn.click();
    })()`);
    await settle(250);
    const tabCountAfterAdd = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="browser-tab"]').length`
    );
    // Test blocking file:// URL
    await win.webContents.executeJavaScript(`(() => {
      const inp = document.querySelector('[data-testid="browser-url-input"]');
      if (inp) {
        inp.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'file:///C:/Windows/System32/drivers/etc/hosts');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await settle(150);
    await win.webContents.executeJavaScript(`(() => {
      const go = document.querySelector('[data-testid="browser-go"]');
      if (go) go.click();
    })()`);
    await settle(350);
    const fileBlockedWarning = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="browser-security-warning"]'))`
    );
    await snap('02-multi-tab-browser.png');

    // Close the added tab
    await win.webContents.executeJavaScript(`(() => {
      const closes = document.querySelectorAll('[data-testid="browser-close-tab"]');
      if (closes.length > 1) closes[closes.length - 1].click();
    })()`);
    await settle(200);
    const tabCountAfterClose = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="browser-tab"]').length`
    );

    uiE2eResults.multiTabBrowser = {
      tabCountAfterAdd,
      tabCountAfterClose,
      fileBlockedWarning,
      pass: tabCountAfterAdd >= 2 && tabCountAfterClose === tabCountAfterAdd - 1 && fileBlockedWarning
    };

    // 3. Version & Update Popover
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="app-version-trigger"]');
      if (btn) btn.click();
    })()`);
    await settle(350);
    const versionPopoverOpen = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="app-version-popover"]'))`
    );
    await snap('02-version-popover.png');
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="app-version-trigger"]');
      if (btn) btn.click();
    })()`);
    await settle(150);
    uiE2eResults.versionPopover = { pass: versionPopoverOpen };

    // 4. Dark Mode + Emerald + Plan Panel
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setTheme('dark', 'emerald'), window.__gravityAudit.setRightTab('plan'))`
    );
    await settle(350);
    const themeCheck = await win.webContents.executeJavaScript(`(() => ({
      theme: document.documentElement.getAttribute('data-theme'),
      seed: document.documentElement.getAttribute('data-seed')
    }))()`);
    uiE2eResults.darkTheme = {
      ...themeCheck,
      pass: themeCheck?.theme === 'dark' && themeCheck?.seed === 'emerald'
    };
    await snap('03-dark-emerald-plan.png');

    // 5. Live Antigravity Parity Dashboard
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setTheme('light', 'google-blue'), window.__gravityAudit.setNav('parity'))`
    );
    await snap('04-parity-dashboard.png');
    const parityCardsPresent = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="parity-dashboard"]'))`
    );
    uiE2eResults.parityDashboard = { pass: parityCardsPresent };

    // 6. Project Settings Modal
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setNav('chats'), window.__gravityAudit.setRightTab('team'))`
    );
    await settle(200);
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="project-settings-btn"]');
      if (btn) btn.click();
    })()`);
    await settle(250);
    const projectSettingsOpen = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="project-settings-modal"]'))`
    );
    await snap('05-project-settings.png');
    await win.webContents.executeJavaScript(`(() => {
      const modal = document.querySelector('[data-testid="project-settings-modal"]');
      const closeBtn = modal && modal.parentElement;
      if (closeBtn) closeBtn.click();
    })()`);
    await settle(150);
    uiE2eResults.projectSettings = { pass: projectSettingsOpen };

    // 7. Plugins & Integrations View (GitHub, Vercel, Supabase)
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setNav('plugins')`
    );
    for (let i = 0; i < 20; i++) {
      const ready = await win.webContents.executeJavaScript(
        `Boolean(document.querySelector('[data-testid="plugin-card-github"]') && document.querySelector('[data-testid="plugin-card-vercel"]') && document.querySelector('[data-testid="plugin-card-supabase"]'))`
      );
      if (ready) break;
      await settle(250);
    }
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="plugins-verify-live"]');
      if (btn) btn.click();
    })()`);
    for (let i = 0; i < 24; i++) {
      const done = await win.webContents.executeJavaScript(
        `Boolean(document.querySelector('[data-testid="plugins-verify-live"]') && !document.querySelector('[data-testid="plugins-verify-live"]').disabled)`
      );
      if (done && i >= 4) break;
      await settle(350);
    }
    await settle(250);
    const pluginsCheck = await win.webContents.executeJavaScript(`(() => {
      const root = document.querySelector('[data-testid="plugins-view"]');
      const gh = document.querySelector('[data-testid="plugin-card-github"]');
      const vc = document.querySelector('[data-testid="plugin-card-vercel"]');
      const sb = document.querySelector('[data-testid="plugin-card-supabase"]');
      return {
        present: Boolean(root),
        hasGitHub: Boolean(gh),
        hasVercel: Boolean(vc),
        hasSupabase: Boolean(sb),
        githubStatus: gh?.getAttribute('data-runtime-status') || null,
        vercelStatus: vc?.getAttribute('data-runtime-status') || null,
        supabaseStatus: sb?.getAttribute('data-runtime-status') || null
      };
    })()`);
    await snap('06-plugins-integrations.png');
    await win.webContents.executeJavaScript(`window.__gravityAudit && window.__gravityAudit.setTheme('dark')`);
    await settle(650);
    await snap('06b-plugins-integrations-dark.png');
    // Open Plugin Detail Modal for Vercel to inspect AntiGravity-style drawer
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="plugin-details-btn-vercel"]');
      if (btn) btn.click();
    })()`);
    await settle(300);
    const pluginDetailOpen = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="plugin-detail-modal"]'))`
    );
    await snap('06c-plugin-detail-modal.png');
    await win.webContents.executeJavaScript(`(() => {
      const bd = document.querySelector('[data-testid="plugin-detail-backdrop"]');
      if (bd) bd.click();
    })()`);
    await settle(150);
    await win.webContents.executeJavaScript(`window.__gravityAudit && window.__gravityAudit.setTheme('light')`);
    await settle(300);
    uiE2eResults.pluginsView = {
      ...pluginsCheck,
      pluginDetailOpen,
      pass: Boolean(
        pluginsCheck?.present &&
          pluginsCheck?.hasGitHub &&
          pluginsCheck?.hasVercel &&
          pluginsCheck?.hasSupabase &&
          pluginDetailOpen
      )
    };

    // 8. Missing-message regression check (optimistic user message survives empty server sync)
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setNav('chats')`
    );
    await settle(200);
    const optCheck = await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.verifyOptimisticMessage && window.__gravityAudit.verifyOptimisticMessage('Test prompt with Max Team + Deep + Turbo stays visible')`
    );
    await settle(200);
    const domUserMsgCount = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="chat-user-message"]').length`
    );
    uiE2eResults.optimisticMessage = {
      ...(optCheck || {}),
      domUserMsgCount,
      pass: Boolean(optCheck?.pass && domUserMsgCount >= 1)
    };

    // 9. Command Palette Modal
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.openCommandPalette && window.__gravityAudit.openCommandPalette(true)`
    );
    await settle(250);
    const paletteVisible = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="command-palette"]'))`
    );
    await snap('07-command-palette.png');
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.openCommandPalette && window.__gravityAudit.openCommandPalette(false)`
    );
    await settle(150);
    uiE2eResults.commandPalette = { pass: paletteVisible };

    // 10. Integrated Terminal Drawer + Files/Diffs Panel
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setRightTab('files'), window.__gravityAudit.openTerminal && window.__gravityAudit.openTerminal(true))`
    );
    await settle(300);
    const terminalVisible = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="terminal-drawer"]'))`
    );
    await snap('08-terminal-and-files.png');
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.openTerminal && window.__gravityAudit.openTerminal(false)`
    );
    await settle(150);
    uiE2eResults.terminalDrawer = { pass: terminalVisible };

    // 11. Duplicate Retry Collapse, Raw Tool JSON Notice & Message Queueing
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setRightTab('plan'), window.__gravityAudit.verifyDedupeAndQueue && window.__gravityAudit.verifyDedupeAndQueue())`
    );
    await settle(300);
    const dedupeCheck = await win.webContents.executeJavaScript(`(() => ({
      userBubbleCount: document.querySelectorAll('[data-testid="chat-user-message"]').length,
      hasRawToolNotice: Boolean(document.querySelector('[data-testid="raw-tool-json-notice"]')),
      hasQueuedBar: Boolean(document.querySelector('[data-testid="queued-message-bar"]'))
    }))()`);
    await snap('09-dedupe-and-queue.png');
    uiE2eResults.dedupeAndQueue = {
      ...dedupeCheck,
      pass: Boolean(
        dedupeCheck &&
          dedupeCheck.userBubbleCount === 1 &&
          dedupeCheck.hasRawToolNotice &&
          dedupeCheck.hasQueuedBar
      )
    };

    // 12. Zero-Shift Hover Stability + 5x Error Collapse into 1 Friendly Action Card
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.verifyHoverAndErrorCollapse && window.__gravityAudit.verifyHoverAndErrorCollapse()`
    );
    await settle(300);
    const hoverTarget = await win.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('[data-testid="chat-user-message"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { height: r.height, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(20, r.height / 2)) };
    })()`);
    if (hoverTarget && typeof hoverTarget.x === 'number') {
      if (win && !win.isDestroyed()) win.focus();
      await settle(80);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.max(0, hoverTarget.x - 2), y: hoverTarget.y });
      await settle(40);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: hoverTarget.x, y: hoverTarget.y });
    }
    await settle(250);
    let hoverAfter = await win.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('[data-testid="chat-user-message"]');
      if (!el) return null;
      const h = el.getBoundingClientRect().height;
      const actions = el.querySelector('[data-testid="user-hover-actions"]');
      const opacity = actions ? getComputedStyle(actions).opacity : '0';
      return {
        height: h,
        opacity,
        friendlyErrorCount: document.querySelectorAll('[data-testid="friendly-error-card"]').length
      };
    })()`);
    if (hoverAfter && hoverAfter.opacity !== '1') {
      // Headless Chromium may ignore synthetic mouseMove; verify via :focus-within reveal too
      await win.webContents.executeJavaScript(`(() => {
        const btn = document.querySelector('[data-testid="chat-user-message"] [data-testid="user-hover-actions"] button');
        if (btn) btn.focus();
      })()`);
      await settle(220);
      hoverAfter = await win.webContents.executeJavaScript(`(() => {
        const el = document.querySelector('[data-testid="chat-user-message"]');
        if (!el) return null;
        const h = el.getBoundingClientRect().height;
        const actions = el.querySelector('[data-testid="user-hover-actions"]');
        const opacity = actions ? getComputedStyle(actions).opacity : '0';
        return {
          height: h,
          opacity,
          revealVia: 'focus-within',
          friendlyErrorCount: document.querySelectorAll('[data-testid="friendly-error-card"]').length
        };
      })()`);
    }
    await snap('10-friendly-error-and-local-models.png');
    const hoverNoShift =
      Boolean(hoverTarget && hoverAfter) &&
      Math.abs(hoverAfter.height - hoverTarget.height) < 0.5 &&
      hoverAfter.opacity === '1';
    uiE2eResults.hoverAndFriendlyError = {
      hoverBefore: hoverTarget?.height ?? null,
      hoverAfter,
      hoverNoShift,
      pass: Boolean(hoverNoShift && hoverAfter?.friendlyErrorCount === 1)
    };

    // 13. Antigravity Collapsible Turn Activity + Interconnected Right Workbench
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && (window.__gravityAudit.setTheme('light', 'google-blue'), window.__gravityAudit.verifyAntigravityWorkbench && window.__gravityAudit.verifyAntigravityWorkbench())`
    );
    await settle(250);
    const activityCollapsed = await win.webContents.executeJavaScript(`(() => ({
      hasToggle: Boolean(document.querySelector('[data-testid="turn-activity-toggle"]')),
      rowsBefore: document.querySelectorAll('[data-testid="timeline-action-row"]').length
    }))()`);
    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="turn-activity-toggle"]');
      if (btn) btn.click();
    })()`);
    await settle(200);
    const timelineExpanded = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="timeline-action-row"]').length`
    );
    await win.webContents.executeJavaScript(`(() => {
      const row = document.querySelector('[data-testid="timeline-action-row"]');
      if (row) row.click();
    })()`);
    await settle(300);
    const fileTabOpened = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="workbench-file-tab"]'))`
    );
    await win.webContents.executeJavaScript(`(() => {
      const rev = document.querySelector('[data-testid="open-review-btn"]');
      if (rev) rev.click();
    })()`);
    await settle(350);
    const reviewTabOpened = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="workbench-review-tab"]'))`
    );
    await win.webContents.executeJavaScript(`(() => {
      const plus = document.querySelector('[data-testid="workbench-new-tab-btn"]');
      if (plus) plus.click();
    })()`);
    await settle(250);
    const launcherOpened = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="workbench-launcher"]'))`
    );
    await win.webContents.executeJavaScript(`(() => {
      const sq = document.querySelector('[data-testid="launcher-item-side-question"]');
      if (sq) sq.click();
    })()`);
    await settle(250);
    const sideQuestionOpened = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="workbench-side-question-tab"]'))`
    );
    await snap('11-antigravity-workbench.png');

    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setTheme('dark', 'google-blue')`
    );
    await snap('12-antigravity-workbench-dark.png');

    uiE2eResults.antigravityWorkbench = {
      activityCollapsed: Boolean(activityCollapsed?.hasToggle && activityCollapsed?.rowsBefore === 0),
      timelineExpanded,
      fileTabOpened,
      reviewTabOpened,
      launcherOpened,
      sideQuestionOpened,
      pass: Boolean(
        activityCollapsed?.hasToggle &&
          activityCollapsed?.rowsBefore === 0 &&
          timelineExpanded >= 3 &&
          fileTabOpened &&
          reviewTabOpened &&
          launcherOpened &&
          sideQuestionOpened
      )
    };

    // 14. Run Controls Popover & Live Model Telemetry Popover (Bounds, Unclipped M3 Pills)
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setTheme('light', 'google-blue')`
    );
    await settle(150);
    await win.webContents.executeJavaScript(`(() => {
      const trg = document.querySelector('[data-testid="run-controls-trigger"]');
      if (trg) trg.click();
    })()`);
    await settle(220);
    const runControlsCheck = await win.webContents.executeJavaScript(`(() => {
      const pop = document.querySelector('[data-testid="run-controls-popover"]');
      if (!pop) return { found: false };
      const r = pop.getBoundingClientRect();
      const mainR = document.querySelector('main.center-stage')?.getBoundingClientRect();
      const leftBound = mainR ? mainR.left : 0;
      const rightBound = mainR ? mainR.right : window.innerWidth;
      const txt = pop.innerText || '';
      return {
        found: true,
        width: Math.round(r.width),
        height: Math.round(r.height),
        fitsViewport:
          r.left >= leftBound - 1 &&
          r.right <= rightBound + 1 &&
          r.top >= 0 &&
          r.bottom <= window.innerHeight,
        hasSections: txt.includes('Workflow Mode') && txt.includes('Effort Depth') && txt.includes('Permissions') && txt.includes('Specialist Agent')
      };
    })()`);
    await snap('13-run-controls-and-telemetry.png');

    await win.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="live-telemetry-pill"]');
      if (btn) btn.click();
    })()`);
    await settle(220);
    const telemetryCheck = await win.webContents.executeJavaScript(`(() => {
      const pop = document.querySelector('[data-testid="live-telemetry-popover"]');
      if (!pop) return { found: false };
      const r = pop.getBoundingClientRect();
      const mainR = document.querySelector('main.center-stage')?.getBoundingClientRect();
      const leftBound = mainR ? mainR.left : 0;
      const rightBound = mainR ? mainR.right : window.innerWidth;
      const txt = pop.innerText || '';
      return {
        found: true,
        width: Math.round(r.width),
        height: Math.round(r.height),
        fitsViewport:
          r.left >= leftBound - 1 &&
          r.right <= rightBound + 1 &&
          r.top >= 0 &&
          r.bottom <= window.innerHeight,
        hasTelemetryText:
          txt.includes('Live Model & Usage Telemetry') &&
          txt.includes('This Chat Usage') &&
          txt.includes('Active parallel project chats') &&
          txt.includes('Gemini Key Tier') &&
          txt.includes('Manage Keys')
      };
    })()`);
    await snap('14-live-telemetry-popover.png');
    await win.webContents.executeJavaScript(`(() => {
      const btns = Array.from(document.querySelectorAll('[data-testid="live-telemetry-popover"] button'));
      const mk = btns.find((b) => (b.textContent || '').includes('Manage Keys'));
      if (mk) mk.click();
    })()`);
    await settle(250);
    const geminiKeysUiCheck = await win.webContents.executeJavaScript(`(() => {
      const mgr = document.querySelector('[data-testid="gemini-keys-manager"]');
      if (!mgr) return { found: false };
      const txt = mgr.innerText || '';
      return {
        found: true,
        hasControls:
          txt.includes('Free First') &&
          txt.includes('Free Tier (Used First)') &&
          txt.includes('Paid Tier (Used Last)') &&
          txt.includes('Always reset to Free key')
      };
    })()`);
    await snap('15-gemini-keys-settings.png');
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.openSettings(false)`
    );
    await settle(150);

    uiE2eResults.runControlsAndTelemetry = {
      runControlsCheck,
      telemetryCheck,
      geminiKeysUiCheck,
      pass: Boolean(
        runControlsCheck?.found &&
          runControlsCheck?.fitsViewport &&
          runControlsCheck?.hasSections &&
          telemetryCheck?.found &&
          telemetryCheck?.fitsViewport &&
          telemetryCheck?.hasTelemetryText &&
          geminiKeysUiCheck?.found &&
          geminiKeysUiCheck?.hasControls
      )
    };

    // 15. Complete Right-Panel End-to-End Audit (Terminal output, Launcher filename, Inline tree & Download, Notes filter safety, Browser History & Ctrl+L scoping)
    await win.webContents.executeJavaScript(`(() => {
      const plus = document.querySelector('[data-testid="workbench-new-tab-btn"]');
      if (plus) plus.click();
    })()`);
    await settle(200);
    await win.webContents.executeJavaScript(`(() => {
      const termBtn = document.querySelector('[data-testid="launcher-item-terminal"]');
      if (termBtn) termBtn.click();
    })()`);
    await settle(250);
    await win.webContents.executeJavaScript(`(() => {
      const inp = document.querySelector('[data-testid="workbench-terminal-input"]');
      if (inp) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'node -v');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await settle(100);
    await win.webContents.executeJavaScript(`(() => {
      const runBtn = document.querySelector('[data-testid="workbench-terminal-run"]');
      if (runBtn) runBtn.click();
    })()`);
    let termText = '';
    for (let i = 0; i < 12; i++) {
      await settle(350);
      termText = await win.webContents.executeJavaScript(
        `(document.querySelector('[data-testid="workbench-terminal-tab"] pre')?.innerText || '')`
      );
      if (/v\d+\./i.test(termText)) break;
    }
    const bottomTerminalStayedClosed = await win.webContents.executeJavaScript(
      `!document.querySelector('[data-testid="terminal-drawer"]')`
    );

    // Launcher filename search -> opens File tab (not Browser)
    await win.webContents.executeJavaScript(`(() => {
      const plus = document.querySelector('[data-testid="workbench-new-tab-btn"]');
      if (plus) plus.click();
    })()`);
    await settle(200);
    await win.webContents.executeJavaScript(`(() => {
      const inp = document.querySelector('[data-testid="launcher-search-input"]');
      if (inp) {
        inp.focus();
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, 'package.json');
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(() => {
          inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        }, 50);
      }
    })()`);
    await settle(450);
    const launcherOpenedFile = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="workbench-file-tab"]'))`
    );

    // Inline tree expands folder in place + Download File menu item + Escape dismiss
    await win.webContents.executeJavaScript(`(() => {
      const treeBtn = document.querySelector('[data-testid="file-inline-tree-toggle"]');
      if (treeBtn) treeBtn.click();
    })()`);
    await settle(300);
    await win.webContents.executeJavaScript(`(() => {
      const folder = document.querySelector('[data-testid="inline-tree-folder"]');
      if (folder) folder.click();
    })()`);
    await settle(250);
    const stayedInFileTabWithTree = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="workbench-file-tab"]') && document.querySelector('[data-testid="file-inline-tree-panel"]'))`
    );
    await win.webContents.executeJavaScript(`(() => {
      const moreBtn = document.querySelector('[data-testid="file-more-menu-btn"]');
      if (moreBtn) moreBtn.click();
    })()`);
    await settle(150);
    const hasDownloadMenu = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="file-menu-download"]'))`
    );
    await win.webContents.executeJavaScript(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    })()`);
    await settle(120);
    const menuClosedOnEscape = await win.webContents.executeJavaScript(
      `!document.querySelector('[data-testid="file-more-menu"]')`
    );

    // Notepad filter safety check
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setRightTab('notepad')`
    );
    await settle(250);
    const noteTabsBefore = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="notepad-note-tab"]').length`
    );
    await win.webContents.executeJavaScript(`(() => {
      const btns = Array.from(document.querySelectorAll('.right-studio button'));
      const addBtn = btns.find((b) => /Note/i.test(b.innerText || ''));
      if (addBtn) addBtn.click();
    })()`);
    await settle(250);
    const noteTabsAfterAdd = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="notepad-note-tab"]').length`
    );
    await win.webContents.executeJavaScript(`(() => {
      const srch = document.querySelector('[data-testid="notepad-search-input"]');
      const titleInp = document.querySelector('[data-testid="notepad-title-input"]');
      if (srch && titleInp) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(srch, titleInp.value);
        srch.dispatchEvent(new Event('input', { bubbles: true }));
        setTimeout(() => {
          setter.call(titleInp, titleInp.value + ' Edited');
          titleInp.dispatchEvent(new Event('input', { bubbles: true }));
          setTimeout(() => {
            setter.call(srch, '');
            srch.dispatchEvent(new Event('input', { bubbles: true }));
          }, 80);
        }, 80);
      }
    })()`);
    await settle(350);
    const noteTabsAfterFilteredEdit = await win.webContents.executeJavaScript(
      `document.querySelectorAll('[data-testid="notepad-note-tab"]').length`
    );

    // Browser History popover + shortcut scoping (Ctrl+L in composer must NOT focus browser URL)
    await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.setRightTab('browser')`
    );
    await settle(250);
    await win.webContents.executeJavaScript(`(() => {
      const hb = document.querySelector('[data-testid="browser-history-btn"]');
      if (hb) hb.click();
    })()`);
    await settle(150);
    const historyPopoverWorks = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector('[data-testid="browser-history-popover"]'))`
    );
    await win.webContents.executeJavaScript(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      const comp = document.querySelector('[data-testid="chat-composer"]');
      if (comp) {
        comp.focus();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', ctrlKey: true, bubbles: true }));
      }
    })()`);
    await settle(120);
    const browserDidNotHijackCtrlL = await win.webContents.executeJavaScript(
      `document.activeElement !== document.querySelector('[data-testid="browser-url-input"]')`
    );
    await snap('15-right-panel-e2e.png');

    uiE2eResults.rightPanelEndToEnd = {
      terminalHasOutput: /v\d+\./i.test(termText),
      bottomTerminalStayedClosed,
      launcherOpenedFile,
      stayedInFileTabWithTree,
      hasDownloadMenu,
      menuClosedOnEscape,
      noteTabsBefore,
      noteTabsAfterAdd,
      noteTabsAfterFilteredEdit,
      historyPopoverWorks,
      browserDidNotHijackCtrlL,
      pass: Boolean(
        /v\d+\./i.test(termText) &&
          bottomTerminalStayedClosed &&
          launcherOpenedFile &&
          stayedInFileTabWithTree &&
          hasDownloadMenu &&
          menuClosedOnEscape &&
          noteTabsAfterFilteredEdit >= noteTabsAfterAdd &&
          noteTabsAfterAdd >= noteTabsBefore + 1 &&
          historyPopoverWorks &&
          browserDidNotHijackCtrlL
      )
    };

    const auditRecoveryRunId = process.argv.find((arg) => arg.startsWith('--audit-recovery-run='))?.slice('--audit-recovery-run='.length) || '';
    const auditReviewRunId = process.argv.find((arg) => arg.startsWith('--audit-review-run='))?.slice('--audit-review-run='.length) || '';
    const auditReady = await win.webContents.executeJavaScript(
      `window.__gravityAudit && window.__gravityAudit.verifyRunActivityAndStatus && window.__gravityAudit.verifyRunActivityAndStatus(${JSON.stringify(auditRecoveryRunId)}, ${JSON.stringify(auditReviewRunId)})`
    );
    await settle(450);
    const inspectRunActivity = () => win.webContents.executeJavaScript(`(() => {
      const run = document.querySelector('[data-testid="run-summary-card"]');
      const agent = document.querySelector('[aria-label="Agent activity"]');
      const runText = run?.innerText || '';
      const agentText = agent?.innerText || '';
      return {
        runCardVisible: Boolean(run && run.getBoundingClientRect().height > 0),
        reviewerWarningVisible: runText.toLowerCase().includes('needs attention') && runText.toLowerCase().includes('reviewer:'),
        agentProgressVisible: agentText.includes('Research helper') && agentText.includes('Reading src/App.tsx'),
        agentInterruptionVisible: agentText.includes('Interrupted when app closed'),
        pass: Boolean(run && runText.toLowerCase().includes('needs attention') && runText.toLowerCase().includes('reviewer:') && agentText.includes('Research helper') && agentText.includes('Reading src/App.tsx') && agentText.includes('Interrupted when app closed'))
      };
    })()`);
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('light', 'google-blue')`);
    await settle(250);
    const lightRunActivity = await inspectRunActivity();
    await snap('16-run-progress-review-card-light.png');
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('dark', 'emerald')`);
    await settle(250);
    const darkRunActivity = await inspectRunActivity();
    await snap('17-run-progress-review-card-dark.png');
    uiE2eResults.agentActivityRecovery = {
      auditReady: Boolean(auditReady?.ready),
      recoveredRunStage: auditReady?.recoveredRunStage || null,
      childAgentStatus: auditReady?.childAgentStatus || null,
      light: lightRunActivity,
      dark: darkRunActivity,
      pass: Boolean(auditReady?.ready && lightRunActivity.pass && darkRunActivity.pass)
    };

    const providerHealth = await win.webContents.executeJavaScript(
      'window.__gravityAudit && window.__gravityAudit.verifyProviderHealth && window.__gravityAudit.verifyProviderHealth()'
    );
    await settle(250);
    const providerHealthUi = await win.webContents.executeJavaScript(`(() => {
      const status = document.querySelector('[data-testid="local-provider-health"]');
      return {
        state: status?.getAttribute('data-state') || '',
        label: status?.getAttribute('aria-label') || '',
        title: status?.getAttribute('title') || ''
      };
    })()`);
    uiE2eResults.providerHealth = {
      backendReachable: Boolean(providerHealth?.localReachable),
      backendModelCount: Number(providerHealth?.localModelCount || 0),
      uiState: providerHealthUi?.state || '',
      uiExplainsUnavailable: /not responding|available/i.test(`${providerHealthUi?.label || ''} ${providerHealthUi?.title || ''}`),
      pass: Boolean(
        providerHealth && providerHealthUi &&
        providerHealthUi.state === (providerHealth.localReachable ? 'ready' : 'offline') &&
        /local model service/i.test(`${providerHealthUi.label || ''} ${providerHealthUi.title || ''}`) &&
        /not responding|available/i.test(`${providerHealthUi.label || ''} ${providerHealthUi.title || ''}`)
      )
    };

    const brokenReplyAudit = await win.webContents.executeJavaScript(
      'window.__gravityAudit && window.__gravityAudit.verifyBrokenReplyDisclosure && window.__gravityAudit.verifyBrokenReplyDisclosure()'
    );
    await settle(300);
    const inspectBrokenReply = () => win.webContents.executeJavaScript(`(() => {
      const cards = Array.from(document.querySelectorAll('[data-testid="raw-tool-json-notice"]'));
      const raw = cards.find((card) => card.innerText.includes('requested project action was not carried out'));
      const quota = cards.find((card) => card.innerText.includes('current request limit'));
      const toggle = raw?.querySelector('[data-testid="raw-tool-json-details-toggle"]');
      const details = raw?.querySelector('[data-testid="raw-tool-json-details"]');
      return {
        cardCount: cards.length,
        rawCardVisible: Boolean(raw && raw.getBoundingClientRect().height > 0),
        quotaCardVisible: Boolean(quota && quota.getBoundingClientRect().height > 0),
        rawCardText: raw?.innerText || '',
        quotaCardText: quota?.innerText || '',
        rawShownByDefault: Boolean(details),
        rawToggleText: toggle?.innerText || '',
        rawToggleExpanded: toggle?.getAttribute('aria-expanded') || 'false',
        rawDetailsText: details?.innerText || ''
      };
    })()`);
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('light', 'google-blue')`);
    await settle(250);
    const brokenReplyLight = await inspectBrokenReply();
    await snap('18-model-recovery-light.png');
    const expandDetails = await win.webContents.executeJavaScript(`(() => {
      const card = Array.from(document.querySelectorAll('[data-testid="raw-tool-json-notice"]'))
        .find((item) => item.innerText.includes('requested project action was not carried out'));
      card?.querySelector('[data-testid="raw-tool-json-details-toggle"]')?.click();
      return Boolean(card);
    })()`);
    await settle(150);
    const expandedReplyDetails = await inspectBrokenReply();
    const detailsExpandWorked = Boolean(
      expandDetails && expandedReplyDetails.rawToggleExpanded === 'true' &&
      expandedReplyDetails.rawDetailsText.includes('"name":"edit"')
    );
    await win.webContents.executeJavaScript(`(() => {
      const card = Array.from(document.querySelectorAll('[data-testid="raw-tool-json-notice"]'))
        .find((item) => item.innerText.includes('requested project action was not carried out'));
      card?.querySelector('[data-testid="raw-tool-json-details-toggle"]')?.click();
    })()`);
    await settle(150);
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('dark', 'emerald')`);
    await settle(250);
    const brokenReplyDark = await inspectBrokenReply();
    await snap('19-model-recovery-dark.png');
    uiE2eResults.brokenReplyDisclosure = {
      ready: Boolean(brokenReplyAudit?.ready),
      light: brokenReplyLight,
      dark: brokenReplyDark,
      detailsExpandWorked,
      pass: Boolean(
        brokenReplyAudit?.ready &&
        [brokenReplyLight, brokenReplyDark].every((check) =>
          check.rawCardVisible && check.quotaCardVisible &&
          !check.rawCardText.includes('"arguments"') &&
          check.quotaCardText.toLowerCase().includes('choose another model') &&
          !check.rawShownByDefault && check.rawToggleExpanded === 'false'
        ) && detailsExpandWorked
      )
    };

    // 20. Simplified Model Picker (Online/Offline, Free/Paid/Any cost, Auto preference) in Light & Dark
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('light', 'google-blue'); window.__gravityAudit.openModelPicker(true);`);
    await settle(500);
    const inspectModelPicker = () => win.webContents.executeJavaScript(`(() => {
      const dialog = document.querySelector('.modal-dialog');
      if (!dialog) return { open: false };
      const text = dialog.innerText || '';
      const buttons = Array.from(dialog.querySelectorAll('button')).map((b) => (b.innerText || '').trim().toLowerCase());
      const select = dialog.querySelector('select[aria-label="Auto model connection preference"]');
      const detailsCount = dialog.querySelectorAll('details').length;
      const overflow = dialog.scrollWidth > dialog.clientWidth + 4;
      return {
        open: true,
        hasAll: buttons.some((b) => /^all\\b/.test(b)),
        hasOnline: buttons.some((b) => /^online\\b/.test(b)),
        hasOffline: buttons.some((b) => /^offline\\b/.test(b)),
        hasAnyCost: buttons.some((b) => /^any cost\\b/.test(b)),
        hasFree: buttons.some((b) => /^free\\b/.test(b)),
        hasPaid: buttons.some((b) => /^paid\\b/.test(b)),
        hasAutoCard: /auto\\s*·\\s*choose a tested model/i.test(text),
        hasPrefSelect: Boolean(select),
        detailsCount,
        overflow,
        hasLegacyPromo: /no login needed|100% unlimited offline/i.test(text),
        bannerCount: dialog.querySelectorAll('[data-testid="gemini-key-tier-banner"]').length,
        duplicateNoticeCount: dialog.querySelectorAll('[data-testid="gemini-active-key-notice"]').length
      };
    })()`);
    const pickerLight = await inspectModelPicker();
    await snap('20-model-picker-light.png');
    await win.webContents.executeJavaScript(`(() => {
      const btn = Array.from(document.querySelectorAll('.modal-dialog button')).find((b) => /^paid\\b/i.test((b.innerText || '').trim()));
      if (btn) btn.click();
    })()`);
    await settle(250);
    const pickerPaid = await win.webContents.executeJavaScript(`(() => {
      const dialog = document.querySelector('.modal-dialog');
      const text = dialog?.innerText || '';
      return {
        hasGeminiModels: /google gemini 4 neon/i.test(text),
        hasKeyTierBanner: dialog?.querySelectorAll('[data-testid="gemini-key-tier-banner"]').length === 1,
        noDuplicateBanner: dialog?.querySelectorAll('[data-testid="gemini-active-key-notice"]').length === 0,
        hasTypeRow: /type:/i.test(text),
        hasBigPickleFreeMislabel: /big pickle free/i.test(text),
        hasExcludedModels: /\b(tidepool-alpha-free|gemini-2\.5-flash-lite|deep-research-preview|gemini-robotics-er-2|devstral:24b|qwen3:1\.7b|qwen2\.5-coder:3b|qwen3:8b|gemma-4-31b|gemma-4-26b|gemini-flash-latest|gemini-helium)\b/i.test(text)
      };
    })()`);
    await snap('22-model-picker-paid.png');
    await win.webContents.executeJavaScript(`(() => {
      const btn = Array.from(document.querySelectorAll('.modal-dialog button')).find((b) => /^any cost\\b/i.test((b.innerText || '').trim()));
      if (btn) btn.click();
    })()`);
    await settle(150);
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('dark', 'emerald');`);
    await settle(250);
    const pickerDark = await inspectModelPicker();
    await snap('21-model-picker-dark.png');
    await win.webContents.executeJavaScript(`window.__gravityAudit.openModelPicker(false);`);
    await settle(150);
    uiE2eResults.modelPickerAudit = {
      light: pickerLight,
      dark: pickerDark,
      paid: pickerPaid,
      pass: Boolean(
        [pickerLight, pickerDark].every((c) =>
          c.open && c.hasAll && c.hasOnline && c.hasOffline &&
          c.hasAnyCost && c.hasFree && c.hasPaid &&
          c.hasAutoCard && c.hasPrefSelect && !c.overflow && !c.hasLegacyPromo &&
          c.duplicateNoticeCount === 0
        ) && pickerPaid.hasTypeRow && !pickerPaid.hasBigPickleFreeMislabel &&
        pickerPaid.hasKeyTierBanner && pickerPaid.noDuplicateBanner
      )
    };
    // 21. Turn Grouping, Zero System-Prompt Leakage & Universal Model Badge
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('light', 'google-blue'); window.__gravityAudit.verifyTurnGroupingAndPromptCleanliness && window.__gravityAudit.verifyTurnGroupingAndPromptCleanliness();`);
    await settle(300);
    const inspectTurnGrouping = () => win.webContents.executeJavaScript(`(() => {
      const userBubbles = document.querySelectorAll('[data-testid="chat-user-message"]');
      const toggles = document.querySelectorAll('[data-testid="turn-activity-toggle"]');
      const modelBadges = document.querySelectorAll('[data-testid="turn-model-badge"]');
      const bodyText = document.querySelector('main.center-stage')?.innerText || '';
      const hasLeakedPrompt = /\\[Active Persona:|\\[AUTONOMOUS EXECUTION MANDATE|\\[Gravity Studio local tool result\\]|\\[QUESTION & INVESTIGATION MODE\\]/i.test(bodyText);
      const hasStuckWorking = /working on your request\\.\\.\\./i.test(bodyText);
      return {
        userBubbleCount: userBubbles.length,
        turnToggleCount: toggles.length,
        modelBadgeCount: modelBadges.length,
        hasLeakedPrompt,
        hasStuckWorking,
        firstUserText: userBubbles[0]?.innerText || ''
      };
    })()`);
    const groupingLight = await inspectTurnGrouping();
    await snap('23-turn-grouping-light.png');
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('dark', 'emerald');`);
    await settle(250);
    const groupingDark = await inspectTurnGrouping();
    await snap('24-turn-grouping-dark.png');
    uiE2eResults.turnGroupingAndPromptCleanliness = {
      light: groupingLight,
      dark: groupingDark,
      pass: Boolean(
        [groupingLight, groupingDark].every((c) =>
          c.userBubbleCount === 1 &&
          c.turnToggleCount === 1 &&
          c.modelBadgeCount >= 1 &&
          !c.hasLeakedPrompt &&
          !c.hasStuckWorking &&
          c.firstUserText.includes('Fix the discount bug')
        )
      )
    };

    // 21b. Appearance Settings Tab (default tab, AG controls, Monokai Dark, Strong contrast, Reset)
    await win.webContents.executeJavaScript(`window.__gravityAudit.setTheme('light', 'google-blue'); window.__gravityAudit.openSettings(true);`);
    await settle(300);
    const appearLightCheck = await win.webContents.executeJavaScript(`(() => {
      const root = document.querySelector('[data-testid="appearance-settings-tab"]');
      const dialog = document.querySelector('.modal-dialog');
      const activeTab = document.querySelector('[data-testid="settings-tab-appearance"]');
      return {
        defaultTabOpen: Boolean(root),
        tabActive: Boolean(activeTab && activeTab.classList.contains('active')),
        hasOverflow: dialog ? dialog.scrollWidth > dialog.clientWidth + 4 : true,
        hasControls: Boolean(
          document.querySelector('[data-testid="appearance-steps-verbose"]') &&
          document.querySelector('[data-testid="appearance-theme-system"]') &&
          document.querySelector('[data-testid="appearance-contrast-strong"]') &&
          document.querySelector('[data-testid="appearance-font-select"]') &&
          document.querySelector('[data-testid="appearance-fontsize-select"]') &&
          document.querySelector('[data-testid="appearance-preset-select"]') &&
          document.querySelector('[data-testid="appearance-hex-background"]') &&
          document.querySelector('[data-testid="appearance-live-preview"]')
        )
      };
    })()`);
    await snap('25-settings-appearance-light.png');

    await win.webContents.executeJavaScript(`(() => {
      document.querySelector('[data-testid="appearance-theme-dark"]')?.click();
    })()`);
    await settle(200);
    await win.webContents.executeJavaScript(`(() => {
      const sel = document.querySelector('[data-testid="appearance-preset-select"]');
      if (sel) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, 'monokai');
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.querySelector('[data-testid="appearance-contrast-strong"]')?.click();
    })()`);
    await settle(300);
    const appearDarkCheck = await win.webContents.executeJavaScript(`(() => {
      const st = getComputedStyle(document.documentElement);
      const dialog = document.querySelector('.modal-dialog');
      return {
        theme: document.documentElement.getAttribute('data-theme'),
        contrast: document.documentElement.getAttribute('data-contrast'),
        surface: st.getPropertyValue('--md-sys-color-surface').trim().toUpperCase(),
        primary: st.getPropertyValue('--md-sys-color-primary').trim().toUpperCase(),
        hasOverflow: dialog ? dialog.scrollWidth > dialog.clientWidth + 4 : true
      };
    })()`);
    await snap('26-settings-appearance-monokai-dark.png');

    await win.webContents.executeJavaScript(`document.querySelector('[data-testid="appearance-reset-btn"]')?.click();`);
    await settle(250);
    const appearResetCheck = await win.webContents.executeJavaScript(`({
      theme: document.documentElement.getAttribute('data-theme'),
      contrast: document.documentElement.getAttribute('data-contrast')
    })`);
    await win.webContents.executeJavaScript(`window.__gravityAudit.openSettings(false);`);
    await settle(150);

    uiE2eResults.appearanceSettings = {
      light: appearLightCheck,
      monokaiDark: appearDarkCheck,
      reset: appearResetCheck,
      pass: Boolean(
        appearLightCheck?.defaultTabOpen &&
          appearLightCheck?.tabActive &&
          !appearLightCheck?.hasOverflow &&
          appearLightCheck?.hasControls &&
          appearDarkCheck?.theme === 'dark' &&
          appearDarkCheck?.contrast === 'strong' &&
          appearDarkCheck?.surface === '#272822' &&
          appearDarkCheck?.primary === '#F92672' &&
          !appearDarkCheck?.hasOverflow &&
          appearResetCheck?.theme === 'light' &&
          appearResetCheck?.contrast === 'default'
      )
    };
    // 21c. Verify .ag-turn-activity-btn grows cleanly when wrapped (no fixed 24px clipping)
    const activityWrapCheck = await win.webContents.executeJavaScript(`(() => {
      const btn = document.createElement('button');
      btn.className = 'ag-turn-activity-btn';
      btn.style.cssText = 'width: 260px; flex-wrap: wrap; row-gap: 4px; margin-left: 0;';
      btn.innerHTML = '<span>READ-ONLY</span><span>Auto → Deploy &amp; Cloud Helper</span><span>Investigate root cause (read-only)...</span><span>Running 1 tool</span><span>7 tools done 1m 0s</span>';
      document.body.appendChild(btn);
      const rect = btn.getBoundingClientRect();
      const clipped = btn.scrollHeight > btn.clientHeight + 2;
      const computedHeight = getComputedStyle(btn).height;
      btn.remove();
      return { height: rect.height, scrollHeight: btn.scrollHeight, computedHeight, clipped };
    })()`);
    uiE2eResults.activityWrapNoClip = {
      ...activityWrapCheck,
      pass: Boolean(activityWrapCheck && !activityWrapCheck.clipped && activityWrapCheck.height > 28)
    };
    // 22. Phase 2: Real Localhost Interactive Browser E2E (fill, click, DOM update, screenshot, error badge, load-error) & OCR UI check
    {
      const http = require('http');
      const localHtml = `<!doctype html><html><head><title>Gravity Browser E2E</title></head><body>
        <h1>Interactive Test App</h1>
        <form id="f"><input id="item" placeholder="Item name" /><button id="addBtn" type="submit">Add Item</button></form>
        <ul id="list"></ul>
        <button id="errBtn" type="button">Trigger Error</button>
        <script>
          document.getElementById('f').addEventListener('submit', (e) => {
            e.preventDefault();
            const val = document.getElementById('item').value.trim();
            if (val) { const li = document.createElement('li'); li.textContent = val; document.getElementById('list').appendChild(li); }
          });
          document.getElementById('errBtn').addEventListener('click', () => { console.error('E2E_SIMULATED_CONSOLE_ERROR'); });
        </script>
      </body></html>`;
      const server = http.createServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(localHtml);
      });
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;
      const appUrl = `http://127.0.0.1:${port}/`;
      let navLoaded = false;
      let fillOk = false;
      let clickOk = false;
      let domUpdated = false;
      let captureOk = false;
      let errorBadgeShown = false;
      let loadErrorShown = false;
      try {
        await win.webContents.executeJavaScript(`window.__gravityAudit && window.__gravityAudit.setRightTab('browser')`);
        await settle(300);
        await win.webContents.executeJavaScript(`(() => {
          const inp = document.querySelector('[data-testid="browser-url-input"]');
          if (inp) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(inp, ${JSON.stringify(appUrl)});
            inp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const go = document.querySelector('[data-testid="browser-go"]');
          if (go) go.click();
        })()`);
        let wvWcId = null;
        for (let i = 0; i < 20; i++) {
          await settle(250);
          const allWc = webContents.getAllWebContents();
          const guest = allWc.find((c) => c.getType() === 'webview' && c.getURL().startsWith(appUrl));
          if (guest && !guest.isLoading()) {
            wvWcId = guest.id;
            navLoaded = true;
            break;
          }
        }
        if (wvWcId !== null) {
          const guest = webContents.fromId(wvWcId);
          const fillRes = await guest.executeJavaScript(`(() => {
            const el = document.querySelector('#item');
            if (!el) return false;
            el.value = 'Denim Jacket';
            el.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
          })()`).catch(() => false);
          fillOk = Boolean(fillRes);
          const clickRes = await guest.executeJavaScript(`(() => {
            const btn = document.querySelector('#addBtn');
            if (!btn) return false;
            btn.click();
            return true;
          })()`).catch(() => false);
          clickOk = Boolean(clickRes);
          await settle(200);
          const listText = await guest.executeJavaScript(`(document.querySelector('#list')?.innerText || '')`).catch(() => '');
          domUpdated = listText.includes('Denim Jacket');
          const shot = await guest.capturePage();
          captureOk = shot.toDataURL().startsWith('data:image/png;base64,');
          await guest.executeJavaScript(`document.querySelector('#errBtn')?.click()`).catch(() => {});
          await settle(300);
          errorBadgeShown = await win.webContents.executeJavaScript(`Boolean(document.querySelector('[data-testid="browser-error-badge"]'))`);
          await snap('25-browser-interactive-local.png');
        }
        // Check unreachable closed high port load-error overlay (real ERR_CONNECTION_REFUSED)
        const closedProbe = http.createServer();
        await new Promise((resolve) => closedProbe.listen(0, '127.0.0.1', resolve));
        const closedPort = closedProbe.address().port;
        await new Promise((resolve) => closedProbe.close(resolve));
        const badUrl = `http://127.0.0.1:${closedPort}/`;
        await win.webContents.executeJavaScript(`(() => {
          const inp = document.querySelector('[data-testid="browser-url-input"]');
          if (inp) {
            const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
            setter.call(inp, ${JSON.stringify(badUrl)});
            inp.dispatchEvent(new Event('input', { bubbles: true }));
          }
          const go = document.querySelector('[data-testid="browser-go"]');
          if (go) go.click();
        })()`);
        for (let i = 0; i < 16; i++) {
          await settle(250);
          loadErrorShown = await win.webContents.executeJavaScript(`Boolean(document.querySelector('[data-testid="browser-load-error"]'))`);
          if (loadErrorShown) break;
        }
        // Check Playwright status badge inside Browser ⋮ menu
        await win.webContents.executeJavaScript(`(() => {
          document.querySelector('[data-testid="browser-more-menu-btn"]')?.click();
        })()`);
        await settle(150);
        await win.webContents.executeJavaScript(`(() => {
          const btn = Array.from(document.querySelectorAll('[data-testid="browser-more-menu"] button')).find((b) => /Ask AI to Click/i.test(b.innerText || ''));
          if (btn) btn.click();
        })()`);
        await settle(200);
        const pwBadgeText = await win.webContents.executeJavaScript(`(document.querySelector('[data-testid="playwright-status-badge"]')?.innerText || '')`);
        uiE2eResults.browserInteractiveAndOcr = {
          navLoaded,
          fillOk,
          clickOk,
          domUpdated,
          captureOk,
          errorBadgeShown,
          loadErrorShown,
          pwBadgePresent: Boolean(pwBadgeText),
          pwBadgeText,
          pass: Boolean(navLoaded && fillOk && clickOk && domUpdated && captureOk && errorBadgeShown && loadErrorShown && pwBadgeText)
        };
      } finally {
        server.close();
      }
    }
  } catch (err) {
    consoleLogs.push({ level: 3, message: 'Audit error: ' + err.message });
    uiE2eResults.error = err.message;
  }

  fs.writeFileSync(path.join(auditDir, 'console.json'), JSON.stringify(consoleLogs, null, 2), 'utf8');
  fs.writeFileSync(path.join(auditDir, 'ui-e2e.json'), JSON.stringify(uiE2eResults, null, 2), 'utf8');
  app.quit();
}

let parityTestRunning = false;

function registerIpc() {
  ipcMain.handle('engine:status', async () => {
    if (!bridge) return { engine: { ok: false }, ollama: { ok: false, models: [] }, mcp: [] };
    return bridge.getStatus();
  });

  async function listEnrichedModels(directory) {
    const result = await bridge.listModels(directory);
    const vaultState = geminiVault?.getPublicState?.();
    const keys = Array.isArray(vaultState?.keys) ? vaultState.keys : [];
    const freeKey = keys.find((k) => k.tier === 'free') || null;
    const paidKey = keys.find((k) => k.tier === 'paid') || null;
    const activeTier = vaultState?.activeTier === 'paid' ? 'paid' : vaultState?.activeTier === 'free' ? 'free' : null;
    const hasFreeKey = Boolean(freeKey);
    const hasPaidKey = Boolean(paidKey);
    const accessTiers = [
      ...(hasFreeKey ? ['free'] : []),
      ...(hasPaidKey ? ['paid'] : [])
    ];
    const models = Array.isArray(result?.models) ? result.models : [];
    const profiles = store?.loadModelCapabilityProfiles?.() || {};
    if (accessTiers.length > 0) {
      for (const model of models) {
        if (model.providerID !== 'google') continue;
        const profile = profiles[model.key];
        const paidTier = profile?.paidTier;
        const zeroFree = Boolean(model.freeTierZeroQuota || profile?.freeTierZeroQuota);
        model.activeAccessTier = activeTier;
        model.freeKeyId = freeKey?.id || null;
        model.freeKeyLabel = freeKey?.label || null;
        model.paidKeyId = paidKey?.id || null;
        model.paidKeyLabel = paidKey?.label || null;
        model.accessSource = 'https://ai.google.dev/gemini-api/docs/pricing';
        if (zeroFree) {
          model.freeTierZeroQuota = true;
          model.hasFreeAccess = false;
          model.hasPaidAccess = hasPaidKey;
          model.accessTiers = hasPaidKey ? ['paid'] : [];
          model.accessClass = 'paid';
          model.accessType = 'paid-api';
          model.isFree = false;
          model.accessLabel = activeTier === 'paid' ? 'Paid only · Paid key active' : 'Paid key required (0 Free quota)';
          model.accessDetails = 'Google AI Studio reports 0 free-tier quota for this model. Switch to your Paid Google key above to use it.';
        } else {
          model.accessTiers = accessTiers;
          model.hasFreeAccess = hasFreeKey;
          model.hasPaidAccess = hasPaidKey;
          model.accessClass = activeTier || accessTiers[0];
          model.accessType = activeTier === 'paid' ? 'paid-api' : 'free-tier';
          model.isFree = hasFreeKey;
          model.accessLabel = activeTier === 'paid'
            ? 'Using Paid key'
            : hasPaidKey
              ? 'Using Free key (Paid ready)'
              : 'Using Free key';
          model.accessDetails = hasFreeKey && hasPaidKey
            ? `Both a Free key (${freeKey.label}) and a Paid key (${paidKey.label}) are saved in Settings → Accounts. Currently active: ${activeTier === 'paid' ? 'Paid (charges may apply)' : 'Free (free-tier limits apply)'}. Free-first safety keeps Paid inactive until you switch.`
            : hasPaidKey
              ? `Using your saved Paid Google key (${paidKey.label}). API requests may incur usage charges; check Google AI Studio billing and current model prices.`
              : `Using your saved Free Google key (${freeKey.label}). Free-tier limits and model eligibility vary; check Google AI Studio current terms.`;
        }
        if (activeTier === 'paid') {
          if (paidTier?.status === 'tested') {
            const paidCodingOk = Boolean(
              paidTier.capabilities?.projectTask?.passed ||
                paidTier.capabilities?.uiEditTask?.passed ||
                Number(paidTier.scores?.coding || 0) >= 100
            );
            const paidChatOk = Boolean(
              paidTier.capabilities?.conversation?.passed &&
                ['specialized', 'research'].includes(model.category)
            );
            model.capabilityTestOutcome = paidCodingOk
              ? 'verified-coding'
              : paidChatOk
                ? 'verified-chat'
                : 'failed';
            model.testedCapabilities = paidTier.capabilities || model.testedCapabilities;
            model.capabilityScore = paidTier.scores || model.capabilityScore;
            model.testedAt = paidTier.testedAt || model.testedAt;
            if (paidTier.summary) {
              const rawSum = String(paidTier.summary);
              model.bestFor = /\{"type":|\\"error\\"|"status"\s*:\s*\d{3}/i.test(rawSum)
                ? paidCodingOk
                  ? 'Verified for coding & project edits on Paid key.'
                  : paidChatOk
                    ? 'Verified for chat on Paid key.'
                    : 'Previous Paid check hit a provider error.'
                : rawSum;
            }
          } else if (zeroFree) {
            model.capabilityTestOutcome = 'untested';
            model.bestFor = 'Ready to use with your active Paid Google key (not yet tested on Paid tier).';
          }
        } else if (zeroFree) {
          model.capabilityTestOutcome = 'paid-only-on-free';
          if (
            paidTier?.capabilities?.projectTask?.passed ||
            Number(paidTier?.scores?.coding || 0) >= 100
          ) {
            model.bestFor = 'Verified working on your Paid key — switch to Paid key above to use (0 Free quota).';
          } else if (
            paidTier?.capabilities?.conversation?.passed &&
            ['specialized', 'research'].includes(model.category)
          ) {
            model.bestFor = 'Chat-only verified on your Paid key — switch to Paid key above to use (0 Free quota).';
          }
        }
      }
    }
    return result;
  }

  ipcMain.handle('engine:models', async (_e, directory) => listEnrichedModels(directory));
  ipcMain.handle('engine:recommend-model', async (_e, payload = {}) => {
    const { recommendModel, AUTO_MODEL_KEY } = require('./modelCapabilityProfiles.cjs');
    const [modelResult, profiles] = await Promise.all([
      listEnrichedModels(payload.projectDir),
      Promise.resolve(store.loadModelCapabilityProfiles())
    ]);
    const models = Array.isArray(modelResult?.models) ? modelResult.models : Array.isArray(modelResult) ? modelResult : [];
    const activeTier = geminiVault?.getPublicState?.()?.activeTier === 'paid' ? 'paid' : 'free';
    return recommendModel({
      models: models.filter((model) => model.key !== AUTO_MODEL_KEY),
      profiles,
      prompt: payload.prompt,
      preference: payload.preference,
      activeGeminiTier: activeTier,
      hasImage: Boolean(payload.hasImage)
    });
  });
  ipcMain.handle('engine:mcp', async (_e, directory) => {
    if (!bridge || !bridge.started) return [];
    return bridge.listMcpServers(directory);
  });

  ipcMain.handle('chat:list-sessions', async (_e, directory) => {
    if (!bridge || !bridge.started) return [];
    return bridge.listSessions(directory);
  });
  ipcMain.handle('chat:create-session', async (_e, payload) => bridge.createSession(payload));
  ipcMain.handle('chat:delete-session', async (_e, sessionID) => bridge.deleteSession(sessionID));
  ipcMain.handle('chat:set-model', async (_e, { sessionID, model }) =>
    bridge.setSessionModel(sessionID, model)
  );
  ipcMain.handle('chat:messages', async (_e, sessionID) => {
    if (!bridge || !bridge.started) return [];
    return bridge.getMessages(sessionID);
  });
  ipcMain.handle('chat:local-tool-activities', async (_e, sessionID) => store.loadLocalToolActivities(sessionID));
  ipcMain.handle('chat:diffs', async (_e, sessionID) => {
    if (!bridge || !bridge.started) return [];
    return bridge.getDiffs(sessionID);
  });
  ipcMain.handle('chat:reply-permission', async (_e, { sessionID, requestID, decision, message }) =>
    bridge.replyPermission(sessionID, requestID, decision, message)
  );
  ipcMain.handle('chat:interrupt', async (_e, sessionID) => bridge.interruptSession(sessionID));
  ipcMain.handle('chat:send-prompt', async (_e, payload) => bridge.sendPromptAndWait(payload));

  // Orchestrator, Side Agents & Artifacts
  ipcMain.handle('orchestrator:run', async (_e, payload) => {
    try {
      return await orchestrator.runTask(payload);
} catch (err) {
      console.error('[orchestrator:run]', err);
      return {
        ok: false,
        error: err?.message || 'Could not complete request.'
      };
    }
  });
  ipcMain.handle('orchestrator:approve-plan', async (_e, { runId, approved, feedback }) =>
    orchestrator.resolvePlanApproval(runId, { approved, feedback })
  );
  ipcMain.handle('orchestrator:cancel', async (_e, runId) => orchestrator.cancelRun(runId));
  ipcMain.handle('orchestrator:list-runs', async (_e, projectDir) =>
    orchestrator.listOrchestrationRuns(projectDir)
  );
  ipcMain.handle('side-agents:list', async (_e, projectDir) =>
    orchestrator.listSideAgents(projectDir)
  );
  ipcMain.handle('side-agents:clear', async (_e, projectDir) =>
    orchestrator.clearSideAgents(projectDir)
  );
  ipcMain.handle('side-agents:spawn', async (_e, payload) =>
    orchestrator.spawnSideAgent(payload)
  );
  ipcMain.handle('side-agents:message', async (_e, payload) =>
    orchestrator.messageSideAgent(payload)
  );
  ipcMain.handle('side-agents:stop', async (_e, sideAgentId) =>
    orchestrator.stopSideAgent(sideAgentId)
  );
  ipcMain.handle('artifacts:list', async (_e, projectDir) => store.listArtifacts(projectDir));
  ipcMain.handle('artifacts:save', async (_e, { projectDir, title, kind, content }) =>
    store.saveArtifact(projectDir, { title, kind, content })
  );
  ipcMain.handle('artifacts:delete', async (_e, { projectDir, artifactId }) =>
    store.deleteArtifact(projectDir, artifactId)
  );

  // Verification Gate, Git & Parity Dashboard
  ipcMain.handle('verifier:run', async (_e, { projectDir, effort }) =>
    verifier.runVerificationGate(projectDir, effort)
  );
  ipcMain.handle('verifier:diff', async (_e, projectDir) => verifier.getFullGitDiff(projectDir));
  ipcMain.handle('verifier:checkpoint', async (_e, { projectDir, label }) =>
    verifier.createGitCheckpoint(projectDir, label)
  );
  ipcMain.handle('parity:get-dashboard', async () => ({
    matrix: store.loadParityMatrix(),
    telemetry: store.loadTelemetry(),
    testResults: store.loadTestResults()
  }));
  ipcMain.handle('parity:run-tests', async () => {
    if (parityTestRunning) {
      return {
        alreadyRunning: true,
        testResults: store.loadTestResults(),
        output: 'Regression suite is already running.'
      };
    }
    parityTestRunning = true;
    return new Promise((resolve) => {
      const child = spawn(
        'node',
        [path.join(APP_ROOT, 'scripts', 'run_regression_suite.mjs'), '--quick'],
        { cwd: APP_ROOT, windowsHide: true }
      );
      let output = '';
      let settled = false;
      const finish = (payload) => {
        if (settled) return;
        settled = true;
        parityTestRunning = false;
        resolve(payload);
      };
      const timer = setTimeout(() => {
        if (process.platform === 'win32' && child.pid) {
          spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        } else {
          try { child.kill('SIGTERM'); } catch {}
        }
        finish({
          testResults: store.loadTestResults(),
          output: output + '\n[Regression tests timed out after 180s]'
        });
      }, 180000);
      child.stdout.on('data', (d) => (output += d.toString('utf8')));
      child.stderr.on('data', (d) => (output += d.toString('utf8')));
      child.on('error', (err) => {
        clearTimeout(timer);
        finish({
          testResults: store.loadTestResults(),
          output: err.message
        });
      });
      child.on('close', () => {
        clearTimeout(timer);
        finish({
          testResults: store.loadTestResults(),
          output
        });
      });
    });
  });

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
    const seenSlugs = new Set(localSkills.map((s) => String(s.slug || '').toLowerCase()));
    let builtinSkills = [];
    try {
      const fromEngine = await bridge.listBuiltinSkills(projectDir);
      builtinSkills = fromEngine
        .filter((s) => s.path && s.path.startsWith('skill://'))
        .filter((s) => {
          const slug = String(s.id || '').toLowerCase();
          if (!slug || seenSlugs.has(slug)) return false;
          seenSlugs.add(slug);
          return true;
        })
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
  ipcMain.handle('files:index', async (_e, dirPath) => store.listAllWorkspaceFiles(dirPath));
  ipcMain.handle('files:read', async (_e, filePath) => {
    const safePath = assertSafeWorkspaceFileAccess(filePath, { allowReadOnlyArtifact: true });
    return store.readTextFile(safePath);
  });
  ipcMain.handle('files:read-data-url', async (_e, filePath) => {
    const safePath = assertSafeWorkspaceFileAccess(filePath, { allowReadOnlyArtifact: true });
    if (!fs.existsSync(safePath)) {
      throw new Error('File not found');
    }
    const stat = fs.statSync(safePath);
    if (stat.size > 8 * 1024 * 1024) {
      throw new Error('Image exceeds 8 MB preview limit');
    }
    const ext = path.extname(safePath).toLowerCase();
    const mimeMap = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml'
    };
    const mime = mimeMap[ext];
    if (!mime) {
      throw new Error(`Unsupported image extension: ${ext}`);
    }
    const buf = fs.readFileSync(safePath);
    return {
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
      label: path.basename(safePath),
      fullPath: safePath
    };
  });
  ipcMain.handle('files:write', async (_e, { filePath, content }) => {
    const safePath = assertSafeWorkspaceFileAccess(filePath, { allowReadOnlyArtifact: false });
    return store.writeTextFile(safePath, content);
  });
  ipcMain.handle('files:create', async (_e, { dirPath, relativePath, initialContent }) =>
    store.createNewFile(dirPath, relativePath, initialContent)
  );
  ipcMain.handle('files:delete', async (_e, { projectDir, filePath }) =>
    store.deleteFile(projectDir, filePath)
  );
  ipcMain.handle('files:reveal', async (_e, targetPath) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('terminal:run', async (_e, { projectDir, command }) =>
    terminal.runCommand(projectDir, command, (chunk) => {
      emitToRenderer({ type: 'terminal-output', ...chunk });
    })
  );
  ipcMain.handle('terminal:kill', async (_e, projectDir) => terminal.killCommand(projectDir));

  ipcMain.handle('worktree:list', async (_e, projectDir) => worktrees.listWorktrees(projectDir));
  ipcMain.handle('worktree:create', async (_e, { projectDir, label }) =>
    worktrees.createWorktree(projectDir, label)
  );
  ipcMain.handle('worktree:diff', async (_e, worktreePath) =>
    worktrees.getWorktreeDiff(worktreePath)
  );
  ipcMain.handle('worktree:remove', async (_e, { projectDir, worktreePath }) =>
    worktrees.removeWorktree(projectDir, worktreePath)
  );
  ipcMain.handle('worktree:apply', async (_e, { projectDir, worktreePath }) =>
    worktrees.applyWorktree(projectDir, worktreePath)
  );

  ipcMain.handle('git:branch', async (_e, projectDir) => {
    const isGit = await verifier.isGitRepo(projectDir);
    if (!isGit) return { isGit: false, branch: '', dirtyCount: 0 };
    const execGit = (args) =>
      new Promise((resolve) => {
        execFile('git', args, { cwd: projectDir, windowsHide: true, timeout: 5000 }, (err, out) =>
          resolve(err ? '' : String(out || '').trim())
        );
      });
    const [branch, status] = await Promise.all([
      execGit(['rev-parse', '--abbrev-ref', 'HEAD']),
      execGit(['status', '--short'])
    ]);
    return {
      isGit: true,
      branch: branch || 'HEAD',
      dirtyCount: status ? status.split(/\r?\n/).filter(Boolean).length : 0
    };
  });

  ipcMain.handle('browser:inspect-dom', async (_e, webContentsId) => {
    const wc = webContents.fromId(Number(webContentsId));
    if (!wc || wc.isDestroyed()) throw new Error('Browser view is not ready yet');
    const img = await wc.capturePage();
    const screenshotDataUrl = img.toDataURL();
    let dom = {};
    try {
      dom = await wc.executeJavaScript(`(() => {
        const brokenImages = Array.from(document.querySelectorAll('img'))
          .filter(img => !img.complete || img.naturalWidth === 0)
          .map(img => img.getAttribute('src') || '(inline img)')
          .slice(0, 10);
        const headings = Array.from(document.querySelectorAll('h1,h2,h3'))
          .slice(0, 8)
          .map(el => el.innerText.trim())
          .filter(Boolean);
        return {
          url: location.href,
          title: document.title,
          viewport: { width: window.innerWidth, height: window.innerHeight },
          buttonCount: document.querySelectorAll('button').length,
          linkCount: document.querySelectorAll('a').length,
          inputCount: document.querySelectorAll('input,textarea,select').length,
          brokenImages,
          headings,
          summary: (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 1400)
        };
      })()`);
    } catch {}
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      summary: '',
      ...dom,
      screenshotDataUrl
    };
  });

  ipcMain.handle('plugins:config-preview', async () => integrations.getRedactedConfigPreview());
  ipcMain.handle('engine:restart', async () => {
    try {
      bridge.stop();
      await bridge.start();
      emitToRenderer({ type: 'engine-ready' });
      return { ok: true };
} catch (err) {
      return { ok: false, error: err?.message || 'Restart failed' };
    }
  });

  ipcMain.handle('store:export-settings', async () => store.exportSettingsJson());
  ipcMain.handle('store:import-settings', async (_e, rawJson) => store.importSettingsJson(rawJson));
  ipcMain.handle('store:open-data-dir', async () => {
    const dataDir = path.join(APP_ROOT, 'data');
    if (fs.existsSync(dataDir)) {
      await shell.openPath(dataDir);
      return true;
    }
    return false;
  });
  ipcMain.handle('telemetry:reset', async () => store.resetTelemetry());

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

  ipcMain.handle('browser:click', async (_e, { webContentsId, selector, text } = {}) => {
    const wc = webContents.fromId(Number(webContentsId));
    if (!wc || wc.isDestroyed()) throw new Error('Browser view is not ready yet');
    const res = await wc.executeJavaScript(`((sel, txt) => {
      let el = null;
      if (sel) el = document.querySelector(sel);
      if (!el && txt) {
        const needle = String(txt).trim().toLowerCase();
        const nodes = Array.from(document.querySelectorAll('button,a,input[type="submit"],input[type="button"],[role="button"]'));
        el = nodes.find((n) => ((n.innerText || n.value || n.getAttribute('aria-label') || '').trim().toLowerCase().includes(needle)));
      }
      if (!el) return { ok: false, error: 'Element not found' };
      el.scrollIntoView({ block: 'center' });
      el.click();
      return { ok: true, tag: el.tagName, text: (el.innerText || el.value || '').trim().slice(0, 120) };
    })(${JSON.stringify(selector || '')}, ${JSON.stringify(text || '')})`);
    return res;
  });

  ipcMain.handle('browser:fill', async (_e, { webContentsId, selector, value, submit = false } = {}) => {
    const wc = webContents.fromId(Number(webContentsId));
    if (!wc || wc.isDestroyed()) throw new Error('Browser view is not ready yet');
    const res = await wc.executeJavaScript(`((sel, val, doSubmit) => {
      const el = document.querySelector(sel);
      if (!el) return { ok: false, error: 'Input not found: ' + sel };
      el.focus();
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, String(val));
      else el.value = String(val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (doSubmit) {
        if (el.form && typeof el.form.requestSubmit === 'function') el.form.requestSubmit();
        else if (el.form) el.form.submit();
        else el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      }
      return { ok: true, value: String(el.value) };
    })(${JSON.stringify(selector || '')}, ${JSON.stringify(value ?? '')}, ${Boolean(submit)})`);
    return res;
  });

  ipcMain.handle('browser:wait-for', async (_e, { webContentsId, selector, text, timeoutMs = 5000 } = {}) => {
    const wc = webContents.fromId(Number(webContentsId));
    if (!wc || wc.isDestroyed()) throw new Error('Browser view is not ready yet');
    const deadline = Date.now() + Math.max(250, Math.min(20000, Number(timeoutMs) || 5000));
    while (Date.now() < deadline) {
      const found = await wc.executeJavaScript(`((sel, txt) => {
        if (sel && document.querySelector(sel)) return true;
        if (txt && (document.body?.innerText || '').includes(txt)) return true;
        return false;
      })(${JSON.stringify(selector || '')}, ${JSON.stringify(text || '')})`).catch(() => false);
      if (found) return { ok: true };
      await new Promise((r) => setTimeout(r, 150));
    }
    return { ok: false, error: 'Timed out waiting for element/text.' };
  });

  // Managed Local OCR & Document Tools IPC
  ipcMain.handle('doc:status', async (_e, opts) => docEngine.getDocRuntimeStatus({ force: Boolean(opts?.force) }));
  ipcMain.handle('doc:setup-runtime', async () =>
    docEngine.setupDocRuntime((progress) => emitToRenderer({ type: 'doc-setup-progress', ...progress }))
  );
  ipcMain.handle('doc:run-ocr', async (_e, payload = {}) => {
    const safeInput = assertSafeWorkspaceFileAccess(payload.inputPath, { allowReadOnlyArtifact: true });
    const exportTextPath = payload.exportTextPath
      ? assertSafeWorkspaceFileAccess(payload.exportTextPath, { allowReadOnlyArtifact: false })
      : '';
    const exportSearchablePdfPath = payload.exportSearchablePdfPath
      ? assertSafeWorkspaceFileAccess(payload.exportSearchablePdfPath, { allowReadOnlyArtifact: false })
      : '';
    return docEngine.runOcr({
      jobId: payload.jobId || null,
      inputPath: safeInput,
      exportTextPath,
      exportSearchablePdfPath,
      dpi: payload.dpi || 200,
      lowConfidenceThreshold: payload.lowConfidenceThreshold || 0.72,
      onProgress: (progress) => emitToRenderer({ type: 'doc-ocr-progress', ...progress })
    });
  });
  ipcMain.handle('doc:cancel-ocr', async (_e, jobId) => docEngine.cancelOcr(jobId));
  ipcMain.handle('doc:extract-pdf', async (_e, inputPath) =>
    docEngine.extractPdfText(assertSafeWorkspaceFileAccess(inputPath, { allowReadOnlyArtifact: true }))
  );
  ipcMain.handle('doc:create-pdf', async (_e, { outputPath, spec } = {}) =>
    docEngine.createPdf(assertSafeWorkspaceFileAccess(outputPath, { allowReadOnlyArtifact: false }), spec || {})
  );
  ipcMain.handle('doc:create-xlsx', async (_e, { outputPath, spec } = {}) =>
    docEngine.createXlsx(assertSafeWorkspaceFileAccess(outputPath, { allowReadOnlyArtifact: false }), spec || {})
  );
  ipcMain.handle('doc:read-xlsx', async (_e, inputPath) =>
    docEngine.readXlsx(assertSafeWorkspaceFileAccess(inputPath, { allowReadOnlyArtifact: true }))
  );
  ipcMain.handle('doc:create-docx', async (_e, { outputPath, spec } = {}) =>
    docEngine.createDocx(assertSafeWorkspaceFileAccess(outputPath, { allowReadOnlyArtifact: false }), spec || {})
  );
  ipcMain.handle('doc:edit-docx', async (_e, { inputPath, outputPath, spec } = {}) =>
    docEngine.editDocx(
      assertSafeWorkspaceFileAccess(inputPath, { allowReadOnlyArtifact: true }),
      outputPath ? assertSafeWorkspaceFileAccess(outputPath, { allowReadOnlyArtifact: false }) : '',
      spec || {}
    )
  );
  ipcMain.handle('doc:read-docx', async (_e, inputPath) =>
    docEngine.readDocx(assertSafeWorkspaceFileAccess(inputPath, { allowReadOnlyArtifact: true }))
  );

  ipcMain.handle('shell:open-external', async (_e, url) => {
    if (url && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });

  ipcMain.handle('shell:open-path', async (_e, dirPath) => {
    if (dirPath && fs.existsSync(dirPath)) {
      await shell.openPath(dirPath);
      return true;
    }
    return false;
  });

  ipcMain.handle('app:info', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
    return {
      version: pkg.version || '1.0.0',
      name: 'Gravity Studio',
      electron: process.versions.electron,
      platform: process.platform
    };
  });

  ipcMain.handle('app:check-updates', async () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(APP_ROOT, 'package.json'), 'utf8'));
    const gitExec = (args) =>
      new Promise((resolve) => {
        execFile('git', args, { cwd: APP_ROOT, windowsHide: true, timeout: 5000 }, (err, out) => {
          resolve(err ? '' : String(out || '').trim());
        });
      });
    const [commit, branch, dirty] = await Promise.all([
      gitExec(['rev-parse', '--short', 'HEAD']),
      gitExec(['rev-parse', '--abbrev-ref', 'HEAD']),
      gitExec(['status', '--short'])
    ]);
    return {
      currentVersion: pkg.version || '1.0.0',
      gitCommit: commit || 'local',
      gitBranch: branch || 'master',
      status: dirty ? 'changes-available' : 'up-to-date',
      message: dirty
        ? `Running v${pkg.version} (${commit || 'local'}) with ${dirty.split(/\r?\n/).filter(Boolean).length} local change(s).`
        : `Gravity Studio v${pkg.version} (${commit || 'local'} on ${branch || 'master'}) is up to date.`,
      checkedAt: Date.now()
    };
  });

  ipcMain.handle('project-doc:read', async (_e, { projectDir, filename }) =>
    store.readProjectDoc(projectDir, filename)
  );
  ipcMain.handle('project-doc:write', async (_e, { projectDir, filename, content }) =>
    store.writeProjectDoc(projectDir, filename, content)
  );

  async function restartBridgeIfIdle() {
    if (!bridge || isAuditMode) return false;
    if (orchestrator && orchestrator.activeRuns && orchestrator.activeRuns.size > 0) {
      return false;
    }
    try {
      bridge.stop();
      await bridge.start();
      await bridge.listMcpServers(APP_ROOT).catch(() => []);
      emitToRenderer({ type: 'engine-ready' });
      return true;
    } catch {
      return false;
    }
  }

  ipcMain.handle('plugins:list', async (_e, opts) =>
    integrations.listPlugins({
      bridge,
      directory: (opts && opts.directory) || APP_ROOT,
      liveProbe: Boolean(opts && opts.liveProbe),
      warmUp: Boolean(opts && opts.warmUp)
    })
  );
  ipcMain.handle('plugins:warm-mcp', async (_e, directory) => {
    const targetDir = directory || APP_ROOT;
    const pw = await integrations.ensurePlaywrightMcpReady({ bridge, directory: targetDir });
    const list = await integrations.listPlugins({ bridge, directory: targetDir, liveProbe: false, warmUp: true });
    return { ...list, playwrightReady: pw };
  });
  ipcMain.handle('plugins:toggle-mcp', async (_e, { pluginId, enabled, directory }) => {
    const targetDir = directory || APP_ROOT;
    const res = await integrations.togglePluginMcp(pluginId, enabled, {
      bridge,
      directory: targetDir
    });
    if (res?.ok && (await restartBridgeIfIdle())) {
      await new Promise((r) => setTimeout(r, 1200));
      const refreshed = await integrations.listPlugins({
        bridge,
        directory: targetDir,
        liveProbe: true
      });
      return { ...res, ...refreshed, needsRestart: false, autoRestarted: true };
    }
    return res;
  });
  ipcMain.handle('plugins:connect-token', async (_e, { pluginId, token, directory }) => {
    const targetDir = directory || APP_ROOT;
    const res = await integrations.connectPluginToken(pluginId, token, store, {
      bridge,
      directory: targetDir
    });
    if (res?.ok && (await restartBridgeIfIdle())) {
      await new Promise((r) => setTimeout(r, 1200));
      const refreshed = await integrations.listPlugins({
        bridge,
        directory: targetDir,
        liveProbe: true
      });
      return { ...res, ...refreshed, needsRestart: false, autoRestarted: true };
    }
    return res;
  });
  ipcMain.handle('plugins:github-login', async () => integrations.launchGitHubBrowserLogin());
  ipcMain.handle('plugins:add-custom', async (_e, payload) => {
    const targetDir = (payload && payload.directory) || APP_ROOT;
    const res = await integrations.addCustomMcp(payload, {
      bridge,
      directory: targetDir
    });
    if (res?.ok && (await restartBridgeIfIdle())) {
      return {
        ...res,
        ...(await integrations.listPlugins({ bridge, directory: targetDir, liveProbe: false })),
        needsRestart: false,
        autoRestarted: true
      };
    }
    return res;
  });
  ipcMain.handle('plugins:remove-custom', async (_e, name) => {
    const res = await integrations.removeCustomMcp(name, { bridge, directory: APP_ROOT });
    if (res?.ok && (await restartBridgeIfIdle())) {
      return {
        ...res,
        ...(await integrations.listPlugins({ bridge, directory: APP_ROOT, liveProbe: false })),
        needsRestart: false,
        autoRestarted: true
      };
    }
    return res;
  });

  ipcMain.handle('provider:key-status', async () => {
    const hasEnv = (name) => Boolean(process.env[name] && String(process.env[name]).trim());
    return {
      openrouter: hasEnv('OPENROUTER_API_KEY'),
      groq: hasEnv('GROQ_API_KEY'),
      google: Boolean(
        (geminiVault && (geminiVault.getPublicState?.()?.keys || []).length > 0) ||
          hasEnv('GOOGLE_GENERATIVE_AI_API_KEY') ||
          hasEnv('GEMINI_API_KEY')
      )
    };
  });

  ipcMain.handle('provider:connect-key', async (_e, { providerId, key }) => {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) throw new Error('API key cannot be empty');

    if (providerId === 'google' && geminiVault) {
      const added = geminiVault.addKey({ key: cleanKey, tier: 'free', activateNow: true });
      await applyActiveGeminiKey(added.entry, added.rawKey, { restartBridge: true });
      return { ok: true, vault: added.state };
    }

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

    // Restart engine cleanly so opencode serve picks up newly saved env keys right away
    try {
      bridge.stop();
      await bridge.start();
      emitToRenderer({ type: 'engine-ready' });
    } catch {}
    return { ok: true };
  });

  // Multi-Key Gemini Vault (Free first, Paid protected / 1-click switch)
  ipcMain.handle('gemini-keys:list', async () => {
    if (!geminiVault) return null;
    return geminiVault.getPublicState();
  });

  ipcMain.handle('gemini-keys:add', async (_e, payload = {}) => {
    if (!geminiVault) throw new Error('Gemini vault not initialized');
    const res = geminiVault.addKey(payload || {});
    if (res.activated) {
      await applyActiveGeminiKey(res.entry, res.rawKey, { restartBridge: true });
    } else {
      emitToRenderer({ type: 'gemini-vault-updated', vault: res.state });
    }
    return { ok: true, activated: res.activated, entry: res.entry, vault: geminiVault.getPublicState() };
  });

  ipcMain.handle('gemini-keys:activate', async (_e, { keyId } = {}) => {
    if (!geminiVault) throw new Error('Gemini vault not initialized');
    const res = geminiVault.setActiveKey(keyId);
    await applyActiveGeminiKey(res.entry, res.rawKey, { restartBridge: true });
    return { ok: true, entry: res.entry, vault: geminiVault.getPublicState() };
  });

  ipcMain.handle('gemini-keys:remove', async (_e, { keyId } = {}) => {
    if (!geminiVault) throw new Error('Gemini vault not initialized');
    const res = geminiVault.removeKey(keyId);
    if (res.activeChanged && res.rawKey) {
      await applyActiveGeminiKey(res.activeEntry, res.rawKey, { restartBridge: true });
    } else {
      emitToRenderer({ type: 'gemini-vault-updated', vault: res.state });
    }
    return { ok: true, vault: geminiVault.getPublicState() };
  });

  ipcMain.handle('gemini-keys:update-policy', async (_e, patch = {}) => {
    if (!geminiVault) throw new Error('Gemini vault not initialized');
    const vault = geminiVault.updatePolicy(patch || {});
    emitToRenderer({ type: 'gemini-vault-updated', vault });
    return { ok: true, vault };
  });

  // Local Ollama Model Downloader & Registry
  ipcMain.handle('ollama:catalog', async () => ollamaManager.getLocalModelCatalog());
  ipcMain.handle('ollama:start', async () => {
    const result = await ollamaManager.startOllamaService();
    if (result?.ok && bridge) {
      try {
        await ollamaManager.syncOllamaModelsToOpenCodeConfig();
        if (bridge.activeRequestCount === 0) {
          bridge.stop();
          await bridge.start();
          emitToRenderer({ type: 'engine-ready' });
        }
} catch (err) {
        return { ...result, warning: `Ollama is reachable, but the model list could not refresh: ${err?.message || err}` };
      }
    }
    return result;
  });
  ipcMain.handle('ollama:pull', async (_e, tag) => {
    const res = await ollamaManager.pullLocalModel(tag, (progress) => {
      emitToRenderer({ type: 'ollama-pull-progress', ...progress });
    });
    if (res?.ok && bridge) {
      try {
        if (bridge.activeRequestCount === 0) {
          bridge.stop();
          await bridge.start();
          emitToRenderer({ type: 'engine-ready' });
        }
      } catch {}
    }
    return res;
  });
  ipcMain.handle('ollama:cancel-pull', async (_e, tag) => ollamaManager.cancelLocalModelPull(tag));
  ipcMain.handle('ollama:delete', async (_e, tag) => {
    const res = await ollamaManager.deleteLocalModel(tag);
    if (res?.ok && bridge) {
      try {
        if (bridge.activeRequestCount === 0) {
          bridge.stop();
          await bridge.start();
          emitToRenderer({ type: 'engine-ready' });
        }
      } catch {}
    }
    return res;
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
  // Allow microphone dictation permissions strictly inside Gravity Studio main window
  try {
    const isMainWc = (wc) => Boolean(mainWindow && !mainWindow.isDestroyed() && wc && wc.id === mainWindow.webContents.id);
    const allowedPerms = new Set(['media', 'audioCapture', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
    session.defaultSession.setPermissionCheckHandler((wc, permission) => {
      if (!allowedPerms.has(permission)) return false;
      if (permission === 'media' || permission === 'audioCapture') {
        return isMainWc(wc);
      }
      return true;
    });
    session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
      if (permission === 'media' || permission === 'audioCapture') {
        callback(isMainWc(wc));
      } else if (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write' || permission === 'fullscreen') {
        callback(true);
      } else {
        callback(false);
      }
    });
  } catch {}

  app.on('web-contents-created', (_event, contents) => {
    try {
      if (contents.getType() === 'webview') {
        contents.setWindowOpenHandler(({ url }) => {
          if (url && /^https?:\/\//i.test(url)) {
            emitToRenderer({ type: 'browser-open-url', url });
          } else if (url && /^(file|javascript|vbscript):/i.test(url)) {
            emitToRenderer({ type: 'browser-blocked-url', url });
          }
          return { action: 'deny' };
        });
        contents.on('will-navigate', (navEvent, url) => {
          if (/^(file|javascript|vbscript):/i.test(String(url || ''))) {
            navEvent.preventDefault();
            emitToRenderer({ type: 'browser-blocked-url', url });
          }
        });
      }
    } catch {}
  });

  store = new StudioStore();
  store.recoverInterruptedLocalToolActivities?.();
  geminiVault = new GeminiKeyVault();
  const vaultBoot = geminiVault.bootstrapFromEnv(process.env);
  if (isPaidModelAuditMode) {
    try {
      const { runPaidModelAudit } = require('./paidModelAudit.cjs');
      await runPaidModelAudit({ appRoot: APP_ROOT, geminiVault });
} catch (err) {
      console.error('PAID_AUDIT_ERROR:', err?.message || err);
    }
    app.quit();
    return;
  }
  if (vaultBoot.rawKey) {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = vaultBoot.rawKey;
    process.env.GEMINI_API_KEY = vaultBoot.rawKey;
  }
  bridge = new OpencodeBridge({
    cwd: APP_ROOT,
    onEvent: emitToRenderer,
    onGoogleQuotaExhausted: async ({ error, allowPaid, inFlightCount }) => {
      if (!geminiVault) return { switched: false };
      const cur = geminiVault.getActiveRawKey();
      if (cur?.entry?.id) {
        geminiVault.markKeyQuotaExhausted(
          cur.entry.id,
          20 * 60 * 1000,
          typeof error === 'string' ? error : JSON.stringify(error || '')
        );
      }
      const rot = geminiVault.pickNextAvailableKey({
        allowPaid: Boolean(allowPaid),
        excludeKeyId: cur?.entry?.id || null
      });
      if (rot.switched && rot.rawKey) {
        await applyActiveGeminiKey(rot.entry, rot.rawKey, {
          restartBridge: (inFlightCount || 0) <= 1
        });
      } else {
        emitToRenderer({ type: 'gemini-vault-updated', vault: geminiVault.getPublicState() });
      }
      return rot;
    }
  });
  orchestrator = new GravityOrchestrator({
    bridge,
    store,
    onEvent: emitToRenderer
  });
  registerIpc();
  await createWindow();

  if (!isAuditMode) {
    try {
      integrations.ensureMcpDirectToolMode();
    } catch {}
    bridge.start().then(async () => {
      if (vaultBoot.rawKey) {
        await bridge.connectProviderKey('google', vaultBoot.rawKey, vaultBoot.activeEntry?.label).catch(() => {});
        bridge.clearProviderCooldowns('google');
      }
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
