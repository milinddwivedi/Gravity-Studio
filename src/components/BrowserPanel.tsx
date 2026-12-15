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
    clean =
      clean.includes('localhost') || clean.startsWith('127.')
        ? `http://${clean}`
        : `https://${clean}`;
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
  onRemoveCustomBookmark
}) => {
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
  const [viewportPreset, setViewportPreset] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [zoomFactor, setZoomFactor] = useState(1);
  const [showConsoleDrawer, setShowConsoleDrawer] = useState(false);
  const [historyList, setHistoryList] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dropTabId, setDropTabId] = useState<string | null>(null);
  const attachedListenersRef = useRef<Set<string>>(new Set());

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
    const curState = browserStateRef.current;
    const curTabs =
      curState.tabs.length > 0
        ? curState.tabs
        : [{ id: 'tab-1', title: 'New Tab', url: 'https://example.com' }];
    const id = `tab-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    initialUrlsRef.current[id] = initialUrl;
    const nextTab: BrowserTab = { id, title: 'New Tab', url: initialUrl };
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
      updateTabMeta(tabId, { title: 'New Tab', url: 'https://example.com' });
      return;
    }
    delete initialUrlsRef.current[tabId];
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
    const copy = [...tabs];
    const fromIdx = copy.findIndex((t) => t.id === fromId);
    const toIdx = copy.findIndex((t) => t.id === toId);
    if (fromIdx === -1 || toIdx === -1) return;
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onUpdateRef.current({ ...browserStateRef.current, tabs: copy });
  };

  const duplicateTab = () => {
    addTab(activeTab.url || 'https://example.com');
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        addTab();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        closeTab(activeTab.id);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        urlInputRef.current?.focus();
        urlInputRef.current?.select();
      } else if (e.ctrlKey && e.key === 'Tab') {
        e.preventDefault();
        const curIdx = tabs.findIndex((t) => t.id === activeTab.id);
        const delta = e.shiftKey ? -1 : 1;
        const nextIdx = (curIdx + delta + tabs.length) % tabs.length;
        onUpdateBrowserState({ ...browserState, activeTabId: tabs[nextIdx].id });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const attachWebviewRef = (tabId: string, el: any) => {
    if (!el) return;
    webviewRefs.current[tabId] = el;
    if (attachedListenersRef.current.has(tabId)) return;
    attachedListenersRef.current.add(tabId);

    el.addEventListener('did-start-loading', () => {
      setLoadingMap((prev) => ({ ...prev, [tabId]: true }));
    });
    el.addEventListener('did-stop-loading', () => {
      setLoadingMap((prev) => ({ ...prev, [tabId]: false }));
      try {
        el.setZoomFactor?.(zoomFactor);
      } catch {}
    });
    el.addEventListener('did-navigate', (e: any) => {
      if (e.url) {
        if (/^file:/i.test(e.url)) {
          setSecurityWarning('Blocked file:// navigation inside browser.');
          Promise.resolve(el.loadURL('https://example.com')).catch(() => {});
          return;
        }
        setHistoryList((prev) => [e.url, ...prev.filter((u) => u !== e.url).slice(0, 14)]);
        updateTabMeta(tabId, { url: e.url });
      }
    });
    el.addEventListener('did-navigate-in-page', (e: any) => {
      if (e.url) updateTabMeta(tabId, { url: e.url });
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
    setZoomFactor(clamped);
    try {
      webviewRefs.current[activeTab.id]?.setZoomFactor?.(clamped);
    } catch {}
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
    updateTabMeta(activeTab.id, { url: check.url });
    const wv = webviewRefs.current[activeTab.id];
    if (wv && typeof wv.loadURL === 'function') {
      Promise.resolve(wv.loadURL(check.url)).catch(() => {});
    }
  };

  const handleAnalyze = async (inspectDom = false) => {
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
  const allBookmarks = [...DEFAULT_BOOKMARKS, ...customBookmarks];

  const viewportWidthStyle =
    viewportPreset === 'mobile' ? 390 : viewportPreset === 'tablet' ? 768 : '100%';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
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
                  onUpdateBrowserState({ ...browserState, activeTabId: tab.id })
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
            onClick={() => webviewRefs.current[activeTab.id]?.goBack?.()}
            title="Back"
          >
            <ArrowLeft size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            onClick={() => webviewRefs.current[activeTab.id]?.goForward?.()}
            title="Forward"
          >
            <ArrowRight size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            onClick={() => webviewRefs.current[activeTab.id]?.reload?.()}
            title="Reload"
          >
            <RotateCw size={13} />
          </button>

          <input
            ref={urlInputRef}
            data-testid="browser-url-input"
            className="m3-input"
            style={{ height: 30, borderRadius: 9999, fontSize: 12, padding: '0 11px', flex: 1 }}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') navigateTo(urlInput);
            }}
            placeholder="Enter website or localhost URL (Ctrl+L)..."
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
                const label = (activeTab.title || activeTab.url || 'Bookmark').slice(0, 18);
                if (activeTab.url && /^https?:\/\//i.test(activeTab.url)) {
                  onAddCustomBookmark({ label, url: activeTab.url });
                  setStatusNote(`Saved bookmark "${label}"`);
                }
              }}
              title="Bookmark this URL"
            >
              <BookmarkPlus size={13} />
            </button>
          )}
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            onClick={() => setHistoryOpen((v) => !v)}
            title="Recent browser history"
          >
            <History size={13} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 26, height: 26 }}
            onClick={() => window.gravityAPI.openExternal(activeTab.url)}
            title="Open in default external browser"
          >
            <ExternalLink size={13} />
          </button>
        </div>

        {historyOpen && historyList.length > 0 && (
          <div
            className="ag-popover"
            style={{
              position: 'absolute',
              top: 42,
              right: 10,
              width: 280,
              maxHeight: 190,
              overflowY: 'auto',
              padding: 6,
              zIndex: 40
            }}
          >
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
          </div>
        )}

        {/* Bookmarks + Viewport Presets + Zoom + Console Counter */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            {allBookmarks.map((bm) => (
              <div key={bm.url} style={{ display: 'inline-flex', alignItems: 'center' }}>
                <button
                  className="m3-chip"
                  style={{ height: 23, fontSize: 10.5, borderRadius: 9999, padding: '0 8px' }}
                  onClick={() => navigateTo(bm.url)}
                >
                  <Globe size={10} />
                  {bm.label}
                  {onRemoveCustomBookmark &&
                    !DEFAULT_BOOKMARKS.some((d) => d.url === bm.url) && (
                      <X
                        size={10}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveCustomBookmark(bm.url);
                        }}
                      />
                    )}
                </button>
              </div>
            ))}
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
            <button className="m3-icon-btn" style={{ width: 22, height: 22 }} onClick={() => applyZoom(zoomFactor - 0.1)} title="Zoom out">
              <ZoomOut size={11} />
            </button>
            <span style={{ fontSize: 10.5, minWidth: 32, textAlign: 'center' }}>{Math.round(zoomFactor * 100)}%</span>
            <button className="m3-icon-btn" style={{ width: 22, height: 22 }} onClick={() => applyZoom(zoomFactor + 0.1)} title="Zoom in">
              <ZoomIn size={11} />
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
              if (e.key === 'Enter' && agentGoal.trim()) {
                onRunBrowserAgent(agentGoal, activeTab.url, activeErrors);
                setAgentGoal('');
              }
            }}
            placeholder="Playwright Agent task..."
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 29, padding: '0 9px', fontSize: 11 }}
            disabled={!agentGoal.trim()}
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
        </div>
      </div>
    </div>
  );
};
