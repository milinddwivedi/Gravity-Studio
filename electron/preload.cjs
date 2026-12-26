const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gravityAPI', {
  // Runtime Metadata & Window Controls
  isElectron: true,
  platform: process.platform,
  setTitleBarOverlay: (opts) => ipcRenderer.invoke('window:set-titlebar-overlay', opts),

  // Engine & Models
  getStatus: () => ipcRenderer.invoke('engine:status'),
  restartEngine: () => ipcRenderer.invoke('engine:restart'),
  listModels: (directory) => ipcRenderer.invoke('engine:models', directory),
  recommendModel: (payload) => ipcRenderer.invoke('engine:recommend-model', payload),
  listMcpServers: (directory) => ipcRenderer.invoke('engine:mcp', directory),

  // Sessions & Chat
  listSessions: (directory) => ipcRenderer.invoke('chat:list-sessions', directory),
  createSession: (payload) => ipcRenderer.invoke('chat:create-session', payload),
  deleteSession: (sessionID) => ipcRenderer.invoke('chat:delete-session', sessionID),
  setSessionModel: (payload) => ipcRenderer.invoke('chat:set-model', payload),
  getMessages: (sessionID) => ipcRenderer.invoke('chat:messages', sessionID),
  getLocalToolActivities: (sessionID) => ipcRenderer.invoke('chat:local-tool-activities', sessionID),
  getDiffs: (sessionID) => ipcRenderer.invoke('chat:diffs', sessionID),
  replyPermission: (payload) => ipcRenderer.invoke('chat:reply-permission', payload),
  interruptSession: (sessionID) => ipcRenderer.invoke('chat:interrupt', sessionID),
  sendPrompt: (payload) => ipcRenderer.invoke('chat:send-prompt', payload),
  forkSession: (payload) => ipcRenderer.invoke('chat:fork-session', payload),
  compactSession: (payload) => ipcRenderer.invoke('chat:compact-session', payload),

  // Multi-Model Orchestration, Side Agents & Artifacts
  runOrchestratedTask: (payload) => ipcRenderer.invoke('orchestrator:run', payload),
  approvePlan: (payload) => ipcRenderer.invoke('orchestrator:approve-plan', payload),
  injectMidRunFollowUp: (payload) => ipcRenderer.invoke('orchestrator:inject-followup', payload),
  cancelOrchestration: (runId) => ipcRenderer.invoke('orchestrator:cancel', runId),
  listOrchestrationRuns: (projectDir) => ipcRenderer.invoke('orchestrator:list-runs', projectDir),
  listSideAgents: (projectDir) => ipcRenderer.invoke('side-agents:list', projectDir),
  clearSideAgents: (projectDir) => ipcRenderer.invoke('side-agents:clear', projectDir),
  spawnSideAgent: (payload) => ipcRenderer.invoke('side-agents:spawn', payload),
  messageSideAgent: (payload) => ipcRenderer.invoke('side-agents:message', payload),
  stopSideAgent: (sideAgentId) => ipcRenderer.invoke('side-agents:stop', sideAgentId),
  startSwarm: (payload) => ipcRenderer.invoke('swarm:start', payload),
  listSwarms: (opts) => ipcRenderer.invoke('swarm:list', opts),
  getSwarm: (swarmId) => ipcRenderer.invoke('swarm:get', swarmId),
  messageSwarm: (payload) => ipcRenderer.invoke('swarm:message', payload),
  addSwarmWorker: (payload) => ipcRenderer.invoke('swarm:add-worker', payload),
  stopSwarmWorker: (payload) => ipcRenderer.invoke('swarm:stop-worker', payload),
  stopSwarm: (swarmId) => ipcRenderer.invoke('swarm:stop', swarmId),
  clearSwarms: (projectDir) => ipcRenderer.invoke('swarm:clear', projectDir),
  saveLearning: (payload) => ipcRenderer.invoke('learn:save', payload),
  listLearnings: (opts) => ipcRenderer.invoke('learn:list', opts),
  toggleLearning: (payload) => ipcRenderer.invoke('learn:toggle', payload),
  updateLearning: (payload) => ipcRenderer.invoke('learn:update', payload),
  deleteLearning: (id) => ipcRenderer.invoke('learn:delete', id),
  extractLearnings: (payload) => ipcRenderer.invoke('learn:extract', payload),
  listArtifacts: (projectDir) => ipcRenderer.invoke('artifacts:list', projectDir),
  saveArtifact: (payload) => ipcRenderer.invoke('artifacts:save', payload),
  deleteArtifact: (payload) => ipcRenderer.invoke('artifacts:delete', payload),

  // Verification Gate, Git & Parity Dashboard
  runVerificationGate: (payload) => ipcRenderer.invoke('verifier:run', payload),
  getFullGitDiff: (projectDir) => ipcRenderer.invoke('verifier:diff', projectDir),
  createGitCheckpoint: (payload) => ipcRenderer.invoke('verifier:checkpoint', payload),
  getParityDashboard: () => ipcRenderer.invoke('parity:get-dashboard'),
  runRegressionTests: () => ipcRenderer.invoke('parity:run-tests'),

  // Events from main
  onEngineEvent: (callback) => {
    const listener = (_event, data) => callback(data);
    ipcRenderer.on('engine:event', listener);
    return () => ipcRenderer.removeListener('engine:event', listener);
  },

  // Projects, Notes, Agents, Settings
  getState: () => ipcRenderer.invoke('store:get-state'),
  updateState: (patch) => ipcRenderer.invoke('store:update-state', patch),
  pickFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  pickFiles: () => ipcRenderer.invoke('dialog:pick-files'),
  stageAttachments: (items) => ipcRenderer.invoke('attachments:stage', items),
  readAttachmentPreview: (stagedPath) => ipcRenderer.invoke('attachments:read-preview', stagedPath),
  getQuickChatsInfo: () => ipcRenderer.invoke('quick-chats:info'),
  exportSettings: () => ipcRenderer.invoke('store:export-settings'),
  importSettings: (rawJson) => ipcRenderer.invoke('store:import-settings', rawJson),
  openDataDir: () => ipcRenderer.invoke('store:open-data-dir'),
  resetTelemetry: () => ipcRenderer.invoke('telemetry:reset'),

  // Terminal & Git Worktrees
  runTerminalCommand: (payload) => ipcRenderer.invoke('terminal:run', payload),
  killTerminalCommand: (projectDir) => ipcRenderer.invoke('terminal:kill', projectDir),
  listWorktrees: (projectDir) => ipcRenderer.invoke('worktree:list', projectDir),
  createWorktree: (payload) => ipcRenderer.invoke('worktree:create', payload),
  getWorktreeDiff: (worktreePath) => ipcRenderer.invoke('worktree:diff', worktreePath),
  removeWorktree: (payload) => ipcRenderer.invoke('worktree:remove', payload),
  applyWorktree: (payload) => ipcRenderer.invoke('worktree:apply', payload),
  getGitBranch: (projectDir) => ipcRenderer.invoke('git:branch', projectDir),

  // Skills
  listSkills: (projectDir) => ipcRenderer.invoke('skills:list', projectDir),
  saveSkill: (payload) => ipcRenderer.invoke('skills:save', payload),
  deleteSkill: (filePath) => ipcRenderer.invoke('skills:delete', filePath),

  // Files
  listFiles: (dirPath) => ipcRenderer.invoke('files:list', dirPath),
  indexWorkspaceFiles: (dirPath) => ipcRenderer.invoke('files:index', dirPath),
  readFile: (filePath) => ipcRenderer.invoke('files:read', filePath),
  readImageDataUrl: (filePath) => ipcRenderer.invoke('files:read-data-url', filePath),
  writeFile: (payload) => ipcRenderer.invoke('files:write', payload),
  createFile: (payload) => ipcRenderer.invoke('files:create', payload),
  deleteFile: (payload) => ipcRenderer.invoke('files:delete', payload),
  revealFile: (targetPath) => ipcRenderer.invoke('files:reveal', targetPath),

  // Embedded Browser Capture, Interaction & App/Plugins/Project Docs
  captureWebview: (webContentsId) => ipcRenderer.invoke('browser:capture', webContentsId),
  inspectWebviewDom: (webContentsId) => ipcRenderer.invoke('browser:inspect-dom', webContentsId),
  clickWebview: (payload) => ipcRenderer.invoke('browser:click', payload),
  fillWebview: (payload) => ipcRenderer.invoke('browser:fill', payload),
  waitForWebview: (payload) => ipcRenderer.invoke('browser:wait-for', payload),
  // Managed Local OCR & Document Tools
  getDocRuntimeStatus: (opts) => ipcRenderer.invoke('doc:status', opts),
  setupDocRuntime: () => ipcRenderer.invoke('doc:setup-runtime'),
  runOcr: (payload) => ipcRenderer.invoke('doc:run-ocr', payload),
  cancelOcr: (jobId) => ipcRenderer.invoke('doc:cancel-ocr', jobId),
  extractPdfText: (inputPath) => ipcRenderer.invoke('doc:extract-pdf', inputPath),
  createPdfDoc: (payload) => ipcRenderer.invoke('doc:create-pdf', payload),
  createXlsxDoc: (payload) => ipcRenderer.invoke('doc:create-xlsx', payload),
  readXlsxDoc: (inputPath) => ipcRenderer.invoke('doc:read-xlsx', inputPath),
  createDocxDoc: (payload) => ipcRenderer.invoke('doc:create-docx', payload),
  editDocxDoc: (payload) => ipcRenderer.invoke('doc:edit-docx', payload),
  readDocxDoc: (inputPath) => ipcRenderer.invoke('doc:read-docx', inputPath),
  // Scheduled Tasks / Automations
  listSchedules: (projectDir) => ipcRenderer.invoke('schedule:list', projectDir),
  createSchedule: (payload) => ipcRenderer.invoke('schedule:create', payload),
  updateSchedule: (payload) => ipcRenderer.invoke('schedule:update', payload),
  toggleSchedule: (payload) => ipcRenderer.invoke('schedule:toggle', payload),
  deleteSchedule: (id) => ipcRenderer.invoke('schedule:delete', id),
  runScheduleNow: (id) => ipcRenderer.invoke('schedule:run-now', id),
  // Dedicated Video Production Studio (12 channels)
  getVideoStudioStatus: (projectDir) => ipcRenderer.invoke('video:studio-status', projectDir),
  listVideoAssets: (projectDir) => ipcRenderer.invoke('video:list-assets', projectDir),
  listVideoOutputs: (projectDirs) => ipcRenderer.invoke('video:list-outputs', projectDirs),
  probeVideo: (payload) => ipcRenderer.invoke('video:probe', payload),
  runVideoOp: (payload) => ipcRenderer.invoke('video:run-op', payload),
  renderHtmlVideo: (payload) => ipcRenderer.invoke('video:render-html', payload),
  runVideoQa: (payload) => ipcRenderer.invoke('video:run-qa', payload),
  cancelVideoJob: (jobId) => ipcRenderer.invoke('video:cancel-job', jobId),
  pickVideoClip: () => ipcRenderer.invoke('video:pick-clip'),
  readVideoQaReport: (payload) => ipcRenderer.invoke('video:read-qa-report', payload),
  getVideoPresetsAndBrands: (projectDir) => ipcRenderer.invoke('video:get-presets-and-brands', projectDir),
  exportVideoOtio: (payload) => ipcRenderer.invoke('video:export-otio', payload),
  getPluginsConfigPreview: () => ipcRenderer.invoke('plugins:config-preview'),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openPath: (dirPath) => ipcRenderer.invoke('shell:open-path', dirPath),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  checkUpdates: () => ipcRenderer.invoke('app:check-updates'),
  readProjectDoc: (payload) => ipcRenderer.invoke('project-doc:read', payload),
  writeProjectDoc: (payload) => ipcRenderer.invoke('project-doc:write', payload),
  listPlugins: (options) => ipcRenderer.invoke('plugins:list', options),
  warmMcp: (directory) => ipcRenderer.invoke('plugins:warm-mcp', directory),
  togglePluginMcp: (payload) => ipcRenderer.invoke('plugins:toggle-mcp', payload),
  connectPluginToken: (payload) => ipcRenderer.invoke('plugins:connect-token', payload),
  launchGitHubLogin: () => ipcRenderer.invoke('plugins:github-login'),
  saveGoogleDriveOAuthClient: (payload) => ipcRenderer.invoke('plugins:google-drive-save-client', payload),
  launchGoogleDriveLogin: (payload) => ipcRenderer.invoke('plugins:google-drive-login', payload),
  disconnectGoogleDrive: (payload) => ipcRenderer.invoke('plugins:google-drive-disconnect', payload),
  addCustomMcp: (payload) => ipcRenderer.invoke('plugins:add-custom', payload),
  removeCustomMcp: (name) => ipcRenderer.invoke('plugins:remove-custom', name),

  // Cloud API Keys & Local Ollama Downloader
  connectProviderKey: (payload) => ipcRenderer.invoke('provider:connect-key', payload),
  getProviderKeyStatus: () => ipcRenderer.invoke('provider:key-status'),
  listGeminiKeys: () => ipcRenderer.invoke('gemini-keys:list'),
  addGeminiKey: (payload) => ipcRenderer.invoke('gemini-keys:add', payload),
  activateGeminiKey: (payload) => ipcRenderer.invoke('gemini-keys:activate', payload),
  removeGeminiKey: (payload) => ipcRenderer.invoke('gemini-keys:remove', payload),
  updateGeminiKeyPolicy: (payload) => ipcRenderer.invoke('gemini-keys:update-policy', payload),
  getLocalModelCatalog: () => ipcRenderer.invoke('ollama:catalog'),
  startLocalOllama: () => ipcRenderer.invoke('ollama:start'),
  pullLocalModel: (tag) => ipcRenderer.invoke('ollama:pull', tag),
  cancelLocalModelPull: (tag) => ipcRenderer.invoke('ollama:cancel-pull', tag),
  deleteLocalModel: (tag) => ipcRenderer.invoke('ollama:delete', tag),

  // Spiral Self-Enhancement Loop
  createSpiralBackup: () => ipcRenderer.invoke('spiral:create-backup'),
  listSpiralBackups: () => ipcRenderer.invoke('spiral:list-backups'),
  restoreSpiralBackup: (backupName) => ipcRenderer.invoke('spiral:restore-backup', backupName),
  rebuildAndReload: () => ipcRenderer.invoke('spiral:rebuild-and-reload')
});
