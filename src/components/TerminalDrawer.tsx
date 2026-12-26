import React, { useEffect, useRef, useState } from 'react';
import { Play, Send, Square, Terminal, Trash2, X } from 'lucide-react';

interface TerminalDrawerProps {
  open: boolean;
  projectDir: string;
  workspaces?: Array<{ id: string; name: string; path: string }>;
  onSelectWorkspace?: (path: string) => void;
  output: string;
  running: boolean;
  lastExit: { exitCode: number; durationMs: number } | null;
  onRunCommand: (cmd: string) => void;
  onKillCommand: () => void;
  onClearOutput: () => void;
  onSendOutputToChat: (text: string) => void;
  onClose: () => void;
}

const PRESETS = ['npm run verify', 'git status', 'git log -n 5 --oneline', 'npm test'];

export const TerminalDrawer: React.FC<TerminalDrawerProps> = ({
  open,
  projectDir,
  workspaces = [],
  onSelectWorkspace,
  output,
  running,
  lastExit,
  onRunCommand,
  onKillCommand,
  onClearOutput,
  onSendOutputToChat,
  onClose
}) => {
  const [cmdInput, setCmdInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [height, setHeight] = useState(220);
  const draggingRef = useRef(false);
  const preRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    if (preRef.current) {
      preRef.current.scrollTop = preRef.current.scrollHeight;
    }
  }, [output]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const next = Math.min(440, Math.max(150, window.innerHeight - e.clientY));
      setHeight(next);
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  if (!open) return null;

  const submitCommand = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    setHistory((prev) => [clean, ...prev.filter((x) => x !== clean).slice(0, 29)]);
    setHistIdx(-1);
    setCmdInput('');
    onRunCommand(clean);
  };

  return (
    <section
      className="ag-terminal-drawer"
      data-testid="terminal-drawer"
      style={{ height }}
    >
      {/* Top Drag Handle */}
      <div
        onMouseDown={() => {
          draggingRef.current = true;
        }}
        style={{
          height: 5,
          cursor: 'row-resize',
          background: 'transparent'
        }}
        title="Drag to resize terminal"
      />

      {/* Header */}
      <div
        style={{
          padding: '5px 12px',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Terminal size={14} color="var(--md-sys-color-primary)" />
          <strong style={{ fontSize: 12.5 }}>Integrated Terminal</strong>
          <span
            style={{
              fontSize: 11,
              color: 'var(--md-sys-color-on-surface-variant)',
              fontFamily: 'var(--md-font-mono)'
            }}
          >
            {workspaces.length > 1 && onSelectWorkspace ? (
              <select
                className="m3-input"
                style={{ height: 22, fontSize: 11, padding: '0 6px', borderRadius: 6 }}
                value={projectDir}
                onChange={(e) => onSelectWorkspace(e.target.value)}
                aria-label="Terminal workspace"
              >
                {workspaces.map((w) => (
                  <option key={w.id} value={w.path}>{w.name}</option>
                ))}
              </select>
            ) : (
              projectDir.split(/[\\/]/).pop()
            )}
          </span>
          {running && (
            <span className="pulse-dot" style={{ fontSize: 11, color: 'var(--md-sys-color-primary)', fontWeight: 600 }}>
              Running...
            </span>
          )}
          {!running && lastExit && (
            <span
              style={{
                fontSize: 10.5,
                padding: '1px 7px',
                borderRadius: 9999,
                fontWeight: 600,
                background:
                  lastExit.exitCode === 0
                    ? 'var(--md-sys-color-tertiary-container)'
                    : 'var(--md-sys-color-error-container)',
                color:
                  lastExit.exitCode === 0
                    ? 'var(--md-sys-color-on-tertiary-container)'
                    : 'var(--md-sys-color-on-error-container)'
              }}
            >
              Exit {lastExit.exitCode} · {(lastExit.durationMs / 1000).toFixed(1)}s
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          {PRESETS.map((preset) => (
            <button
              key={preset}
              className="m3-chip"
              style={{ height: 24, fontSize: 11, padding: '0 8px', borderRadius: 9999 }}
              disabled={running}
              onClick={() => submitCommand(preset)}
            >
              {preset}
            </button>
          ))}
          {output.trim() && (
            <button
              className="m3-btn m3-btn-tonal"
              style={{ height: 24, padding: '0 9px', fontSize: 11 }}
              onClick={() => onSendOutputToChat(output.slice(-3500))}
              title="Paste recent terminal output into chat"
            >
              <Send size={11} /> Send to AI
            </button>
          )}
          <button className="m3-icon-btn" style={{ width: 24, height: 24 }} onClick={onClearOutput} title="Clear terminal">
            <Trash2 size={12} />
          </button>
          <button className="m3-icon-btn" style={{ width: 24, height: 24 }} onClick={onClose} title="Hide terminal (Ctrl+`)">
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Streaming Output */}
      <pre
        ref={preRef}
        style={{
          flex: 1,
          margin: 0,
          padding: '8px 14px',
          overflowY: 'auto',
          fontFamily: 'var(--md-font-mono)',
          fontSize: 11.5,
          lineHeight: 1.48,
          background: 'var(--md-sys-color-surface)',
          color: 'var(--md-sys-color-on-surface)',
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word'
        }}
      >
        {output || 'Type any PowerShell/cmd command below or click a quick preset above...'}
      </pre>

      {/* Command Prompt Input */}
      <div
        style={{
          padding: '6px 12px',
          borderTop: '1px solid var(--md-sys-color-outline-variant)',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          background: 'var(--md-sys-color-surface-container-lowest)'
        }}
      >
        <span style={{ fontFamily: 'var(--md-font-mono)', fontSize: 12, color: 'var(--md-sys-color-primary)', fontWeight: 700 }}>
          &gt;
        </span>
        <input
          className="m3-input"
          style={{
            height: 28,
            border: 'none',
            boxShadow: 'none',
            padding: '2px 6px',
            fontFamily: 'var(--md-font-mono)',
            fontSize: 12
          }}
          placeholder="Run command (e.g. npm run verify, git status, node -v)..."
          value={cmdInput}
          onChange={(e) => setCmdInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              submitCommand(cmdInput);
            } else if (e.key === 'ArrowUp' && history.length > 0) {
              e.preventDefault();
              const next = Math.min(history.length - 1, histIdx + 1);
              setHistIdx(next);
              setCmdInput(history[next] || '');
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              const next = histIdx - 1;
              if (next < 0) {
                setHistIdx(-1);
                setCmdInput('');
              } else {
                setHistIdx(next);
                setCmdInput(history[next] || '');
              }
            }
          }}
        />
        {running ? (
          <button
            className="m3-btn"
            style={{
              height: 28,
              padding: '0 10px',
              fontSize: 11.5,
              background: 'var(--md-sys-color-error)',
              color: 'var(--md-sys-color-on-error)'
            }}
            onClick={onKillCommand}
          >
            <Square size={11} /> Stop
          </button>
        ) : (
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 28, padding: '0 10px', fontSize: 11.5 }}
            disabled={!cmdInput.trim()}
            onClick={() => submitCommand(cmdInput)}
          >
            <Play size={11} /> Run
          </button>
        )}
      </div>
    </section>
  );
};
