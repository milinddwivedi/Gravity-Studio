import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Bot,
  Check,
  CopyPlus,
  CornerDownLeft,
  ExternalLink,
  Globe,
  History,
  Loader2,
  Monitor,
  MoreVertical,
  Plus,
  RotateCw,
  SearchCheck,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Star,
  Tablet,
  Terminal as TerminalIcon,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { BrowserCapture, BrowserTab, ProjectBrowserState } from '../types';

interface BrowserPanelProps {
  browserState: ProjectBrowserState;
  onUpdateBrowserState: (next: ProjectBrowserState) => void;
  onAnalyzeCapture: (capture: BrowserCapture) => void;
  onRunBrowserAgent: (goal: string, currentUrl: string, consoleErrors: string[]) => void;
  customBookmarks?: Array<{ label: string; url: string }>;
  onAddCustomBookmark?: (bm: { label: string; url: string }) => void;
  onRemoveCustomBookmark?: (url: string) => void;
  isActive?: boolean;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
  playwrightConnected?: boolean;
  playwrightStatus?: string;
  onStartPlaywright?: () => Promise<{ ok: boolean; status?: string; error?: string }>;
  onOpenPluginsView?: () => void;
}

const DEFAULT_BOOKMARKS = [
  { label: 'Localhost 5173', url: 'http://localhost:5173' },
  { label: 'Localhost 3000', url: 'http://localhost:3000' },
  { label: 'Example', url: 'https://example.com' },
  { label: 'GitHub', url: 'https://github.com' }
];

function sanitizeUrl(raw: string): { ok: boolean; url?: string; error?: string } {
  let clean = raw.trim();
  if (!clean) return { ok: false, error: 'Enter a URL first.' };
  if (/^file:/i.test(clean)) {
    return {
      ok: false,
      error: 'Blocked for security: opening local file:// paths inside the browser is disabled.'
    };
  }
  if (/^(javascript|data|vbscript):/i.test(clean)) {
    return { ok: false, error: 'Blocked unsafe URL scheme.' };
  }
  if (!/^https?:\/\//i.test(clean)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(clean);
    if (isLocal) {
      clean = `http://${clean}`;
    } else if (!/\s/.test(clean) && clean.includes('.')) {
      clean = `https://${clean}`;
    } else {
      clean = `https://www.google.com/search?q=${encodeURIComponent(clean)}`;
    }
  }
  return { ok: true, url: clean };
}

export const BrowserPanel: React.FC<BrowserPanelProps> = ({
  browserState,
  onUpdateBrowserState,
  onAnalyzeCapture,
  onRunBrowserAgent,
  customBookmarks = [],
  onAddCustomBookmark,
  onRemoveCustomBookmark,
  isActive = true,
  onNotify,
  playwrightConnected,
  playwrightStatus,
  onStartPlaywright,
  onOpenPluginsView
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const webviewRefs = useRef<Record<string, any>>({});
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const browserStateRef = useRef(browserState);
  browserStateRef.current = browserState;
  const onUpdateRef = useRef(onUpdateBrowserState);
  onUpdateRef.current = onUpdateBrowserState;
  const initialUrlsRef = useRef<Record<string, string>>({});

  const [urlInput, setUrlInput] = useState('');
  const [agentGoal, setAgentGoal] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [securityWarning, setSecurityWarning] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [consoleErrorsMap, setConsoleErrorsMap] = useState<Record<string, string[]>>({});
  const [loadingMap, setLoadingMap] = useState<Record<string, boolean>>({});
  const [navStateMap, setNavStateMap] = useState<Record<string, { canGoBack: boolean; canGoForward: boolean }>>({});
  const [loadErrorMap, setLoadErrorMap] = useState<Record<string, { code: number; desc: string; url: string } | null>>({});
  const [viewportPreset, setViewportPreset] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [zoomMap, setZoomMap] = useState<Record<string, number>>({});
  const zoomMapRef = useRef(zoomMap);
  zoomMapRef.current = zoomMap;
  const [showConsoleDrawer, setShowConsoleDrawer] = useState(false);
  const [historyList, setHistoryList] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showBookmarksBar, setShowBookmarksBar] = useState(false);
  const [showAiTaskInput, setShowAiTaskInput] = useState(false);
  const [startingPlaywright, setStartingPlaywright] = useState(false);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dropTabId, setDropTabId] = useState<string | null>(null);
  const attachedElementsRef = useRef<WeakSet<object>>(new WeakSet());

  useEffect(() => {
    if (!statusNote) return;
    const t = setTimeout(() => setStatusNote(null), 4000);
    return () => clearTimeout(t);
  }, [statusNote]);

  const tabs =
    browserState.tabs.length > 0
      ? browserState.tabs
      : [{ id: 'tab-1', title: 'New Tab', url: 'https://example.com' }];
  const activeTab = tabs.find((t) => t.id === browserState.activeTabId) || tabs[0];
  for (const t of tabs) {
    if (!initialUrlsRef.current[t.id]) {
      initialUrlsRef.current[t.id] = t.url || 'https://example.com';
    }
  }

  useEffect(() => {
    if (urlInputRef.current !== document.activeElement) {
      setUrlInput(activeTab.url || '');
    }
  }, [activeTab.id, activeTab.url]);

  const updateTabMeta = (tabId: string, patch: Partial<BrowserTab>) => {
    const curState = browserStateRef.current;
    const curTabs =
      curState.tabs.length > 0
        ? curState.tabs
        : [{ id: 'tab-1', title: 'New Tab', url: 'https://example.com' }];
    const curTab = curTabs.find((t) => t.id === tabId);
    if (
      curTab &&
      Object.entries(patch).every(([k, v]) => (curTab as Record<string, any>)[k] === v)
    ) {
      return;
    }
    onUpdateRef.current({
      ...curState,
      tabs: curTabs.map((t) => (t.id === tabId ? { ...t, ...patch } : t))
    });
  };

  const addTab = (initialUrl = 'https://example.com') => {
    const check = sanitizeUrl(initialUrl);
    const safeUrl = check.ok && check.url ? check.url : 'https://example.com';
    const curState = browserStateRef.current;
    const curTabs =
      curState.tabs.length > 0
        ? curState.tabs
        : [{ id: 'tab-1', title: 'New Tab', url: 'https://example.com' }];
    const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    initialUrlsRef.current[id] = safeUrl;
    const nextTab: BrowserTab = { id, title: 'New Tab', url: safeUrl };
    onUpdateRef.current({
      activeTabId: id,
      tabs: [...curTabs, nextTab]
    });
  };

  const closeTab = (tabId: string) => {
    const curState = browserStateRef.current;
    const curTabs =
      curState.tabs.length > 0
        ? curState.tabs
        : [{ id: 'tab-1', title: 'New Tab', url: 'https://example.com' }];
    if (curTabs.length <= 1) {
      initialUrlsRef.current[tabId] = 'https://example.com';
      setConsoleErrorsMap((prev) => ({ ...prev, [tabId]: [] }));
      setLoadErrorMap((prev) => ({ ...prev, [tabId]: null }));
      updateTabMeta(tabId, { title: 'New Tab', url: 'https://example.com', favicon: undefined });
      try {
        webviewRefs.current[tabId]?.loadURL?.('https://example.com');
      } catch (err: any) {
        onNotify?.(err?.message || 'Failed to reset tab', 'info');
      }
      return;
    }
    delete initialUrlsRef.current[tabId];
    delete webviewRefs.current[tabId];
    setConsoleErrorsMap((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setLoadingMap((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setNavStateMap((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setLoadErrorMap((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setZoomMap((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    const idx = curTabs.findIndex((t) => t.id === tabId);
    const remaining = curTabs.filter((t) => t.id !== tabId);
    const nextActive =
      (curTabs.find((t) => t.id === curState.activeTabId)?.id || curTabs[0].id) === tabId
        ? remaining[Math.max(0, idx - 1)].id
        : curState.activeTabId;
    onUpdateRef.current({
      activeTabId: nextActive,
      tabs: remaining
    });
  };

  const reorderTab = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    const curState = browserStateRef.current;
    const copy = [...(curState.tabs || [])];
    const fromIdx = copy.findIndex((t) => t.id === fromId);
    const toIdx = copy.findIndex((t) => t.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onUpdateRef.current({ ...curState, tabs: copy });
  };

  const duplicateTab = () => {
    addTab(activeTab.url || 'https://example.com');
  };

  // Scope Browser keyboard shortcuts strictly when BrowserPanel is active AND focused
  useEffect(() => {
    if (!isActive) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (historyOpen || moreMenuOpen || showAiTaskInput)) {
        setHistoryOpen(false);
        setMoreMenuOpen(false);
        setShowAiTaskInput(false);
        return;
      }
      const root = containerRef.current;
      const activeEl = document.activeElement;
      if (!root || !activeEl || !root.contains(activeEl)) return;

      const curState = browserStateRef.current;
      const curTabs =
        curState.tabs.length > 0
          ? curState.tabs
          : [{ id: 'tab-1', title: 'New Tab', url: 'https://example.com' }];
      const curActiveId = curTabs.find((t) => t.id === curState.activeTabId)?.id || curTabs[0].id;

      if (e.ctrlKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        addTab();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        closeTab(curActiveId);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      } else if ((e.ctrlKey && e.key.toLowerCase() === 'r') || e.key === 'F5') {
        e.preventDefault();
        webviewRefs.current[curActiveId]?.reload?.();
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        const curIdx = curTabs.findIndex((t) => t.id === curActiveId);
        const delta = e.shiftKey ? -1 : 1;
        const nextIdx = (curIdx + delta + curTabs.length) % curTabs.length;
        onUpdateRef.current({ ...curState, activeTabId: curTabs[nextIdx].id });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isActive, historyOpen, moreMenuOpen, showAiTaskInput]);

  useEffect(() => {
    if (!historyOpen && !moreMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (historyOpen && historyPopoverRef.current && !historyPopoverRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [historyOpen, moreMenuOpen]);

  const syncNavState = (tabId: string, el: any) => {
    try {
      const canGoBack = typeof el?.canGoBack === 'function' ? Boolean(el.canGoBack()) : false;
      const canGoForward = typeof el?.canGoForward === 'function' ? Boolean(el.canGoForward()) : false;
      setNavStateMap((prev) => {
        const cur = prev[tabId];
        if (cur && cur.canGoBack === canGoBack && cur.canGoForward === canGoForward) return prev;
        return { ...prev, [tabId]: { canGoBack, canGoForward } };
      });
    } catch (err: any) {
      onNotify?.(err?.message || 'Failed to sync nav state', 'info');
    }
  };

  const attachWebviewRef = (tabId: string, el: any) => {
    if (!el) return;
    webviewRefs.current[tabId] = el;
    if (attachedElementsRef.current.has(el)) return;
    attachedElementsRef.current.add(el);

    el.addEventListener('did-start-loading', () => {
      setLoadingMap((prev) => ({ ...prev, [tabId]: true }));
      setLoadErrorMap((prev) => ({ ...prev, [tabId]: null }));
    });
    el.addEventListener('dom-ready', () => {
      try {
        el.setZoomFactor?.(zoomMapRef.current[tabId] ?? 1);
      } catch (err: any) {
        onNotify?.(err?.message || 'Failed to set zoom factor', 'info');
      }
      syncNavState(tabId, el);
    });
    el.addEventListener('did-stop-loading', () => {
      setLoadingMap((prev) => ({ ...prev, [tabId]: false }));
      try {
        el.setZoomFactor?.(zoomMapRef.current[tabId] ?? 1);
      } catch (err: any) {
        onNotify?.(err?.message || 'Failed to set zoom factor', 'info');
      }
      syncNavState(tabId, el);
    });
    el.addEventListener('did-fail-load', (e: any) => {
      setLoadingMap((prev) => ({ ...prev, [tabId]: false }));
      if (e && e.errorCode === -3) return; // ignore aborted user navigations
      if (e && e.isMainFrame !== false) {
        setLoadErrorMap((prev) => ({
          ...prev,
          [tabId]: {
            code: Number(e.errorCode || -1),
            desc: String(e.errorDescription || 'Page failed to load'),
            url: String(e.validatedURL || '')
          }
        }));
      }
    });
    el.addEventListener('did-navigate', (e: any) => {
      if (e.url) {
        if (/^(file|javascript|vbscript):/i.test(e.url)) {
          setSecurityWarning('Blocked unsafe navigation inside browser.');
          Promise.resolve(el.loadURL('https://example.com')).catch(() => {});
          return;
        }
        setLoadErrorMap((prev) => ({ ...prev, [tabId]: null }));
        setHistoryList((prev) => [e.url, ...prev.filter((u) => u !== e.url).slice(0, 14)]);
        updateTabMeta(tabId, { url: e.url });
        syncNavState(tabId, el);
      }
    });
    el.addEventListener('did-navigate-in-page', (e: any) => {
      if (e.url) {
        updateTabMeta(tabId, { url: e.url });
        syncNavState(tabId, el);
      }
    });
    el.addEventListener('page-title-updated', (e: any) => {
      if (e.title) updateTabMeta(tabId, { title: e.title });
    });
    el.addEventListener('page-favicon-updated', (e: any) => {
      if (Array.isArray(e.favicons) && e.favicons[0]) {
        updateTabMeta(tabId, { favicon: e.favicons[0] });
      }
    });
    el.addEventListener('new-window', (e: any) => {
      if (e.url && /^https?:\/\//i.test(e.url)) {
        addTab(e.url);
      }
    });
    el.addEventListener('console-message', (e: any) => {
      if (e.level >= 2 && e.message) {
        const raw = String(e.message).trim();
        if (
          /^%?c?Electron Security Warning\b/i.test(raw) ||
          raw.includes('Electron Security Warning (Insecure Content-Security-Policy)')
        ) {
          return;
        }
        const cleaned = raw.replace(/^%c\s*/i, '').replace(/\bfont-weight:\s*bold;\s*/gi, '').trim();
        if (!cleaned) return;
        setConsoleErrorsMap((prev) => {
          const cur = prev[tabId] || [];
          return { ...prev, [tabId]: [...cur.slice(-19), cleaned] };
        });
      }
    });
  };

  const applyZoom = (nextZoom: number) => {
    const clamped = Math.min(1.5, Math.max(0.6, Number(nextZoom.toFixed(2))));
    setZoomMap((prev) => ({ ...prev, [activeTab.id]: clamped }));
    try {
      webviewRefs.current[activeTab.id]?.setZoomFactor?.(clamped);
    } catch (err: any) {
      onNotify?.(err?.message || 'Failed to apply zoom', 'info');
    }
  };

  const navigateTo = (target: string) => {
    setSecurityWarning(null);
    setHistoryOpen(false);
    const check = sanitizeUrl(target);
    if (!check.ok || !check.url) {
      setSecurityWarning(check.error || 'Invalid URL');
      return;
    }
    setConsoleErrorsMap((prev) => ({ ...prev, [activeTab.id]: [] }));
    setLoadErrorMap((prev) => ({ ...prev, [activeTab.id]: null }));
    updateTabMeta(activeTab.id, { url: check.url });
    const wv = webviewRefs.current[activeTab.id];
    if (wv && typeof wv.loadURL === 'function') {
      Promise.resolve(wv.loadURL(check.url)).catch(() => onNotify?.('Failed to load URL', 'info'));
    }
  };

  const handleAnalyze = async (inspectDom = false) => {
    if (loadErrorMap[activeTab.id]) {
      setStatusNote('Page failed to load — fix or retry the URL before analyzing.');
      return;
    }
    const wv = webviewRefs.current[activeTab.id];
    if (!wv || typeof wv.getWebContentsId !== 'function') {
      setStatusNote('Open a web page first, then click Analyze.');
      return;
    }
    setCapturing(true);
    setStatusNote(null);
    try {
      const wcId = wv.getWebContentsId();
      const capture = inspectDom
        ? await window.gravityAPI.inspectWebviewDom(wcId)
        : await window.gravityAPI.captureWebview(wcId);
      const tabErrs = consoleErrorsMap[activeTab.id] || [];
      if (inspectDom) {
        const extra = `DOM Stats: ${capture.viewport?.width || '?'}x${capture.viewport?.height || '?'}px · ${capture.buttonCount || 0} buttons · ${capture.linkCount || 0} links · ${capture.inputCount || 0} inputs · ${capture.brokenImages?.length || 0} broken images.`;
        capture.summary = `${extra}\n${capture.summary || ''}`;
      }
      onAnalyzeCapture({ ...capture, consoleErrors: tabErrs });
      setStatusNote(
        inspectDom
          ? 'Page health check & screenshot sent to Chat!'
          : 'Page screenshot & summary sent to Chat!'
      );
    } catch (err: any) {
      setStatusNote(`Could not capture page: ${err?.message || 'Try reloading'}`);
    } finally {
      setCapturing(false);
    }
  };

  const activeErrors = consoleErrorsMap[activeTab.id] || [];
  const activeLoading = Boolean(loadingMap[activeTab.id]);
  const activeLoadError = loadErrorMap[activeTab.id] || null;
  const activeZoom = zoomMap[activeTab.id] ?? 1;
  const activeNavState = navStateMap[activeTab.id] || { canGoBack: false, canGoForward: false };
  const allBookmarks = [...DEFAULT_BOOKMARKS, ...customBookmarks];

  const viewportWidthStyle =
    viewportPreset === 'mobile' ? 390 : viewportPreset === 'tablet' ? 768 : '100%';

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      onMouseDown={() => {
        if (containerRef.current && !containerRef.current.contains(document.activeElement)) {
          containerRef.current.focus({ preventScroll: true });
        }
      }}
      style={{ display: 'flex', flexDirection: 'column', height: '100%', outline: 'none' }}
    >
      {/* Row 1: Chrome-Style Tab Strip (Draggable) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-end',
          gap: 3,
          height: 34,
          padding: '5px 8px 0',
          background: 'var(--md-sys-color-surface-container)',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          overflowX: 'auto',
          scrollbarWidth: 'none'
        }}
      >
        {tabs.map((tab) => {
          const isSel = tab.id === activeTab.id;
          const isLoading = Boolean(loadingMap[tab.id]);
          return (
            <div
              key={tab.id}
              data-testid="browser-tab"
              draggable
              onDragStart={() => setDragTabId(tab.id)}
              onDragOver={(e) => {
                if (!dragTabId || dragTabId === tab.id) return;
                e.preventDefault();
                setDropTabId(tab.id);
              }}
              onDrop={() => {
                if (dragTabId && dragTabId !== tab.id) reorderTab(dragTabId, tab.id);
                setDragTabId(null);
                setDropTabId(null);
              }}
              onDragEnd={() => {
                setDragTabId(null);
                setDropTabId(null);
              }}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(tab.id);
                }
              }}
              className={dropTabId === tab.id ? 'ag-drop-target' : ''}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                height: 29,
                maxWidth: 164,
                minWidth: 86,
                padding: '0 6px 0 9px',
                borderRadius: '9px 9px 0 0',
                background: isSel
                  ? 'var(--md-sys-color-surface-container-lowest)'
                  : 'transparent',
                border: isSel
                  ? '1px solid var(--md-sys-color-outline-variant)'
                  : '1px solid transparent',
                borderBottom: isSel ? '1px solid var(--md-sys-color-surface-container-lowest)' : 'none',
                marginBottom: isSel ? -1 : 0,
                fontSize: 11.5,
                flexShrink: 0,
                transition: 'background-color 110ms ease'
              }}
            >
              <button
                onClick={() =>
                  onUpdateRef.current({ ...browserStateRef.current, activeTabId: tab.id })
                }
                style={{
                  border: 'none',
                  background: 'transparent',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  cursor: 'pointer',
                  padding: 0,
                  minWidth: 0,
                  flex: 1,
                  color: isSel ? 'var(--md-sys-color-on-surface)' : 'var(--md-sys-color-on-surface-variant)'
                }}
                title={tab.url}
              >
                {isLoading ? (
                  <Loader2 size={11} className="spin" />
                ) : tab.favicon ? (
                  <img src={tab.favicon} alt="" style={{ width: 12, height: 12, borderRadius: 2, flexShrink: 0 }} />
                ) : (
                  <Globe size={11} style={{ flexShrink: 0 }} />
                )}
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontWeight: isSel ? 600 : 400
                  }}
                >
                  {tab.title || 'New Tab'}
                </span>
              </button>
              <button
                data-testid="browser-close-tab"
                onClick={() => closeTab(tab.id)}
                className="m3-icon-btn"
                style={{ width: 16, height: 16, flexShrink: 0, opacity: isSel ? 0.78 : 0.45 }}
                title="Close tab (Ctrl+W)"
              >
                <X size={10} />
              </button>
            </div>
          );
        })}

        <button
          data-testid="browser-new-tab"
          className="m3-icon-btn"
          style={{ width: 24, height: 24, flexShrink: 0, marginBottom: 3, marginLeft: 2 }}
          onClick={() => addTab()}
          title="New tab (Ctrl+T)"
        >
          <Plus size={14} />
        </button>
      </div>

      {activeLoading && (
        <div style={{ height: 2, background: 'var(--md-sys-color-primary)', width: '100%' }} className="pulse-dot" />
      )}

      {/* Row 2: Chrome-Style Omnibox + Slim Bookmarks Strip */}
      <div
        style={{
          padding: '6px 8px',
          background: 'var(--md-sys-color-surface-container-lowest)',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          flexDirection: 'column',
          gap: 5,
          position: 'relative'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26, flexShrink: 0 }}
            disabled={!activeNavState.canGoBack}
            onClick={() => webviewRefs.current[activeTab.id]?.goBack?.()}
            title="Back"
          >
            <ArrowLeft size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26, flexShrink: 0 }}
            disabled={!activeNavState.canGoForward}
            onClick={() => webviewRefs.current[activeTab.id]?.goForward?.()}
            title="Forward"
          >
            <ArrowRight size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26, flexShrink: 0 }}
            onClick={() => {
              const wv = webviewRefs.current[activeTab.id];
              if (activeLoading) wv?.stop?.();
              else wv?.reload?.();
            }}
            title={activeLoading ? 'Stop loading' : 'Reload (Ctrl+R)'}
          >
            {activeLoading ? <X size={13} /> : <RotateCw size={13} />}
          </button>

          {/* Chrome-Style Omnibox Pill */}
          <div
            className="ag-omnibox"
            style={{
              flex: 1,
              minWidth: 0,
              height: 32,
              borderRadius: 9999,
              background: 'var(--md-sys-color-surface-container)',
              border: '1px solid transparent',
              display: 'flex',
              alignItems: 'center',
              paddingLeft: 11,
              paddingRight: 4,
              gap: 3,
              transition: 'border-color 140ms ease, background-color 140ms ease'
            }}
          >
            <Globe size={12} style={{ color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.7, flexShrink: 0 }} />
            <input
              ref={urlInputRef}
              data-testid="browser-url-input"
              style={{
                flex: 1,
                minWidth: 0,
                height: '100%',
                border: 'none',
                background: 'transparent',
                color: 'var(--md-sys-color-on-surface)',
                fontFamily: 'var(--md-font-sans)',
                fontSize: 12.5,
                outline: 'none',
                padding: '0 4px'
              }}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) navigateTo(urlInput);
              }}
              placeholder="Search Google or type a website address"
            />
            {onAddCustomBookmark && (() => {
              const isBookmarked = Boolean(activeTab.url && allBookmarks.some((b) => b.url === activeTab.url));
              const isCustomBm = Boolean(activeTab.url && customBookmarks.some((b) => b.url === activeTab.url));
              return (
                <button
                  className="m3-icon-btn"
                  style={{
                    width: 24,
                    height: 24,
                    flexShrink: 0,
                    color: isBookmarked ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-on-surface-variant)'
                  }}
                  onClick={() => {
                    if (!activeTab.url || !/^https?:\/\//i.test(activeTab.url)) {
                      setStatusNote('Open a web page first to bookmark it.');
                      return;
                    }
                    if (isBookmarked) {
                      if (isCustomBm && onRemoveCustomBookmark) {
                        onRemoveCustomBookmark(activeTab.url);
                        setStatusNote('Bookmark removed.');
                      } else {
                        setStatusNote('This page is already in your bookmarks bar.');
                      }
                      return;
                    }
                    const label = (activeTab.title || activeTab.url || 'Bookmark').slice(0, 18);
                    onAddCustomBookmark({ label, url: activeTab.url });
                    setStatusNote(`Saved "${label}" to bookmarks.`);
                  }}
                  title={isBookmarked ? 'Bookmarked' : 'Bookmark this page'}
                >
                  <Star size={13} fill={isBookmarked ? 'currentColor' : 'none'} />
                </button>
              );
            })()}
            <button
              data-testid="browser-go"
              className="m3-icon-btn"
              style={{ width: 24, height: 24, flexShrink: 0, color: 'var(--md-sys-color-on-surface-variant)' }}
              onClick={() => navigateTo(urlInput)}
              title="Go to address"
              aria-label="Go"
            >
              <CornerDownLeft size={12} />
            </button>
          </div>

          {/* Primary Plain-English Action: Ask AI */}
          <button
            data-testid="browser-ask-ai"
            className="m3-btn m3-btn-filled"
            style={{ height: 28, fontSize: 11.5, padding: '0 10px', flexShrink: 0, gap: 5 }}
            disabled={capturing}
            onClick={() => handleAnalyze(false)}
            title="Send a screenshot and summary of this page to Chat"
          >
            <Sparkles size={12} />
            {capturing ? 'Sending...' : 'Ask AI'}
          </button>

          {/* Real Page Errors Badge (hidden when 0 errors) */}
          {activeErrors.length > 0 && (
            <button
              data-testid="browser-error-badge"
              onClick={() => setShowConsoleDrawer((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                height: 26,
                fontSize: 11,
                fontWeight: 600,
                padding: '0 8px',
                borderRadius: 9999,
                border: 'none',
                cursor: 'pointer',
                flexShrink: 0,
                background: 'var(--md-sys-color-error-container)',
                color: 'var(--md-sys-color-on-error-container)'
              }}
              title="Show errors reported by this website"
            >
              <AlertCircle size={11} />
              {activeErrors.length}
            </button>
          )}

          {/* History Button & Popover */}
          <div ref={historyPopoverRef} style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
            <button
              data-testid="browser-history-btn"
              className={`m3-icon-btn ${historyOpen ? 'active' : ''}`}
              style={{ width: 26, height: 26 }}
              onClick={() => {
                setMoreMenuOpen(false);
                setHistoryOpen((v) => !v);
              }}
              title="Recent pages"
            >
              <History size={13} />
            </button>
            {historyOpen && (
              <div
                data-testid="browser-history-popover"
                className="ag-popover"
                style={{
                  position: 'absolute',
                  top: 32,
                  right: 0,
                  width: 280,
                  maxHeight: 220,
                  overflowY: 'auto',
                  padding: 6,
                  zIndex: 45
                }}
              >
                {historyList.length === 0 ? (
                  <div style={{ padding: '10px 8px', fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', textAlign: 'center' }}>
                    No pages visited in this session yet.
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 6px 4px', fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      <span>Recent History</span>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                        onClick={() => setHistoryList([])}
                      >
                        Clear
                      </button>
                    </div>
                    {historyList.map((u) => (
                      <button
                        key={u}
                        className="ag-row-hover"
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '5px 8px',
                          border: 'none',
                          background: 'transparent',
                          borderRadius: 6,
                          cursor: 'pointer',
                          fontSize: 11.5,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                        onClick={() => navigateTo(u)}
                      >
                        {u}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Chrome-Style More Menu (⋮) */}
          <div ref={moreMenuRef} style={{ position: 'relative', display: 'inline-flex', flexShrink: 0 }}>
            <button
              data-testid="browser-more-menu-btn"
              className={`m3-icon-btn ${moreMenuOpen ? 'active' : ''}`}
              style={{ width: 26, height: 26 }}
              onClick={() => {
                setHistoryOpen(false);
                setMoreMenuOpen((v) => !v);
              }}
              title="Browser menu (Screen size, Zoom, AI tools)"
            >
              <MoreVertical size={13} />
            </button>
            {moreMenuOpen && (
              <div
                data-testid="browser-more-menu"
                className="ag-popover"
                style={{
                  position: 'absolute',
                  top: 32,
                  right: 0,
                  width: 248,
                  padding: 8,
                  zIndex: 46,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6
                }}
              >
                {/* Screen Size */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--md-sys-color-on-surface-variant)' }}>Screen Size</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    {(
                      [
                        { id: 'desktop', label: 'Desktop', Icon: Monitor },
                        { id: 'tablet', label: 'Tablet', Icon: Tablet },
                        { id: 'mobile', label: 'Phone', Icon: Smartphone }
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        className={`m3-icon-btn ${viewportPreset === id ? 'active' : ''}`}
                        style={{
                          width: 26,
                          height: 24,
                          borderRadius: 6,
                          background: viewportPreset === id ? 'var(--md-sys-color-secondary-container)' : undefined,
                          color: viewportPreset === id ? 'var(--md-sys-color-on-secondary-container)' : undefined
                        }}
                        onClick={() => setViewportPreset(id)}
                        title={label}
                      >
                        <Icon size={12} />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Zoom */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '2px 4px', gap: 6 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 500, color: 'var(--md-sys-color-on-surface-variant)' }}>Zoom</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                    <button className="m3-icon-btn" style={{ width: 24, height: 24 }} onClick={() => applyZoom(activeZoom - 0.1)} title="Zoom out">
                      <ZoomOut size={12} />
                    </button>
                    <button
                      data-testid="browser-zoom-reset"
                      className="m3-chip"
                      style={{ height: 22, fontSize: 11, padding: '0 7px', border: 'none', background: 'transparent' }}
                      onClick={() => applyZoom(1)}
                      title="Reset zoom to 100%"
                    >
                      {Math.round(activeZoom * 100)}%
                    </button>
                    <button className="m3-icon-btn" style={{ width: 24, height: 24 }} onClick={() => applyZoom(activeZoom + 0.1)} title="Zoom in">
                      <ZoomIn size={12} />
                    </button>
                  </div>
                </div>

                <div style={{ height: 1, background: 'var(--md-sys-color-outline-variant)', margin: '2px 0' }} />

                {/* AI Tools */}
                <button
                  className="ag-timeline-row"
                  style={{ height: 28, fontSize: 12, color: 'var(--md-sys-color-on-surface)' }}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    handleAnalyze(true);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <SearchCheck size={13} color="var(--md-sys-color-primary)" />
                    Check Page Health
                  </span>
                </button>
                <button
                  className="ag-timeline-row"
                  style={{ height: 28, fontSize: 12, color: 'var(--md-sys-color-on-surface)' }}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setShowAiTaskInput((v) => !v);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Bot size={13} color="var(--md-sys-color-primary)" />
                    {showAiTaskInput ? 'Hide AI Task Bar' : 'Ask AI to Click or Test...'}
                  </span>
                </button>

                <div style={{ height: 1, background: 'var(--md-sys-color-outline-variant)', margin: '2px 0' }} />

                {/* Standard Browser Actions */}
                <button
                  className="ag-timeline-row"
                  style={{ height: 28, fontSize: 12, color: 'var(--md-sys-color-on-surface)' }}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    duplicateTab();
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <CopyPlus size={13} />
                    Duplicate Tab
                  </span>
                </button>
                <button
                  className="ag-timeline-row"
                  style={{ height: 28, fontSize: 12, color: 'var(--md-sys-color-on-surface)' }}
                  disabled={!activeTab.url || !/^https?:\/\//i.test(activeTab.url)}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (activeTab.url && /^https?:\/\//i.test(activeTab.url)) {
                      window.gravityAPI.openExternal(activeTab.url);
                      onNotify?.('Opened page in your default browser', 'info');
                    }
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <ExternalLink size={13} />
                    Open in Chrome / Default
                  </span>
                </button>
                <button
                  className="ag-timeline-row"
                  style={{ height: 28, fontSize: 12, color: 'var(--md-sys-color-on-surface)' }}
                  onClick={() => setShowBookmarksBar((v) => !v)}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Bookmark size={13} />
                    Bookmarks Bar
                  </span>
                  {showBookmarksBar && <Check size={12} color="var(--md-sys-color-primary)" />}
                </button>
                <button
                  className="ag-timeline-row"
                  style={{ height: 28, fontSize: 12, color: 'var(--md-sys-color-on-surface)' }}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    const wv = webviewRefs.current[activeTab.id];
                    try {
                      if (wv?.isDevToolsOpened?.()) wv.closeDevTools?.();
                      else wv?.openDevTools?.();
                    } catch (err: any) {
                      onNotify?.(err?.message || 'Could not toggle page inspector', 'info');
                    }
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <TerminalIcon size={13} />
                    Inspect Page (DevTools)
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Row 3: Slim Chrome Bookmarks Strip */}
        {showBookmarksBar && allBookmarks.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              overflowX: 'auto',
              flexWrap: 'nowrap',
              scrollbarWidth: 'none',
              paddingTop: 1
            }}
          >
            {allBookmarks.map((bm) => {
              const isCustom = onRemoveCustomBookmark && !DEFAULT_BOOKMARKS.some((d) => d.url === bm.url);
              return (
                <div
                  key={bm.url}
                  className="m3-chip"
                  style={{
                    height: 22,
                    fontSize: 10.5,
                    borderRadius: 9999,
                    padding: isCustom ? '0 4px 0 8px' : '0 8px',
                    gap: 4,
                    borderColor: 'transparent',
                    background: 'var(--md-sys-color-surface-container)',
                    flexShrink: 0
                  }}
                >
                  <button
                    onClick={() => navigateTo(bm.url)}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      cursor: 'pointer',
                      padding: 0,
                      font: 'inherit'
                    }}
                  >
                    <Globe size={10} style={{ opacity: 0.7 }} />
                    {bm.label}
                  </button>
                  {isCustom && (
                    <button
                      onClick={() => onRemoveCustomBookmark!(bm.url)}
                      title={`Remove bookmark "${bm.label}"`}
                      style={{
                        border: 'none',
                        background: 'transparent',
                        color: 'inherit',
                        display: 'inline-flex',
                        alignItems: 'center',
                        cursor: 'pointer',
                        padding: 2
                      }}
                    >
                      <X size={9} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Conditional AI Page Task Bar (opened from ⋮ menu) */}
        {showAiTaskInput && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, paddingTop: 2 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, fontSize: 11 }}>
              <span
                data-testid="playwright-status-badge"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  color: playwrightConnected ? 'var(--md-sys-color-tertiary)' : 'var(--md-sys-color-on-surface-variant)'
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    background: playwrightConnected
                      ? '#16a34a'
                      : playwrightStatus === 'saved_not_loaded'
                        ? '#d97706'
                        : 'var(--md-sys-color-outline)'
                  }}
                />
                {playwrightConnected
                  ? 'Browser Agent Ready (Playwright MCP live)'
                  : playwrightStatus === 'saved_not_loaded'
                    ? 'Browser Agent Not Loaded Yet'
                    : playwrightStatus === 'error'
                      ? 'Browser Agent Error'
                      : 'Browser Agent Disabled'}
              </span>
              {!playwrightConnected && (
                playwrightStatus === 'saved_not_loaded' && onStartPlaywright ? (
                  <button
                    data-testid="playwright-start-btn"
                    className="m3-chip"
                    style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
                    disabled={startingPlaywright}
                    onClick={async () => {
                      setStartingPlaywright(true);
                      const res = await onStartPlaywright();
                      setStartingPlaywright(false);
                      if (res?.ok) onNotify?.('Playwright Browser Agent is live!', 'success');
                      else onNotify?.(res?.error || 'Could not start Playwright Browser Agent.', 'error');
                    }}
                  >
                    {startingPlaywright ? <Loader2 size={10} className="spin" /> : null}
                    {startingPlaywright ? 'Starting...' : 'Start Now'}
                  </button>
                ) : onOpenPluginsView ? (
                  <button
                    className="m3-chip"
                    style={{ height: 22, padding: '0 8px', fontSize: 10.5 }}
                    onClick={onOpenPluginsView}
                  >
                    Open Plugins
                  </button>
                ) : null
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <input
                data-testid="browser-ai-task-input"
                className="m3-input"
                autoFocus
                style={{ height: 28, fontSize: 11.5, padding: '0 10px', flex: 1, borderRadius: 9999 }}
                value={agentGoal}
                onChange={(e) => setAgentGoal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && agentGoal.trim()) {
                    onRunBrowserAgent(agentGoal, activeTab.url, activeErrors);
                    setAgentGoal('');
                  }
                }}
                placeholder={
                  playwrightConnected === false
                    ? playwrightStatus === 'saved_not_loaded'
                      ? 'Click "Start Now" above to launch Playwright...'
                      : 'Enable Playwright in Plugins to let AI interact with pages...'
                    : 'Tell AI what to click, test, or check on this page...'
                }
              />
              <button
                className="m3-btn m3-btn-tonal"
                style={{ height: 28, padding: '0 10px', fontSize: 11 }}
                disabled={!agentGoal.trim()}
                onClick={() => {
                  onRunBrowserAgent(agentGoal, activeTab.url, activeErrors);
                  setAgentGoal('');
                }}
              >
                <Bot size={12} />
                Run
              </button>
              <button
                className="m3-icon-btn"
                style={{ width: 24, height: 24 }}
                onClick={() => setShowAiTaskInput(false)}
                title="Close AI task bar"
              >
                <X size={12} />
              </button>
            </div>
          </div>
        )}

        {/* Real Website Errors Drawer */}
        {showConsoleDrawer && activeErrors.length > 0 && (
          <div
            className="m3-card"
            style={{
              padding: 8,
              background: 'var(--md-sys-color-surface)',
              maxHeight: 120,
              overflowY: 'auto',
              fontSize: 11,
              fontFamily: 'var(--md-font-mono)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5, fontFamily: 'var(--md-font-sans)' }}>
              <strong style={{ fontSize: 11.5 }}>Page Errors ({activeErrors.length})</strong>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  className="m3-chip"
                  style={{ height: 21, padding: '0 7px', fontSize: 10.5 }}
                  onClick={() => {
                    onRunBrowserAgent('Help diagnose and fix these page errors', activeTab.url, activeErrors);
                    setShowConsoleDrawer(false);
                  }}
                >
                  <Sparkles size={10} /> Ask AI to Fix
                </button>
                <button
                  className="m3-btn m3-btn-text"
                  style={{ height: 21, padding: '0 6px', fontSize: 10.5 }}
                  onClick={() => setConsoleErrorsMap((prev) => ({ ...prev, [activeTab.id]: [] }))}
                >
                  Clear
                </button>
              </div>
            </div>
            {activeErrors.map((err, i) => (
              <div key={i} style={{ color: 'var(--md-sys-color-error)', marginBottom: 2 }}>
                • {err}
              </div>
            ))}
          </div>
        )}

        {securityWarning && (
          <div
            data-testid="browser-security-warning"
            style={{
              padding: '6px 10px',
              borderRadius: 10,
              background: 'var(--md-sys-color-error-container)',
              color: 'var(--md-sys-color-on-error-container)',
              fontSize: 11.5,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <ShieldAlert size={14} />
              <span>{securityWarning}</span>
            </div>
            <button className="m3-icon-btn" style={{ width: 20, height: 20 }} onClick={() => setSecurityWarning(null)}>
              <X size={12} />
            </button>
          </div>
        )}

        {statusNote && (
          <div style={{ fontSize: 11, color: 'var(--md-sys-color-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={11} />
            <span>{statusNote}</span>
          </div>
        )}
      </div>

      {/* Mounted Webview Stack with Responsive Viewport Preview */}
      <div
        style={{
          flex: 1,
          position: 'relative',
          background: 'var(--md-sys-color-surface-container)',
          display: 'flex',
          justifyContent: 'center',
          overflow: 'auto'
        }}
      >
        <div
          style={{
            width: viewportWidthStyle,
            maxWidth: '100%',
            height: '100%',
            background: '#ffffff',
            position: 'relative',
            boxShadow: viewportPreset !== 'desktop' ? 'var(--md-elevation-2)' : 'none',
            transition: 'width 180ms ease'
          }}
        >
          {tabs.map((tab) => (
            <webview
              key={tab.id}
              ref={(el: any) => attachWebviewRef(tab.id, el)}
              src={initialUrlsRef.current[tab.id] || tab.url}
              style={{
                width: '100%',
                height: '100%',
                display: tab.id === activeTab.id ? 'inline-flex' : 'none'
              }}
            />
          ))}
          {activeLoadError && (
            <div
              data-testid="browser-load-error"
              style={{
                position: 'absolute',
                inset: 0,
                background: 'var(--md-sys-color-surface)',
                color: 'var(--md-sys-color-on-surface)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 24,
                textAlign: 'center',
                gap: 10
              }}
            >
              <AlertCircle size={28} color="var(--md-sys-color-error)" />
              <div style={{ fontWeight: 600, fontSize: 14 }}>Could not reach page</div>
              <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', maxWidth: 340 }}>
                {activeLoadError.desc} (code {activeLoadError.code})
                {activeLoadError.url ? ` — ${activeLoadError.url}` : ''}
              </div>
              <button
                className="m3-btn m3-btn-filled"
                style={{ height: 32, fontSize: 12 }}
                onClick={() => navigateTo(activeLoadError.url || activeTab.url)}
              >
                <RotateCw size={12} /> Try Again
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
