import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookmarkPlus,
  Bot,
  Camera,
  CopyPlus,
  ExternalLink,
  Globe,
  History,
  Loader2,
  Monitor,
  Plus,
  RotateCw,
  SearchCheck,
  ShieldAlert,
  Smartphone,
  Sparkles,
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
  playwrightConnected
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement | null>(null);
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
      if (e.key === 'Escape' && historyOpen) {
        setHistoryOpen(false);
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
  }, [isActive, historyOpen]);

  useEffect(() => {
    if (!historyOpen) return;
    const onDown = (e: MouseEvent) => {
      if (historyPopoverRef.current && !historyPopoverRef.current.contains(e.target as Node)) {
        setHistoryOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [historyOpen]);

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
        setConsoleErrorsMap((prev) => {
          const cur = prev[tabId] || [];
          return { ...prev, [tabId]: [...cur.slice(-19), String(e.message)] };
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
          ? 'DOM audit, broken images & screenshot added to Chat!'
          : 'Active tab screenshot, text & console errors added to Chat!'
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
      {/* Multi-Tab Strip (Draggable) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          padding: '6px 8px',
          background: 'var(--md-sys-color-surface-container)',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          overflowX: 'auto'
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
                height: 28,
                maxWidth: 160,
                padding: '0 6px 0 8px',
                borderRadius: 10,
                background: isSel
                  ? 'var(--md-sys-color-surface-container-lowest)'
                  : 'transparent',
                border: isSel
                  ? '1px solid var(--md-sys-color-outline-variant)'
                  : '1px solid transparent',
                fontSize: 11.5,
                flexShrink: 0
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
                  maxWidth: 118
                }}
                title={tab.url}
              >
                {isLoading ? (
                  <Loader2 size={11} className="pulse-dot" />
                ) : tab.favicon ? (
                  <img src={tab.favicon} alt="" style={{ width: 12, height: 12, borderRadius: 2 }} />
                ) : (
                  <Globe size={11} />
                )}
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontWeight: isSel ? 600 : 400
                  }}
                >
                  {tab.title || 'Tab'}
                </span>
              </button>
              <button
                data-testid="browser-close-tab"
                onClick={() => closeTab(tab.id)}
                className="m3-icon-btn"
                style={{ width: 18, height: 18 }}
                title="Close tab (Ctrl+W)"
              >
                <X size={11} />
              </button>
            </div>
          );
        })}

        <button
          data-testid="browser-new-tab"
          className="m3-icon-btn"
          style={{ width: 26, height: 26, flexShrink: 0 }}
          onClick={() => addTab()}
          title="New tab (Ctrl+T)"
        >
          <Plus size={14} />
        </button>
        <button
          className="m3-icon-btn"
          style={{ width: 26, height: 26, flexShrink: 0 }}
          onClick={duplicateTab}
          title="Duplicate active tab"
        >
          <CopyPlus size={13} />
        </button>
      </div>

      {activeLoading && (
        <div style={{ height: 2, background: 'var(--md-sys-color-primary)', width: '100%' }} className="pulse-dot" />
      )}

      {/* Navigation & Responsive Controls */}
      <div
        style={{
          padding: '8px 10px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          position: 'relative'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            disabled={!activeNavState.canGoBack}
            onClick={() => webviewRefs.current[activeTab.id]?.goBack?.()}
            title="Back"
          >
            <ArrowLeft size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            disabled={!activeNavState.canGoForward}
            onClick={() => webviewRefs.current[activeTab.id]?.goForward?.()}
            title="Forward"
          >
            <ArrowRight size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            onClick={() => {
              const wv = webviewRefs.current[activeTab.id];
              if (activeLoading) wv?.stop?.();
              else wv?.reload?.();
            }}
            title={activeLoading ? 'Stop loading' : 'Reload (Ctrl+R / F5)'}
          >
            {activeLoading ? <X size={13} /> : <RotateCw size={13} />}
          </button>

          <input
            ref={urlInputRef}
            data-testid="browser-url-input"
            className="m3-input"
            style={{ height: 30, borderRadius: 9999, fontSize: 12, padding: '0 11px', flex: 1 }}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) navigateTo(urlInput);
            }}
            placeholder="Enter website, localhost URL, or search query (Ctrl+L)..."
          />
          <button
            data-testid="browser-go"
            className="m3-btn m3-btn-tonal"
            style={{ height: 29, padding: '0 9px', fontSize: 11.5 }}
            onClick={() => navigateTo(urlInput)}
          >
            Go
          </button>
          {onAddCustomBookmark && (
            <button
              className="m3-icon-btn"
              style={{ width: 26, height: 26 }}
              onClick={() => {
                if (!activeTab.url || !/^https?:\/\//i.test(activeTab.url)) {
                  setStatusNote('Open a web URL before bookmarking.');
                  return;
                }
                if (allBookmarks.some((b) => b.url === activeTab.url)) {
                  setStatusNote('This URL is already bookmarked.');
                  return;
                }
                const label = (activeTab.title || activeTab.url || 'Bookmark').slice(0, 18);
                onAddCustomBookmark({ label, url: activeTab.url });
                setStatusNote(`Saved bookmark "${label}"`);
              }}
              title="Bookmark this URL"
            >
              <BookmarkPlus size={13} />
            </button>
          )}
          <div ref={historyPopoverRef} style={{ position: 'relative', display: 'inline-flex' }}>
            <button
              data-testid="browser-history-btn"
              className={`m3-icon-btn ${historyOpen ? 'active' : ''}`}
              style={{ width: 26, height: 26 }}
              onClick={() => setHistoryOpen((v) => !v)}
              title="Recent browser history"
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
                  maxHeight: 210,
                  overflowY: 'auto',
                  padding: 6,
                  zIndex: 40
                }}
              >
                {historyList.length === 0 ? (
                  <div style={{ padding: '10px 8px', fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)', textAlign: 'center' }}>
                    No pages visited in this session yet.
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '2px 6px 4px', fontSize: 11, fontWeight: 600, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      <span>Session History</span>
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
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            disabled={!activeTab.url || !/^https?:\/\//i.test(activeTab.url)}
            onClick={() => {
              if (activeTab.url && /^https?:\/\//i.test(activeTab.url)) {
                window.gravityAPI.openExternal(activeTab.url);
                onNotify?.('Opened page in external browser', 'info');
              }
            }}
            title="Open in default external browser"
          >
            <ExternalLink size={13} />
          </button>
        </div>

        {/* Bookmarks + Viewport Presets + Zoom + Console Counter */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            {allBookmarks.map((bm) => {
              const isCustom = onRemoveCustomBookmark && !DEFAULT_BOOKMARKS.some((d) => d.url === bm.url);
              return (
                <div
                  key={bm.url}
                  className="m3-chip"
                  style={{ height: 23, fontSize: 10.5, borderRadius: 9999, padding: isCustom ? '0 4px 0 8px' : '0 8px', gap: 4 }}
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
                    <Globe size={10} />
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
                      <X size={10} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
            <button
              className={`m3-icon-btn ${viewportPreset === 'desktop' ? 'active' : ''}`}
              style={{ width: 23, height: 23, color: viewportPreset === 'desktop' ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={() => setViewportPreset('desktop')}
              title="Desktop full width"
            >
              <Monitor size={12} />
            </button>
            <button
              className={`m3-icon-btn ${viewportPreset === 'tablet' ? 'active' : ''}`}
              style={{ width: 23, height: 23, color: viewportPreset === 'tablet' ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={() => setViewportPreset('tablet')}
              title="Tablet preview (768px)"
            >
              <Tablet size={12} />
            </button>
            <button
              className={`m3-icon-btn ${viewportPreset === 'mobile' ? 'active' : ''}`}
              style={{ width: 23, height: 23, color: viewportPreset === 'mobile' ? 'var(--md-sys-color-primary)' : undefined }}
              onClick={() => setViewportPreset('mobile')}
              title="Mobile preview (390px)"
            >
              <Smartphone size={12} />
            </button>
            <button className="m3-icon-btn" style={{ width: 22, height: 22 }} onClick={() => applyZoom(activeZoom - 0.1)} title="Zoom out">
              <ZoomOut size={11} />
            </button>
            <button
              data-testid="browser-zoom-reset"
              className="m3-chip"
              style={{ height: 20, fontSize: 10.5, padding: '0 6px', border: 'none', background: 'transparent' }}
              onClick={() => applyZoom(1)}
              title="Reset zoom to 100%"
            >
              {Math.round(activeZoom * 100)}%
            </button>
            <button className="m3-icon-btn" style={{ width: 22, height: 22 }} onClick={() => applyZoom(activeZoom + 0.1)} title="Zoom in">
              <ZoomIn size={11} />
            </button>
            <button
              className="m3-icon-btn"
              style={{ width: 22, height: 22 }}
              onClick={() => {
                const wv = webviewRefs.current[activeTab.id];
                try {
                  if (wv?.isDevToolsOpened?.()) wv.closeDevTools?.();
                  else wv?.openDevTools?.();
                } catch (err: any) {
                  onNotify?.(err?.message || 'Could not toggle dev tools', 'info');
                }
              }}
              title="Toggle Page DevTools Inspector"
            >
              <TerminalIcon size={11} />
            </button>

            {activeErrors.length > 0 && (
              <button
                onClick={() => setShowConsoleDrawer((v) => !v)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  fontSize: 10.5,
                  fontWeight: 600,
                  padding: '2px 7px',
                  borderRadius: 9999,
                  border: 'none',
                  cursor: 'pointer',
                  background: 'var(--md-sys-color-error-container)',
                  color: 'var(--md-sys-color-on-error-container)'
                }}
                title="Click to inspect browser console errors"
              >
                <AlertCircle size={10} />
                {activeErrors.length} Err
              </button>
            )}
          </div>
        </div>

        {showConsoleDrawer && activeErrors.length > 0 && (
          <div
            className="m3-card"
            style={{
              padding: 8,
              background: 'var(--md-sys-color-surface)',
              maxHeight: 110,
              overflowY: 'auto',
              fontSize: 11,
              fontFamily: 'var(--md-font-mono)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <strong>Console Errors ({activeErrors.length})</strong>
              <button
                className="m3-btn m3-btn-text"
                style={{ height: 20, padding: '0 6px', fontSize: 10.5 }}
                onClick={() => setConsoleErrorsMap((prev) => ({ ...prev, [activeTab.id]: [] }))}
              >
                Clear
              </button>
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

        {/* AI Analyze + Inspect DOM + Playwright Agent Bar */}
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 29, fontSize: 11, padding: '0 9px' }}
            disabled={capturing}
            onClick={() => handleAnalyze(false)}
          >
            <Camera size={12} />
            {capturing ? 'Capturing...' : 'Analyze'}
          </button>
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 29, fontSize: 11, padding: '0 9px' }}
            disabled={capturing}
            onClick={() => handleAnalyze(true)}
            title="Inspect DOM buttons/inputs/broken images + screenshot & send to AI"
          >
            <SearchCheck size={12} />
            DOM QA
          </button>

          <input
            className="m3-input"
            style={{ height: 29, fontSize: 11.5, padding: '0 9px', flex: 1, minWidth: 120 }}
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
                ? 'Playwright MCP disabled — enable in Plugins...'
                : 'AI Browser Agent task (Playwright MCP)...'
            }
            title={
              playwrightConnected === false
                ? 'Playwright MCP is currently disabled. Enable it in Plugins before running browser agent tasks.'
                : 'Sends this URL & console errors to the AI Browser Agent in Chat'
            }
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 29, padding: '0 9px', fontSize: 11 }}
            disabled={!agentGoal.trim()}
            title="Runs task via Playwright MCP Browser Agent in Chat"
            onClick={() => {
              onRunBrowserAgent(agentGoal, activeTab.url, activeErrors);
              setAgentGoal('');
            }}
          >
            <Bot size={12} />
            Run
          </button>
        </div>

        {statusNote && (
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-primary)', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Sparkles size={12} />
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
