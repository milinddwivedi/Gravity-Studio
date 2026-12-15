import React, { useEffect, useState } from 'react';
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  GitBranch,
  RefreshCw,
  Save,
  Search,
  Send
} from 'lucide-react';
import type { FileNode } from '../types';

interface FilesPanelProps {
  projectPath: string;
  sessionID: string | null;
  targetFileToOpen?: { path: string; nonce: number } | null;
  onInsertMention?: (relPath: string) => void;
  onNotify?: (msg: string) => void;
}

function getFileTint(filename: string): string {
  if (/\.(ts|tsx)$/i.test(filename)) return '#1a73e8';
  if (/\.(js|jsx|cjs|mjs)$/i.test(filename)) return '#d97706';
  if (/\.(css|scss)$/i.test(filename)) return '#7c3aed';
  if (/\.json$/i.test(filename)) return '#16a34a';
  if (/\.md$/i.test(filename)) return '#0891b2';
  return 'var(--md-sys-color-on-surface-variant)';
}

export const FilesPanel: React.FC<FilesPanelProps> = ({
  projectPath,
  sessionID,
  targetFileToOpen,
  onInsertMention,
  onNotify
}) => {
  const [subTab, setSubTab] = useState<'tree' | 'diffs'>('tree');
  const [tree, setTree] = useState<FileNode[]>([]);
  const [filterText, setFilterText] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<any[]>([]);
  const [gitDiff, setGitDiff] = useState<{ isGit: boolean; changedFiles: string[]; fullDiff: string } | null>(null);
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');

  const loadFiles = async () => {
    if (!projectPath) return;
    try {
      const nodes = await window.gravityAPI.listFiles(projectPath);
      setTree(nodes);
    } catch {}
  };

  const loadDiffs = async () => {
    try {
      const [sessList, repoDiff] = await Promise.all([
        sessionID ? window.gravityAPI.getDiffs(sessionID).catch(() => []) : Promise.resolve([]),
        projectPath ? window.gravityAPI.getFullGitDiff(projectPath).catch(() => null) : Promise.resolve(null)
      ]);
      setDiffs(Array.isArray(sessList) ? sessList : []);
      setGitDiff(repoDiff);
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
  }, [subTab, sessionID, projectPath]);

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

  // Open file clicked from Markdown chat link
  useEffect(() => {
    if (!targetFileToOpen?.path || !projectPath) return;
    const raw = targetFileToOpen.path.trim().replace(/^@/, '');
    const sep = projectPath.includes('\\') ? '\\' : '/';
    const normalized = raw.replace(/[\\/]+/g, sep);
    const full =
      /^[A-Za-z]:[\\/]/.test(normalized) || normalized.startsWith('/')
        ? normalized
        : `${projectPath}${projectPath.endsWith(sep) ? '' : sep}${normalized}`;
    setSubTab('tree');
    openFile(full);
  }, [targetFileToOpen?.nonce, projectPath]);

  const handleSave = async () => {
    if (!selectedPath) return;
    await window.gravityAPI.writeFile({ filePath: selectedPath, content: fileContent });
    setDirty(false);
    setSaveMsg('Saved!');
    onNotify?.(`Saved ${selectedPath.split(/[\\/]/).pop()}`);
    setTimeout(() => setSaveMsg(null), 2000);
  };

  const handleCreateFile = async () => {
    if (!newFileName.trim() || !projectPath) return;
    try {
      const createdPath = await window.gravityAPI.createFile({
        dirPath: projectPath,
        relativePath: newFileName.trim(),
        initialContent: ''
      });
      setCreatingFile(false);
      setNewFileName('');
      await loadFiles();
      await openFile(createdPath);
      onNotify?.(`Created ${newFileName.trim()}`);
    } catch (err: any) {
      setSaveMsg(err?.message || 'Could not create file');
    }
  };

  const handleCheckpoint = async () => {
    if (!projectPath) return;
    const res = await window.gravityAPI.createGitCheckpoint({
      projectDir: projectPath,
      label: 'manual'
    });
    onNotify?.(res?.message || 'Git checkpoint checked.');
  };

  const relPathOf = (fullPath: string) =>
    projectPath && fullPath.startsWith(projectPath)
      ? fullPath.slice(projectPath.length).replace(/^[\\/]+/, '')
      : fullPath;

  const q = filterText.trim().toLowerCase();

  const renderNodes = (nodes: FileNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.isDirectory) {
        const isOpen = Boolean(expanded[node.path] || q);
        return (
          <div key={node.path}>
            <button
              className="ag-row-hover"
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

      if (q && !node.name.toLowerCase().includes(q)) return null;
      const isSel = selectedPath === node.path;
      return (
        <button
          key={node.path}
          className="ag-row-hover"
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
          <FileCode2 size={13} style={{ color: getFileTint(node.name), flexShrink: 0 }} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {node.name}
          </span>
        </button>
      );
    });

  const lineCount = fileContent ? fileContent.split(/\r?\n/).length : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 12, gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`m3-chip ${subTab === 'tree' ? 'active' : ''}`}
            style={{ borderRadius: 9999 }}
            onClick={() => setSubTab('tree')}
          >
            Project Files
          </button>
          <button
            className={`m3-chip ${subTab === 'diffs' ? 'active' : ''}`}
            style={{ borderRadius: 9999 }}
            onClick={() => setSubTab('diffs')}
          >
            Git Diff ({gitDiff?.changedFiles?.length ?? diffs.length})
          </button>
        </div>
        <div style={{ display: 'flex', gap: 3 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={() => setCreatingFile((v) => !v)}
            title="New File in Project"
          >
            <FilePlus2 size={14} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            onClick={subTab === 'tree' ? loadFiles : loadDiffs}
            title="Refresh"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {creatingFile && (
        <div style={{ display: 'flex', gap: 5 }}>
          <input
            className="m3-input"
            style={{ height: 30, fontSize: 12 }}
            placeholder="e.g. src/utils/helper.ts"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateFile();
              else if (e.key === 'Escape') setCreatingFile(false);
            }}
          />
          <button className="m3-btn m3-btn-filled" style={{ height: 30, fontSize: 12, padding: '0 10px' }} onClick={handleCreateFile}>
            Create
          </button>
        </div>
      )}

      {subTab === 'tree' ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0 }}>
          <div style={{ position: 'relative' }}>
            <Search
              size={13}
              style={{
                position: 'absolute',
                left: 10,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            />
            <input
              className="m3-input"
              style={{ height: 30, paddingLeft: 28, fontSize: 12, borderRadius: 9999 }}
              placeholder="Filter files by name..."
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
            />
          </div>

          <div
            className="m3-card"
            style={{ flex: selectedPath ? '0 0 175px' : 1, overflowY: 'auto', padding: 6 }}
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
                  gap: 6,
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
                  title={selectedPath}
                >
                  {selectedPath.split(/[\\/]/).pop()} · {lineCount} lines
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  {saveMsg && <span style={{ fontSize: 11, color: 'var(--md-sys-color-tertiary)' }}>{saveMsg}</span>}
                  {onInsertMention && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 25, height: 25 }}
                      onClick={() => onInsertMention(relPathOf(selectedPath))}
                      title="Send @file reference to chat"
                    >
                      <Send size={12} />
                    </button>
                  )}
                  <button
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    onClick={() => {
                      navigator.clipboard.writeText(`@${relPathOf(selectedPath)}`).catch(() => {});
                      onNotify?.(`Copied @${relPathOf(selectedPath)}`);
                    }}
                    title="Copy @path"
                  >
                    <AtSign size={12} />
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    onClick={() => window.gravityAPI.revealFile(selectedPath)}
                    title="Reveal in Windows Explorer"
                  >
                    <FolderOpen size={12} />
                  </button>
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                    disabled={!dirty}
                    onClick={handleSave}
                    title="Save changes (Ctrl+S)"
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
                onKeyDown={(e) => {
                  if (e.ctrlKey && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    if (dirty) handleSave();
                  }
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
        <div className="m3-card" style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {gitDiff?.isGit && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <span style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
                <GitBranch size={13} color="var(--md-sys-color-primary)" />
                {gitDiff.changedFiles.length} uncommitted change(s)
              </span>
              <button className="m3-btn m3-btn-tonal" style={{ height: 26, fontSize: 11.5, padding: '0 10px' }} onClick={handleCheckpoint}>
                Save Git Checkpoint
              </button>
            </div>
          )}

          {gitDiff?.fullDiff ? (
            <pre
              style={{
                margin: 0,
                fontFamily: 'var(--md-font-mono)',
                fontSize: 11,
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word'
              }}
            >
              {gitDiff.fullDiff.split(/\r?\n/).map((line, i) => {
                const cls = line.startsWith('+') && !line.startsWith('+++')
                  ? 'ag-diff-add'
                  : line.startsWith('-') && !line.startsWith('---')
                    ? 'ag-diff-del'
                    : line.startsWith('@@')
                      ? 'ag-diff-hunk'
                      : '';
                return (
                  <div key={i} className={cls}>
                    {line || ' '}
                  </div>
                );
              })}
            </pre>
          ) : diffs.length === 0 ? (
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)', textAlign: 'center', marginTop: 24 }}>
              Working tree is clean — no uncommitted edits yet.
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
