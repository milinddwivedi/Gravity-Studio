import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FileCode2, Folder, RefreshCw, Save } from 'lucide-react';
import type { FileNode } from '../types';

interface FilesPanelProps {
  projectPath: string;
  sessionID: string | null;
}

export const FilesPanel: React.FC<FilesPanelProps> = ({ projectPath, sessionID }) => {
  const [subTab, setSubTab] = useState<'tree' | 'diffs'>('tree');
  const [tree, setTree] = useState<FileNode[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<any[]>([]);

  const loadFiles = async () => {
    if (!projectPath) return;
    try {
      const nodes = await window.gravityAPI.listFiles(projectPath);
      setTree(nodes);
    } catch {}
  };

  const loadDiffs = async () => {
    if (!sessionID) {
      setDiffs([]);
      return;
    }
    try {
      const list = await window.gravityAPI.getDiffs(sessionID);
      setDiffs(Array.isArray(list) ? list : []);
    } catch {
      setDiffs([]);
    }
  };

  useEffect(() => {
    loadFiles();
    setSelectedPath(null);
    setFileContent('');
  }, [projectPath]);

  useEffect(() => {
    if (subTab === 'diffs') loadDiffs();
  }, [subTab, sessionID]);

  const openFile = async (filePath: string) => {
    setSaveMsg(null);
    try {
      const content = await window.gravityAPI.readFile(filePath);
      setSelectedPath(filePath);
      setFileContent(content);
      setDirty(false);
    } catch (err: any) {
      setSelectedPath(filePath);
      setFileContent(`Cannot preview this file: ${err?.message || 'Binary or too large'}`);
      setDirty(false);
    }
  };

  const handleSave = async () => {
    if (!selectedPath) return;
    await window.gravityAPI.writeFile({ filePath: selectedPath, content: fileContent });
    setDirty(false);
    setSaveMsg('Saved!');
    setTimeout(() => setSaveMsg(null), 2000);
  };

  const renderNodes = (nodes: FileNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.isDirectory) {
        const isOpen = Boolean(expanded[node.path]);
        return (
          <div key={node.path}>
            <button
              onClick={async () => {
                const nextOpen = !isOpen;
                setExpanded((prev) => ({ ...prev, [node.path]: nextOpen }));
                if (nextOpen && !node.children) {
                  node.children = await window.gravityAPI.listFiles(node.path);
                  setTree((t) => [...t]);
                }
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: `5px 8px 5px ${8 + depth * 12}px`,
                border: 'none',
                background: 'transparent',
                color: 'var(--md-sys-color-on-surface)',
                cursor: 'pointer',
                fontSize: 12.5,
                textAlign: 'left',
                borderRadius: 8
              }}
            >
              {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Folder size={14} color="var(--md-sys-color-primary)" />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {node.name}
              </span>
            </button>
            {isOpen && node.children && renderNodes(node.children, depth + 1)}
          </div>
        );
      }

      const isSel = selectedPath === node.path;
      return (
        <button
          key={node.path}
          onClick={() => openFile(node.path)}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: `5px 8px 5px ${22 + depth * 12}px`,
            border: 'none',
            background: isSel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
            color: 'var(--md-sys-color-on-surface)',
            cursor: 'pointer',
            fontSize: 12.5,
            textAlign: 'left',
            borderRadius: 8
          }}
        >
          <FileCode2 size={13} style={{ opacity: 0.75, flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {node.name}
          </span>
        </button>
      );
    });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 12, gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`m3-chip ${subTab === 'tree' ? 'active' : ''}`}
            onClick={() => setSubTab('tree')}
          >
            Project Files
          </button>
          <button
            className={`m3-chip ${subTab === 'diffs' ? 'active' : ''}`}
            onClick={() => setSubTab('diffs')}
          >
            AI Changes ({diffs.length})
          </button>
        </div>
        <button
          className="m3-icon-btn"
          style={{ width: 30, height: 30 }}
          onClick={subTab === 'tree' ? loadFiles : loadDiffs}
          title="Refresh"
        >
          <RefreshCw size={14} />
        </button>
      </div>

      {subTab === 'tree' ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
          <div
            className="m3-card"
            style={{ flex: selectedPath ? '0 0 185px' : 1, overflowY: 'auto', padding: 6 }}
          >
            {renderNodes(tree)}
          </div>

          {selectedPath && (
            <div className="m3-card" style={{ flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '6px 10px',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  background: 'var(--md-sys-color-surface-container)'
                }}
              >
                <span
                  style={{
                    fontSize: 11.5,
                    fontFamily: 'var(--md-font-mono)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {selectedPath.split(/[\\/]/).pop()}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {saveMsg && <span style={{ fontSize: 11, color: 'var(--md-sys-color-tertiary)' }}>{saveMsg}</span>}
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                    disabled={!dirty}
                    onClick={handleSave}
                  >
                    <Save size={12} /> Save
                  </button>
                </div>
              </div>
              <textarea
                value={fileContent}
                onChange={(e) => {
                  setFileContent(e.target.value);
                  setDirty(true);
                }}
                style={{
                  flex: 1,
                  width: '100%',
                  border: 'none',
                  padding: 10,
                  resize: 'none',
                  outline: 'none',
                  fontFamily: 'var(--md-font-mono)',
                  fontSize: 12,
                  lineHeight: 1.5,
                  background: 'var(--md-sys-color-surface-container-lowest)',
                  color: 'var(--md-sys-color-on-surface)'
                }}
              />
            </div>
          )}
        </div>
      ) : (
        <div className="m3-card" style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
          {diffs.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', textAlign: 'center', marginTop: 24 }}>
              No file edits recorded in this chat yet.
            </div>
          ) : (
            diffs.map((d, idx) => (
              <div
                key={idx}
                style={{
                  padding: '8px 10px',
                  borderBottom: '1px solid var(--md-sys-color-outline-variant)',
                  fontSize: 12
                }}
              >
                <div style={{ fontWeight: 600, fontFamily: 'var(--md-font-mono)' }}>
                  {d.file || d.path || `Change ${idx + 1}`}
                </div>
                {typeof d.additions === 'number' && (
                  <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                    +{d.additions} / -{d.deletions || 0} lines
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
