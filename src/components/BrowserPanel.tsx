import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bot,
  Camera,
  CopyPlus,
  Globe,
  Loader2,
  Plus,
  RotateCw,
  ShieldAlert,
  Sparkles,
  X
} from 'lucide-react';
import type { BrowserCapture, BrowserTab, ProjectBrowserState } from '../types';

interface BrowserPanelProps {
  browserState: ProjectBrowserState;
  onUpdateBrowserState: (next: ProjectBrowserState) => void;
  onAnalyzeCapture: (capture: BrowserCapture) => void;
  onRunBrowserAgent: (goal: string, currentUrl: string, consoleErrors: string[]) => void;
}

const BOOKMARKS = [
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
  onRunBrowserAgent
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
    setUrlInput(activeTab.url || '');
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

  const duplicateTab = () => {
    addTab(activeTab.url || 'https://example.com');
  };

  // Keyboard shortcuts when Browser Panel is mounted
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
    });
    el.addEventListener('did-navigate', (e: any) => {
      if (e.url) {
        if (/^file:/i.test(e.url)) {
          setSecurityWarning('Blocked file:// navigation inside browser.');
          Promise.resolve(el.loadURL('https://example.com')).catch(() => {});
          return;
        }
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

  const navigateTo = (target: string) => {
    setSecurityWarning(null);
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

  const handleAnalyze = async () => {
    const wv = webviewRefs.current[activeTab.id];
    if (!wv || typeof wv.getWebContentsId !== 'function') {
      setStatusNote('Open a web page first, then click Analyze.');
      return;
    }
    setCapturing(true);
    setStatusNote(null);
    try {
      const wcId = wv.getWebContentsId();
      const capture = await window.gravityAPI.captureWebview(wcId);
      const tabErrs = consoleErrorsMap[activeTab.id] || [];
      onAnalyzeCapture({ ...capture, consoleErrors: tabErrs });
      setStatusNote('Active tab screenshot, text & console errors added to Chat!');
    } catch (err: any) {
      setStatusNote(`Could not capture page: ${err?.message || 'Try reloading'}`);
    } finally {
      setCapturing(false);
    }
  };

  const activeErrors = consoleErrorsMap[activeTab.id] || [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Multi-Tab Strip */}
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
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(tab.id);
                }
              }}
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
                  maxWidth: 120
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

      {/* Navigation & Agent Controls */}
      <div
        style={{
          padding: '8px 10px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          flexDirection: 'column',
          gap: 7
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => webviewRefs.current[activeTab.id]?.goBack?.()}
            title="Back"
          >
            <ArrowLeft size={14} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => webviewRefs.current[activeTab.id]?.goForward?.()}
            title="Forward"
          >
            <ArrowRight size={14} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => webviewRefs.current[activeTab.id]?.reload?.()}
            title="Reload"
          >
            <RotateCw size={14} />
          </button>

          <input
            ref={urlInputRef}
            data-testid="browser-url-input"
            className="m3-input"
            style={{ height: 30, borderRadius: 9999, fontSize: 12, padding: '0 12px' }}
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
            style={{ height: 30, padding: '0 10px', fontSize: 12 }}
            onClick={() => navigateTo(urlInput)}
          >
            Go
          </button>
        </div>

        {/* Bookmarks + Console Error Counter */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            {BOOKMARKS.map((bm) => (
              <button
                key={bm.url}
                className="m3-chip"
                style={{ height: 24, fontSize: 11, borderRadius: 9999, padding: '0 8px' }}
                onClick={() => navigateTo(bm.url)}
              >
                <Globe size={10} />
                {bm.label}
              </button>
            ))}
          </div>

          {activeErrors.length > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 9999,
                background: 'var(--md-sys-color-error-container)',
                color: 'var(--md-sys-color-on-error-container)'
              }}
              title={activeErrors.join('\n')}
            >
              <AlertCircle size={11} />
              {activeErrors.length} Console Err
            </span>
          )}
        </div>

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

        {/* AI Analyze + Playwright Agent Bar */}
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 30, fontSize: 11.5, padding: '0 10px' }}
            disabled={capturing}
            onClick={handleAnalyze}
          >
            <Camera size={13} />
            {capturing ? 'Capturing...' : 'Analyze Page with AI'}
          </button>

          <input
            className="m3-input"
            style={{ height: 30, fontSize: 12, padding: '0 10px', flex: 1 }}
            value={agentGoal}
            onChange={(e) => setAgentGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && agentGoal.trim()) {
                onRunBrowserAgent(agentGoal, activeTab.url, activeErrors);
                setAgentGoal('');
              }
            }}
            placeholder="Playwright Browser Agent task..."
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 30, padding: '0 10px', fontSize: 11.5 }}
            disabled={!agentGoal.trim()}
            onClick={() => {
              onRunBrowserAgent(agentGoal, activeTab.url, activeErrors);
              setAgentGoal('');
            }}
          >
            <Bot size={13} />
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

      {/* Mounted Webview Stack (preserves tab state!) */}
      <div style={{ flex: 1, position: 'relative', background: '#ffffff' }}>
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
  );
};
