import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  FolderTree,
  Globe,
  NotebookPen,
  Palette,
  Users
} from 'lucide-react';
import { AgentsView } from './components/AgentsView';
import { BrowserPanel } from './components/BrowserPanel';
import { ChatCanvas } from './components/ChatCanvas';
import { CustomizePanel } from './components/CustomizePanel';
import { FilesPanel } from './components/FilesPanel';
import { LeftDrawer } from './components/LeftDrawer';
import { ModelPickerModal } from './components/ModelPickerModal';
import { NavRail } from './components/NavRail';
import { NotepadPanel } from './components/NotepadPanel';
import { ParityDashboardView } from './components/ParityDashboardView';
import { PlanArtifactsPanel } from './components/PlanArtifactsPanel';
import { PluginsView } from './components/PluginsView';
import { ProjectSettingsModal } from './components/ProjectSettingsModal';
import { ProjectsView } from './components/ProjectsView';
import { SettingsModal } from './components/SettingsModal';
import { SideAgentsPanel } from './components/SideAgentsPanel';
import { SkillsView } from './components/SkillsView';
import type {
  ArtifactItem,
  BrowserCapture,
  ColorSeed,
  CustomAgent,
  EffortLevel,
  EngineStatus,
  ModelInfo,
  NavSection,
  NoteItem,
  OrchestrationStatus,
  PermissionPreset,
  PermissionRequest,
  PlanApprovalRequest,
  ProjectBrowserState,
  ProjectItem,
  ProjectNotesState,
  ProjectOverrideSettings,
  RightTab,
  SessionMessage,
  SideAgentRecord,
  SkillItem,
  StudioSettings,
  StudioState,
  ThemeMode,
  VerificationResult
} from './types';

declare global {
  interface Window {
    gravityAPI: any;
    __gravityAudit?: {
      setTheme: (mode: ThemeMode, seed: ColorSeed) => void;
      setRightTab: (tab: RightTab) => void;
      setNav: (nav: NavSection) => void;
      openModelPicker: (open: boolean) => void;
      openSettings: (open: boolean) => void;
      openSlashMenu: (open: boolean) => void;
      setDraft: (text: string) => void;
    };
  }
}

const FALLBACK_NOTES: ProjectNotesState = {
  activeNoteId: 'default-note',
  notes: [
    {
      id: 'default-note',
      title: 'Project Ideas',
      content: '',
      todos: [],
      updatedAt: Date.now()
    }
  ]
};

const DEFAULT_BROWSER_STATE: ProjectBrowserState = {
  activeTabId: 'tab-1',
  tabs: [{ id: 'tab-1', title: 'Example', url: 'https://example.com' }]
};

const DEFAULT_ORCHESTRATION_MODELS = {
  planner: 'opencode/subq-savant-1.4-free',
  builder: 'opencode/deepseek-v4.1-flash-free',
  reviewer: 'opencode/mimo-v2.6-flash-free',
  visual: 'opencode/nemotron-3.5-super-vl-free',
  researcher: 'opencode/subq-savant-1.4-free'
};

export default function App() {
  const [studioState, setStudioState] = useState<StudioState | null>(null);
  const [activeNav, setActiveNav] = useState<NavSection>('chats');
  const [rightTab, setRightTab] = useState<RightTab>('team');
  const [rightWidth, setRightWidth] = useState(450);
  const [status, setStatus] = useState<EngineStatus>({
    engine: { ok: false },
    ollama: { ok: false, models: [] },
    mcp: []
  });
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [selectedModelKey, setSelectedModelKey] = useState('opencode/deepseek-v4.1-flash-free');
  const [activeAgentId, setActiveAgentId] = useState('auto');
  const [appVersion, setAppVersion] = useState('1.1.0');
  const [projectSettingsTarget, setProjectSettingsTarget] = useState<ProjectItem | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SessionMessage[]>([]);
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [attachedSkillIds, setAttachedSkillIds] = useState<string[]>([]);
  const [sideAgents, setSideAgents] = useState<SideAgentRecord[]>([]);
  const [orchestration, setOrchestration] = useState<OrchestrationStatus | null>(null);
  const [verification, setVerification] = useState<VerificationResult | null>(null);
  const [verifyingNow, setVerifyingNow] = useState(false);
  const [planApproval, setPlanApproval] = useState<PlanApprovalRequest | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [pendingAttachment, setPendingAttachment] = useState<{
    dataUrl: string;
    label: string;
    contextText?: string;
  } | null>(null);
  const [draftText, setDraftText] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [failoverBanner, setFailoverBanner] = useState<string | null>(null);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [slashMenuOpen, setSlashMenuOpen] = useState(false);
  const [grillNextTurn, setGrillNextTurn] = useState(false);

  const resizingRef = useRef(false);

  const activeProject = useMemo(() => {
    if (!studioState) return null;
    return (
      studioState.projects.find((p) => p.id === studioState.activeProjectId) ||
      studioState.projects[0] ||
      null
    );
  }, [studioState]);

  const activeAgent = useMemo<CustomAgent>(() => {
    const autoAgent: CustomAgent = {
      id: 'auto',
      name: 'Auto (Smart Router)',
      tagline: 'Automatically picks the best specialist for each prompt.',
      icon: 'sparkles',
      recommendedModel: 'opencode/deepseek-v4.1-flash-free',
      systemPrompt: ''
    };
    if (activeAgentId === 'auto') return autoAgent;
    const fallback: CustomAgent = {
      id: 'everyday-coder',
      name: 'Everyday Coder',
      tagline: 'Writes clean code and fixes bugs.',
      icon: 'code',
      recommendedModel: 'opencode/deepseek-v4.1-flash-free',
      systemPrompt: 'Be clear, helpful, and explain changes in plain English.'
    };
    if (!studioState) return autoAgent;
    return (
      studioState.customAgents.find((a) => a.id === activeAgentId) ||
      studioState.customAgents[0] ||
      fallback
    );
  }, [studioState, activeAgentId]);

  const selectedModel = useMemo(
    () => models.find((m) => m.key === selectedModelKey) || models[0],
    [models, selectedModelKey]
  );

  // Sync M3 theme attributes on <html>
  useEffect(() => {
    const mode = studioState?.settings.themeMode || 'light';
    const seed = studioState?.settings.colorSeed || 'google-blue';
    const density = studioState?.settings.density || 'comfortable';
    document.documentElement.setAttribute('data-theme', mode);
    document.documentElement.setAttribute('data-seed', seed);
    document.documentElement.setAttribute('data-density', density);
  }, [
    studioState?.settings.themeMode,
    studioState?.settings.colorSeed,
    studioState?.settings.density
  ]);

  const refreshEngineData = useCallback(async (projectDir?: string) => {
    try {
      const [st, modRes, sk, sa, arts] = await Promise.all([
        window.gravityAPI.getStatus(),
        window.gravityAPI.listModels(projectDir),
        window.gravityAPI.listSkills(projectDir),
        window.gravityAPI.listSideAgents(projectDir),
        projectDir ? window.gravityAPI.listArtifacts(projectDir) : Promise.resolve([])
      ]);
      setStatus(st);
      if (modRes?.models) setModels(modRes.models);
      if (Array.isArray(sk)) setSkills(sk);
      if (Array.isArray(sa)) setSideAgents(sa);
      if (Array.isArray(arts)) setArtifacts(arts);
    } catch {}
  }, []);

  const refreshSessions = useCallback(async (projectDir?: string) => {
    if (!projectDir) return;
    try {
      const list = await window.gravityAPI.listSessions(projectDir);
      setSessions(list);
      if (list.length > 0) {
        setActiveSessionId((prev) =>
          prev && list.some((s: any) => s.id === prev) ? prev : list[0].id
        );
      } else {
        setActiveSessionId(null);
        setMessages([]);
      }
    } catch {}
  }, []);

  // Boot sequence
  useEffect(() => {
    let cleanupEvent: (() => void) | undefined;
    (async () => {
      window.gravityAPI.getAppInfo?.().then((info: any) => {
        if (info?.version) setAppVersion(info.version);
      }).catch(() => {});
      const st: StudioState = await window.gravityAPI.getState();
      setStudioState(st);
      setRightWidth(Math.max(430, st.settings.rightPanelWidth || 450));

      const proj =
        st.projects.find((p) => p.id === st.activeProjectId) || st.projects[0];
      await refreshEngineData(proj?.path);
      if (proj?.path) await refreshSessions(proj.path);

      cleanupEvent = window.gravityAPI.onEngineEvent((evt: any) => {
        if (evt.type === 'engine-ready') {
          refreshEngineData(proj?.path);
          if (proj?.path) refreshSessions(proj.path);
        } else if (evt.type === 'session-messages-updated') {
          setActiveSessionId((curr) => {
            if (curr && evt.sessionID === curr) {
              setMessages(evt.messages || []);
              setPermissions(Array.isArray(evt.permissions) ? evt.permissions : []);
            }
            return curr;
          });
        } else if (evt.type === 'orchestration-status') {
          setOrchestration(evt.status || null);
        } else if (evt.type === 'verification-result') {
          setVerification(evt.verification || null);
        } else if (evt.type === 'side-agent-updated' && evt.sideAgent) {
          setSideAgents((prev) => {
            const idx = prev.findIndex((a) => a.id === evt.sideAgent.id);
            if (idx === -1) return [evt.sideAgent, ...prev];
            const copy = [...prev];
            copy[idx] = evt.sideAgent;
            return copy;
          });
        } else if (evt.type === 'plan-approval-needed') {
          setPlanApproval(evt.approval || null);
          setRightTab('plan');
        } else if (evt.type === 'artifact-created' && evt.artifact) {
          setArtifacts((prev) => [evt.artifact, ...prev.filter((a) => a.id !== evt.artifact.id)]);
        } else if (evt.type === 'failover-notice') {
          setFailoverBanner(
            `Switched automatically from ${evt.from} to ${evt.toLabel} so you can keep coding.`
          );
          setSelectedModelKey(evt.to);
        }
      });
    })();

    return () => {
      if (cleanupEvent) cleanupEvent();
    };
  }, [refreshEngineData, refreshSessions]);

  // Load messages when active session changes
  useEffect(() => {
    if (!activeSessionId) {
      setMessages([]);
      return;
    }
    window.gravityAPI
      .getMessages(activeSessionId)
      .then((msgs: SessionMessage[]) => setMessages(msgs || []))
      .catch(() => {});
  }, [activeSessionId]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setModelPickerOpen((v) => !v);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        handleNewChat();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setRightTab((t) => (t === 'browser' ? 'team' : 'browser'));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Resizer drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!resizingRef.current) return;
      const next = Math.min(720, Math.max(360, window.innerWidth - e.clientX));
      setRightWidth(next);
    };
    const onUp = () => {
      if (resizingRef.current) {
        resizingRef.current = false;
        updateSettings({ rightPanelWidth: rightWidth });
      }
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  });

  // Visual & Interactive E2E Audit Controls
  useEffect(() => {
    window.__gravityAudit = {
      setTheme: (mode, seed) => {
        document.documentElement.setAttribute('data-theme', mode);
        document.documentElement.setAttribute('data-seed', seed);
        setStudioState((prev) =>
          prev
            ? { ...prev, settings: { ...prev.settings, themeMode: mode, colorSeed: seed } }
            : prev
        );
      },
      setRightTab: (tab) => setRightTab(tab),
      setNav: (nav) => setActiveNav(nav),
      openModelPicker: (open) => setModelPickerOpen(open),
      openSettings: (open) => setSettingsOpen(open),
      openSlashMenu: (open) => setSlashMenuOpen(open),
      setDraft: (text) => setDraftText(text)
    };
  }, []);

  const updateStudioState = async (patch: Partial<StudioState>) => {
    const updated = await window.gravityAPI.updateState(patch);
    setStudioState(updated);
  };

  const updateSettings = async (patch: Partial<StudioSettings>) => {
    if (!studioState) return;
    const updated = await window.gravityAPI.updateState({
      settings: { ...studioState.settings, ...patch }
    });
    setStudioState(updated);
  };

  const handleSelectProject = async (projectId: string) => {
    if (!studioState) return;
    const proj = studioState.projects.find((p) => p.id === projectId);
    await updateStudioState({ activeProjectId: projectId });
    setActiveNav('chats');
    if (proj?.path) {
      await refreshEngineData(proj.path);
      await refreshSessions(proj.path);
    }
  };

  const handleAddProject = async () => {
    const picked = await window.gravityAPI.pickFolder();
    if (!picked || !studioState) return;
    const existing = studioState.projects.find(
      (p) => p.path.toLowerCase() === picked.toLowerCase()
    );
    if (existing) {
      await handleSelectProject(existing.id);
      return;
    }
    const newProj = {
      id: 'proj-' + Date.now(),
      name: picked.split(/[\\/]/).pop() || picked,
      path: picked
    };
    await updateStudioState({
      projects: [newProj, ...studioState.projects],
      activeProjectId: newProj.id
    });
    await refreshEngineData(newProj.path);
    await refreshSessions(newProj.path);
  };

  const ensureSessionForProject = async (titleHint = 'New Coding Chat') => {
    if (activeSessionId) return activeSessionId;
    if (!activeProject) return null;
    const created = await window.gravityAPI.createSession({
      title: titleHint.slice(0, 42),
      directory: activeProject.path,
      model: selectedModelKey
    });
    setActiveSessionId(created.id);
    await refreshSessions(activeProject.path);
    return created.id as string;
  };

  const handleNewChat = async (forProjectId?: string) => {
    const targetProj =
      (forProjectId && studioState?.projects.find((p) => p.id === forProjectId)) || activeProject;
    if (!targetProj) return;
    if (forProjectId && forProjectId !== activeProject?.id) {
      await updateStudioState({ activeProjectId: forProjectId });
      await refreshEngineData(targetProj.path);
    }
    const created = await window.gravityAPI.createSession({
      title: `Chat · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      directory: targetProj.path,
      model: selectedModelKey
    });
    setActiveSessionId(created.id);
    setMessages([]);
    setOrchestration(null);
    setVerification(null);
    setPlanApproval(null);
    setActiveNav('chats');
    await refreshSessions(targetProj.path);
  };

  const handleReorderProjects = async (draggedId: string, targetId: string) => {
    if (!studioState || draggedId === targetId) return;
    const list = [...studioState.projects];
    const fromIdx = list.findIndex((p) => p.id === draggedId);
    const toIdx = list.findIndex((p) => p.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = list.splice(fromIdx, 1);
    list.splice(toIdx, 0, moved);
    await updateStudioState({ projects: list });
  };

  const handleReorderSessions = async (draggedId: string, targetId: string) => {
    if (!studioState || !activeProject || draggedId === targetId) return;
    const existingOrder = studioState.settings.sessionOrderByProject?.[activeProject.id] || [];
    const curIds = sessions.map((s) => s.id);
    const merged = [
      ...existingOrder.filter((id) => curIds.includes(id)),
      ...curIds.filter((id) => !existingOrder.includes(id))
    ];
    const fromIdx = merged.indexOf(draggedId);
    const toIdx = merged.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = merged.splice(fromIdx, 1);
    merged.splice(toIdx, 0, moved);
    await updateSettings({
      sessionOrderByProject: {
        ...(studioState.settings.sessionOrderByProject || {}),
        [activeProject.id]: merged
      }
    });
  };

  const handleToggleProjectCollapse = async (projectId: string) => {
    const cur = studioState?.settings.collapsedProjectIds || [];
    const next = cur.includes(projectId)
      ? cur.filter((id) => id !== projectId)
      : [...cur, projectId];
    await updateSettings({ collapsedProjectIds: next });
  };

  const handleSaveProjectSettings = async (
    projectId: string,
    nextName: string,
    nextOverrides: ProjectOverrideSettings
  ) => {
    if (!studioState) return;
    const nextProjects = studioState.projects.map((p) =>
      p.id === projectId ? { ...p, name: nextName } : p
    );
    await updateStudioState({
      projects: nextProjects,
      settings: {
        ...studioState.settings,
        projectSettingsById: {
          ...(studioState.settings.projectSettingsById || {}),
          [projectId]: nextOverrides
        }
      }
    });
  };

  const handleDeleteSession = async (sessionId: string) => {
    await window.gravityAPI.deleteSession(sessionId);
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setMessages([]);
    }
    if (activeProject) await refreshSessions(activeProject.path);
  };

  const handleTogglePinSession = async (sessionId: string) => {
    const cur = studioState?.settings.pinnedSessionIds || [];
    const next = cur.includes(sessionId)
      ? cur.filter((id) => id !== sessionId)
      : [...cur, sessionId];
    await updateSettings({ pinnedSessionIds: next });
  };

  const handleRenameSession = async (sessionId: string, title: string) => {
    const cur = studioState?.settings.sessionTitles || {};
    await updateSettings({ sessionTitles: { ...cur, [sessionId]: title } });
  };

  const handleSend = async (rawText: string) => {
    if (!activeProject || isBusy) return;
    const userPrompt = rawText.trim() || (pendingAttachment ? 'Please analyze this screenshot.' : '');
    if (!userPrompt) return;

    const isGrillTurn = grillNextTurn || /^\/grill\b/i.test(userPrompt);
    const cleanPrompt = userPrompt.replace(/^\/grill\s*/i, '').trim() || userPrompt;
    setGrillNextTurn(false);

    setDraftText('');
    setFailoverBanner(null);
    setPlanApproval(null);
    setVerification(null);
    setIsBusy(true);

    try {
      const sessionId = await ensureSessionForProject(cleanPrompt);
      if (!sessionId) return;

      const files = pendingAttachment
        ? [{ uri: pendingAttachment.dataUrl, name: pendingAttachment.label }]
        : undefined;
      const previewShot = pendingAttachment?.dataUrl;
      const effectivePrompt = pendingAttachment?.contextText
        ? `${pendingAttachment.contextText}\n\n${cleanPrompt}`
        : cleanPrompt;

      setPendingAttachment(null);

      setMessages((prev) => [
        ...prev,
        {
          id: 'temp-' + Date.now(),
          type: 'user',
          text: effectivePrompt,
          metadata: {
            displayPrompt: cleanPrompt,
            screenshotPreview: previewShot
          }
        }
      ]);

      const projOverrides = studioState?.settings.projectSettingsById?.[activeProject.id] || {};
      const mode =
        projOverrides.defaultMode && projOverrides.defaultMode !== 'inherit'
          ? projOverrides.defaultMode
          : studioState?.settings.intelligenceMode || 'orchestrated';
      const effort =
        projOverrides.defaultEffort && projOverrides.defaultEffort !== 'inherit'
          ? projOverrides.defaultEffort
          : studioState?.settings.effortLevel || 'standard';
      const permissionPreset =
        projOverrides.defaultPermissionPreset && projOverrides.defaultPermissionPreset !== 'inherit'
          ? projOverrides.defaultPermissionPreset
          : studioState?.settings.permissionPreset || 'auto';
      const resolvedAgent =
        activeAgentId === 'auto' &&
        projOverrides.defaultAgentId &&
        projOverrides.defaultAgentId !== 'auto'
          ? studioState?.customAgents.find((a) => a.id === projOverrides.defaultAgentId) || activeAgent
          : activeAgent;

      if (mode !== 'fast' && !isGrillTurn) {
        setRightTab('plan');
      }

      const res = await window.gravityAPI.runOrchestratedTask({
        sessionID: sessionId,
        projectDir: activeProject.path,
        userPrompt: effectivePrompt,
        agent: resolvedAgent,
        model: selectedModelKey,
        mode,
        effort,
        permissionPreset,
        requirePlanApproval: studioState?.settings.requirePlanApproval ?? false,
        grillOnly: isGrillTurn,
        autoSkills: studioState?.settings.autoSkills ?? true,
        autoFailover: studioState?.settings.autoFailover ?? true,
        explicitSkillSlugs: attachedSkillIds,
        files,
        screenshotPreview: previewShot,
        orchestrationModels: studioState?.settings.orchestrationModels || DEFAULT_ORCHESTRATION_MODELS
      });

      if (res?.messages) {
        setMessages(res.messages);
      }
      if (res?.verification) {
        setVerification(res.verification);
      }
      if (activeProject.path) {
        const arts = await window.gravityAPI.listArtifacts(activeProject.path).catch(() => []);
        if (Array.isArray(arts)) setArtifacts(arts);
      }
    } catch (err: any) {
      setFailoverBanner(
        `Could not complete request: ${err?.message || 'Check connection or switch to an Offline GPU model.'}`
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleInterrupt = async () => {
    if (orchestration?.runId) {
      await window.gravityAPI.cancelOrchestration(orchestration.runId).catch(() => {});
    }
    if (activeSessionId) {
      await window.gravityAPI.interruptSession(activeSessionId).catch(() => {});
    }
    setPlanApproval(null);
    setIsBusy(false);
  };

  const handleRespondPlanApproval = async (approved: boolean, feedback?: string) => {
    if (!planApproval) return;
    const runId = planApproval.runId;
    setPlanApproval(null);
    await window.gravityAPI.approvePlan({ runId, approved, feedback });
  };

  const handleReplyPermission = async (
    requestId: string,
    decision: 'once' | 'always' | 'reject'
  ) => {
    if (!activeSessionId) return;
    await window.gravityAPI.replyPermission({
      sessionID: activeSessionId,
      requestID: requestId,
      decision
    });
    setPermissions((prev) => prev.filter((p) => p.id !== requestId));
  };

  const handleAnalyzeBrowserCapture = (capture: BrowserCapture) => {
    const errText =
      capture.consoleErrors && capture.consoleErrors.length > 0
        ? `- Console Errors (${capture.consoleErrors.length}):\n  ${capture.consoleErrors.join('\n  ')}`
        : '- Console Errors: none detected';

    const contextText = [
      `Attached Embedded Browser Page:`,
      `- URL: ${capture.url}`,
      `- Title: ${capture.title}`,
      capture.headings?.length ? `- Headings: ${capture.headings.join(' | ')}` : '',
      errText,
      capture.summary ? `- Page Text Snippet: ${capture.summary}` : ''
    ]
      .filter(Boolean)
      .join('\n');

    setPendingAttachment({
      dataUrl: capture.screenshotDataUrl,
      label: capture.title || 'browser-screenshot.png',
      contextText
    });
    if (!draftText.trim()) {
      setDraftText('Analyze this web page screenshot and console errors, and suggest or fix any UI issues.');
    }
    if (
      models.some((m) => m.key === 'opencode/nemotron-3.5-super-vl-free') &&
      selectedModelKey !== 'opencode/nemotron-3.5-super-vl-free'
    ) {
      setSelectedModelKey('opencode/nemotron-3.5-super-vl-free');
      setFailoverBanner(
        'Switched to Nemotron 3.5 Super VL Free so the AI can visually inspect your screenshot.'
      );
    }
    setActiveNav('chats');
  };

  const handleRunBrowserAgent = (goal: string, currentUrl: string, consoleErrors: string[]) => {
    setActiveNav('chats');
    const browserAgent = studioState?.customAgents.find((a) => a.id === 'browser-ui-agent');
    if (browserAgent) setActiveAgentId(browserAgent.id);
    const errCtx =
      consoleErrors.length > 0 ? `\nObserved console errors on page:\n${consoleErrors.join('\n')}` : '';
    handleSend(`Use Playwright browser tools to open ${currentUrl} and complete this task: ${goal}${errCtx}`);
  };

  const handleStartSelfEnhance = async (promptText?: string) => {
    if (!studioState) return;
    const selfProj = studioState.projects.find((p) => p.isSelf) || studioState.projects[0];
    if (selfProj) {
      await handleSelectProject(selfProj.id);
    }
    setActiveAgentId('self-enhancer');
    setRightTab('customize');
    await window.gravityAPI.createSpiralBackup().catch(() => {});
    if (promptText) {
      setDraftText(promptText);
    }
  };

  const handleSpawnSideAgent = async (agent: CustomAgent, taskText: string) => {
    if (!activeProject) return;
    const sessionId = await ensureSessionForProject(`Side Team: ${taskText}`);
    setRightTab('team');
    await window.gravityAPI.spawnSideAgent({
      parentSessionID: sessionId,
      projectDir: activeProject.path,
      role: agent.name,
      agentName: agent.name,
      systemPrompt: agent.systemPrompt,
      model: agent.recommendedModel || selectedModelKey,
      prompt: taskText,
      autoSkills: studioState?.settings.autoSkills ?? true
    });
  };

  const handleMessageSideAgent = async (sideAgentId: string, text: string) => {
    await window.gravityAPI.messageSideAgent({ sideAgentId, text });
  };

  const handleExecuteSlashCommand = async (cmd: string) => {
    switch (cmd) {
      case '/plan':
        await updateSettings({ intelligenceMode: 'orchestrated', requirePlanApproval: true });
        setRightTab('plan');
        setFailoverBanner('Plan & Build mode enabled with Plan Approval ON.');
        break;
      case '/team':
        await updateSettings({ intelligenceMode: 'council', effortLevel: 'deep' });
        setRightTab('team');
        setFailoverBanner('Max Accuracy Team + Deep Effort enabled.');
        break;
      case '/fast':
        await updateSettings({ intelligenceMode: 'fast', effortLevel: 'quick', requirePlanApproval: false });
        setFailoverBanner('Switched to Fast / Quick mode.');
        break;
      case '/grill': {
        const coach = studioState?.customAgents.find((a) => a.id === 'requirements-coach');
        if (coach) setActiveAgentId(coach.id);
        setGrillNextTurn(true);
        setFailoverBanner('Hard-Gated /grill active: next message will ask clarifying questions ONLY (no file edits).');
        if (!draftText.trim()) {
          setDraftText('Interview me about what I want to build in this project before making any edits.');
        }
        break;
      }
      case '/browser':
        setRightTab('browser');
        setDraftText('Use Playwright browser tools to inspect the current website and report any UI or console issues.');
        break;
      case '/review':
        if (activeProject) {
          const critic =
            studioState?.customAgents.find((a) => a.id === 'independent-critic') || activeAgent;
          await handleSpawnSideAgent(
            critic,
            'Review the current project structure and Git diff for bugs, edge cases, and polish opportunities.'
          );
        }
        break;
      case '/enhance':
        await handleStartSelfEnhance(
          'Propose 3 high-impact Material Design 3 upgrades for Gravity Studio and ask which one to build.'
        );
        break;
      case '/skills':
        setActiveNav('skills');
        break;
      default:
        break;
    }
  };

  const handleRunVerificationNow = async () => {
    if (!activeProject?.path) return;
    setVerifyingNow(true);
    try {
      const res = await window.gravityAPI.runVerificationGate({
        projectDir: activeProject.path,
        effort: studioState?.settings.effortLevel || 'standard'
      });
      setVerification(res);
    } finally {
      setVerifyingNow(false);
    }
  };

  const currentNotes: ProjectNotesState =
    (activeProject && studioState?.notesByProject[activeProject.id]) || FALLBACK_NOTES;

  const handleUpdateNotes = async (next: ProjectNotesState) => {
    if (!studioState || !activeProject) return;
    await updateStudioState({
      notesByProject: {
        ...studioState.notesByProject,
        [activeProject.id]: next
      }
    });
  };

  const currentBrowserState: ProjectBrowserState =
    (activeProject && studioState?.settings.browserTabsByProject?.[activeProject.id]) ||
    DEFAULT_BROWSER_STATE;

  const handleUpdateBrowserState = async (next: ProjectBrowserState) => {
    if (!studioState || !activeProject) return;
    await updateSettings({
      browserTabsByProject: {
        ...(studioState.settings.browserTabsByProject || {}),
        [activeProject.id]: next
      }
    });
  };

  const handleSendNoteToChat = (note: NoteItem) => {
    const todoLines = (note.todos || [])
      .map((t) => `- [${t.done ? 'x' : ' '}] ${t.text}`)
      .join('\n');
    const combined = `Here are my ideas from my Notepad (${note.title}):\n\n${note.content}${
      todoLines ? `\n\nChecklist:\n${todoLines}` : ''
    }\n\nHelp me turn these into a clear plan or build them.`;
    setDraftText(combined);
    setActiveNav('chats');
  };

  const toggleSkill = (slug: string) => {
    setAttachedSkillIds((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug]
    );
  };

  const handleExportChat = () => {
    const visible = messages.filter((m) => m.type === 'user' || m.type === 'assistant');
    if (visible.length === 0) return;
    const md = visible
      .map((m) => {
        if (m.type === 'user') {
          return `## You\n\n${m.metadata?.displayPrompt || m.text || ''}`;
        }
        const text = (m.content || [])
          .filter((p) => p.type === 'text' && p.text)
          .map((p) => p.text)
          .join('\n\n');
        return `## Gravity AI (${m.model?.id || 'assistant'})\n\n${text}`;
      })
      .join('\n\n---\n\n');
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gravity-chat-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRemoveProject = async (projectId: string) => {
    if (!studioState) return;
    const remaining = studioState.projects.filter((p) => p.id !== projectId);
    if (remaining.length === 0) return;
    const nextActive =
      studioState.activeProjectId === projectId ? remaining[0].id : studioState.activeProjectId;
    await updateStudioState({ projects: remaining, activeProjectId: nextActive });
  };

  const runningSideCount = sideAgents.filter((s) => s.status === 'running').length;

  return (
    <div className="studio-shell">
      <NavRail
        activeNav={activeNav}
        onSelectNav={(nav) => {
          if (nav === 'settings') {
            setSettingsOpen(true);
            return;
          }
          if (nav === 'files') {
            setRightTab('files');
            setActiveNav('chats');
            return;
          }
          setActiveNav(nav);
        }}
        themeMode={studioState?.settings.themeMode || 'light'}
        onToggleTheme={() =>
          updateSettings({
            themeMode: studioState?.settings.themeMode === 'dark' ? 'light' : 'dark'
          })
        }
        engineReady={status.engine.ok}
        ollamaReady={status.ollama.ok}
      />

      <LeftDrawer
        activeNav={activeNav}
        projects={studioState?.projects || []}
        activeProject={activeProject}
        onSelectProject={handleSelectProject}
        onAddProject={handleAddProject}
        onReorderProjects={handleReorderProjects}
        onOpenProjectSettings={(proj) => setProjectSettingsTarget(proj)}
        collapsedProjectIds={studioState?.settings.collapsedProjectIds || []}
        onToggleProjectCollapse={handleToggleProjectCollapse}
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={(id) => {
          setActiveSessionId(id);
          setActiveNav('chats');
        }}
        onNewChat={handleNewChat}
        onDeleteSession={handleDeleteSession}
        pinnedSessionIds={studioState?.settings.pinnedSessionIds || []}
        onTogglePinSession={handleTogglePinSession}
        sessionTitles={studioState?.settings.sessionTitles || {}}
        onRenameSession={handleRenameSession}
        sessionOrder={
          (activeProject && studioState?.settings.sessionOrderByProject?.[activeProject.id]) || []
        }
        onReorderSessions={handleReorderSessions}
        onStartSelfEnhance={() => handleStartSelfEnhance()}
        onNavigate={(nav) => {
          if (nav === 'settings') setSettingsOpen(true);
          else setActiveNav(nav);
        }}
        appVersion={appVersion}
        engineVersion={status.engine.version}
        ollamaReady={status.ollama.ok}
      />

      {activeNav === 'projects' ? (
        <ProjectsView
          projects={studioState?.projects || []}
          activeProjectId={activeProject?.id || ''}
          onSelectProject={handleSelectProject}
          onAddProject={handleAddProject}
          onRemoveProject={handleRemoveProject}
        />
      ) : activeNav === 'agents' ? (
        <AgentsView
          agents={studioState?.customAgents || []}
          activeAgentId={activeAgent.id}
          models={models}
          onSelectAgent={(ag) => {
            setActiveAgentId(ag.id);
            if (ag.recommendedModel && models.some((m) => m.key === ag.recommendedModel)) {
              setSelectedModelKey(ag.recommendedModel);
            }
            setActiveNav('chats');
          }}
          onSaveAgents={(next) => updateStudioState({ customAgents: next })}
        />
      ) : activeNav === 'skills' ? (
        <SkillsView
          skills={skills}
          attachedSkillIds={attachedSkillIds}
          onToggleAttach={toggleSkill}
          projectDir={activeProject?.path || ''}
          onRefreshSkills={() => refreshEngineData(activeProject?.path)}
          autoSkills={studioState?.settings.autoSkills ?? true}
          onToggleAutoSkills={() =>
            updateSettings({ autoSkills: !(studioState?.settings.autoSkills ?? true) })
          }
        />
      ) : activeNav === 'plugins' ? (
        <PluginsView />
      ) : activeNav === 'parity' ? (
        <ParityDashboardView />
      ) : (
        <ChatCanvas
          onOpenFileInRightPanel={() => {
            setRightTab('files');
            setActiveNav('chats');
          }}
          project={activeProject}
          activeAgent={activeAgent}
          selectedModel={selectedModel}
          intelligenceMode={studioState?.settings.intelligenceMode || 'orchestrated'}
          onChangeIntelligenceMode={(mode) => updateSettings({ intelligenceMode: mode })}
          effortLevel={studioState?.settings.effortLevel || 'standard'}
          onChangeEffortLevel={(level: EffortLevel) => updateSettings({ effortLevel: level })}
          permissionPreset={studioState?.settings.permissionPreset || 'auto'}
          onChangePermissionPreset={(preset: PermissionPreset) =>
            updateSettings({ permissionPreset: preset })
          }
          requirePlanApproval={studioState?.settings.requirePlanApproval ?? false}
          onTogglePlanApproval={() =>
            updateSettings({
              requirePlanApproval: !(studioState?.settings.requirePlanApproval ?? false)
            })
          }
          autoFailover={studioState?.settings.autoFailover ?? true}
          onToggleFailover={() =>
            updateSettings({ autoFailover: !(studioState?.settings.autoFailover ?? true) })
          }
          onOpenModelPicker={() => setModelPickerOpen(true)}
          messages={messages}
          permissions={permissions}
          onReplyPermission={handleReplyPermission}
          orchestration={orchestration}
          verification={verification}
          planApproval={planApproval}
          onRespondPlanApproval={handleRespondPlanApproval}
          isBusy={isBusy}
          failoverBanner={failoverBanner}
          onSend={handleSend}
          onInterrupt={handleInterrupt}
          quickPrompts={studioState?.settings.quickPrompts || []}
          skills={skills}
          attachedSkillIds={attachedSkillIds}
          onToggleSkill={toggleSkill}
          pendingAttachment={pendingAttachment}
          onClearAttachment={() => setPendingAttachment(null)}
          onPickImage={(dataUrl, label) => setPendingAttachment({ dataUrl, label })}
          draftText={draftText}
          onChangeDraft={setDraftText}
          onOpenAgents={() => setActiveNav('agents')}
          onExportChat={handleExportChat}
          onExecuteSlashCommand={handleExecuteSlashCommand}
          slashMenuExternalOpen={slashMenuOpen}
          onChangeSlashMenuExternal={setSlashMenuOpen}
          voiceLanguage={studioState?.settings.voiceLanguage || 'en-US'}
          onChangeVoiceLanguage={(lang) => updateSettings({ voiceLanguage: lang })}
          voiceReadAloud={studioState?.settings.voiceReadAloud ?? false}
          onToggleVoiceReadAloud={() =>
            updateSettings({ voiceReadAloud: !(studioState?.settings.voiceReadAloud ?? false) })
          }
        />
      )}

      <div
        className="resizer-handle"
        onMouseDown={() => {
          resizingRef.current = true;
        }}
        title="Drag to resize side panel"
      />

      <aside className="right-studio" style={{ width: rightWidth }}>
        {/* Dedicated 6-Tab Right Studio Strip */}
        <div
          style={{
            height: 58,
            flexShrink: 0,
            padding: '0 8px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-surface-container-lowest)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 2,
              background: 'var(--md-sys-color-surface-container)',
              padding: 3,
              borderRadius: 9999,
              width: '100%'
            }}
          >
            {(
              [
                { id: 'team', label: runningSideCount > 0 ? `Team (${runningSideCount})` : 'Team', Icon: Users },
                { id: 'plan', label: 'Plan', Icon: FileText },
                { id: 'notepad', label: 'Notes', Icon: NotebookPen },
                { id: 'browser', label: 'Web', Icon: Globe },
                { id: 'files', label: 'Files', Icon: FolderTree },
                { id: 'customize', label: 'Style', Icon: Palette }
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = rightTab === id;
              return (
                <button
                  key={id}
                  onClick={() => setRightTab(id)}
                  style={{
                    flex: 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                    height: 30,
                    padding: '0 6px',
                    borderRadius: 9999,
                    border: 'none',
                    fontSize: 11.5,
                    fontWeight: active ? 600 : 500,
                    cursor: 'pointer',
                    background: active ? 'var(--md-sys-color-surface-container-lowest)' : 'transparent',
                    color: active ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)',
                    boxShadow: active ? 'var(--md-elevation-1)' : 'none',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <Icon size={12} />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {rightTab === 'team' && (
            <SideAgentsPanel
              agents={studioState?.customAgents || []}
              sideAgents={sideAgents}
              onSpawnSideAgent={handleSpawnSideAgent}
              onMessageSideAgent={handleMessageSideAgent}
              onSendReportToChat={(sa) => {
                setDraftText(
                  `Use these findings from ${sa.agentName}:\n\n${sa.fullOutput.slice(0, 3500)}\n\nNext step:`
                );
                setActiveNav('chats');
              }}
            />
          )}
          {rightTab === 'plan' && (
            <PlanArtifactsPanel
              orchestration={orchestration}
              verification={verification}
              onRunVerificationNow={handleRunVerificationNow}
              verifyingNow={verifyingNow}
              artifacts={artifacts}
              onDeleteArtifact={async (artifactId) => {
                if (!activeProject) return;
                await window.gravityAPI.deleteArtifact({
                  projectDir: activeProject.path,
                  artifactId
                });
                setArtifacts((prev) => prev.filter((a) => a.id !== artifactId));
              }}
              onSendArtifactToChat={(art) => {
                setDraftText(`Let's review and act on this artifact (${art.title}):\n\n${art.content.slice(0, 3500)}`);
                setActiveNav('chats');
              }}
            />
          )}
          {rightTab === 'notepad' && (
            <NotepadPanel
              projectName={activeProject?.name || 'Project'}
              notesState={currentNotes}
              onUpdateNotes={handleUpdateNotes}
              onSendNoteToChat={handleSendNoteToChat}
            />
          )}
          {rightTab === 'browser' && (
            <BrowserPanel
              browserState={currentBrowserState}
              onUpdateBrowserState={handleUpdateBrowserState}
              onAnalyzeCapture={handleAnalyzeBrowserCapture}
              onRunBrowserAgent={handleRunBrowserAgent}
            />
          )}
          {rightTab === 'files' && (
            <FilesPanel
              projectPath={activeProject?.path || ''}
              sessionID={activeSessionId}
            />
          )}
          {rightTab === 'customize' && studioState && (
            <CustomizePanel
              settings={studioState.settings}
              onUpdateSettings={updateSettings}
              onStartSelfEnhance={handleStartSelfEnhance}
            />
          )}
        </div>
      </aside>

      <ModelPickerModal
        open={modelPickerOpen}
        onClose={() => setModelPickerOpen(false)}
        models={models}
        selectedModel={selectedModelKey}
        onSelectModel={(key) => setSelectedModelKey(key)}
        autoFailover={studioState?.settings.autoFailover ?? true}
        onToggleFailover={() =>
          updateSettings({ autoFailover: !(studioState?.settings.autoFailover ?? true) })
        }
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        status={status}
        onKeyConnected={() => refreshEngineData(activeProject?.path)}
        models={models}
        orchestrationModels={
          studioState?.settings.orchestrationModels || DEFAULT_ORCHESTRATION_MODELS
        }
        onUpdateOrchestrationModels={(next) => updateSettings({ orchestrationModels: next })}
      />

      <ProjectSettingsModal
        open={Boolean(projectSettingsTarget)}
        project={projectSettingsTarget}
        currentSettings={
          (projectSettingsTarget &&
            studioState?.settings.projectSettingsById?.[projectSettingsTarget.id]) ||
          {}
        }
        agents={studioState?.customAgents || []}
        onClose={() => setProjectSettingsTarget(null)}
        onSaveProject={handleSaveProjectSettings}
        onRemoveProject={handleRemoveProject}
        canRemove={(studioState?.projects.length || 0) > 1}
      />
    </div>
  );
}
