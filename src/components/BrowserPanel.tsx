import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  Camera,
  Globe,
  RotateCw,
  Sparkles
} from 'lucide-react';
import type { BrowserCapture } from '../types';

interface BrowserPanelProps {
  onAnalyzeCapture: (capture: BrowserCapture) => void;
  onRunBrowserAgent: (goal: string, currentUrl: string) => void;
}

const BOOKMARKS = [
  { label: 'Localhost 5173', url: 'http://localhost:5173' },
  { label: 'Localhost 3000', url: 'http://localhost:3000' },
  { label: 'Wikipedia', url: 'https://en.wikipedia.org' },
  { label: 'GitHub', url: 'https://github.com' }
];

export const BrowserPanel: React.FC<BrowserPanelProps> = ({
  onAnalyzeCapture,
  onRunBrowserAgent
}) => {
  const webviewRef = useRef<any>(null);
  const [urlInput, setUrlInput] = useState('https://example.com');
  const [activeUrl, setActiveUrl] = useState('https://example.com');
  const [agentGoal, setAgentGoal] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    const wv = webviewRef.current;
    if (!wv) return;
    const onNavigate = (e: any) => {
      if (e.url) setUrlInput(e.url);
    };
    wv.addEventListener('did-navigate', onNavigate);
    wv.addEventListener('did-navigate-in-page', onNavigate);
    return () => {
      wv.removeEventListener('did-navigate', onNavigate);
      wv.removeEventListener('did-navigate-in-page', onNavigate);
    };
  }, []);

  const navigateTo = (target: string) => {
    let clean = target.trim();
    if (!clean) return;
    if (!/^https?:\/\//i.test(clean)) {
      clean = clean.includes('localhost') || clean.startsWith('127.')
        ? `http://${clean}`
        : `https://${clean}`;
    }
    setUrlInput(clean);
    setActiveUrl(clean);
    if (webviewRef.current && typeof webviewRef.current.loadURL === 'function') {
      webviewRef.current.loadURL(clean);
    }
  };

  const handleAnalyze = async () => {
    const wv = webviewRef.current;
    if (!wv || typeof wv.getWebContentsId !== 'function') {
      setStatusNote('Open a web page first, then click Analyze.');
      return;
    }
    setCapturing(true);
    setStatusNote(null);
    try {
      const wcId = wv.getWebContentsId();
      const capture = await window.gravityAPI.captureWebview(wcId);
      onAnalyzeCapture(capture);
      setStatusNote('Page screenshot & text added to your Chat!');
    } catch (err: any) {
      setStatusNote(`Could not capture page: ${err?.message || 'Try reloading'}`);
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* M3 Browser Navigation Bar */}
      <div
        style={{
          padding: '10px 12px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 30, height: 30 }}
            onClick={() => webviewRef.current?.goBack?.()}
            title="Back"
          >
            <ArrowLeft size={15} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 30, height: 30 }}
            onClick={() => webviewRef.current?.goForward?.()}
            title="Forward"
          >
            <ArrowRight size={15} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 30, height: 30 }}
            onClick={() => webviewRef.current?.reload?.()}
            title="Reload"
          >
            <RotateCw size={15} />
          </button>

          <input
            className="m3-input"
            style={{ height: 32, borderRadius: 9999, fontSize: 12.5, padding: '0 12px' }}
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') navigateTo(urlInput);
            }}
            placeholder="Enter website or localhost URL..."
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 32, padding: '0 12px', fontSize: 12 }}
            onClick={() => navigateTo(urlInput)}
          >
            Go
          </button>
        </div>

        {/* Quick Bookmarks */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          {BOOKMARKS.map((bm) => (
            <button
              key={bm.url}
              className="m3-chip"
              style={{ height: 24, fontSize: 11, borderRadius: 9999 }}
              onClick={() => navigateTo(bm.url)}
            >
              <Globe size={11} />
              {bm.label}
            </button>
          ))}
        </div>

        {/* AI Screen Analysis & Playwright Browser Agent Bar */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 32, fontSize: 12, padding: '0 12px' }}
            disabled={capturing}
            onClick={handleAnalyze}
          >
            <Camera size={14} />
            {capturing ? 'Capturing...' : 'Analyze Page with AI'}
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="m3-input"
            style={{ height: 32, fontSize: 12, padding: '0 10px' }}
            value={agentGoal}
            onChange={(e) => setAgentGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && agentGoal.trim()) {
                onRunBrowserAgent(agentGoal, urlInput);
                setAgentGoal('');
              }
            }}
            placeholder="Ask Playwright Browser Agent to click/test something..."
          />
          <button
            className="m3-btn m3-btn-tonal"
            style={{ height: 32, padding: '0 12px', fontSize: 12 }}
            disabled={!agentGoal.trim()}
            onClick={() => {
              onRunBrowserAgent(agentGoal, urlInput);
              setAgentGoal('');
            }}
          >
            <Bot size={14} />
            Run
          </button>
        </div>

        {statusNote && (
          <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-primary)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <Sparkles size={12} />
            <span>{statusNote}</span>
          </div>
        )}
      </div>

      {/* Embedded Live Chromium Webview */}
      <div style={{ flex: 1, position: 'relative', background: '#ffffff' }}>
        <webview
          ref={webviewRef}
          src={activeUrl}
          style={{ width: '100%', height: '100%', display: 'inline-flex' }}
        />
      </div>
    </div>
  );
};
