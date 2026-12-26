import React, { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  FileCode2,
  FilePlus2,
  Folder,
  FolderOpen,
  GitBranch,
  RefreshCw,
  Save,
  Search,
  Send,
  Trash2
} from 'lucide-react';
import type { FileNode } from '../types';
import { OcrToolsBar } from './OcrToolsBar';

interface FilesPanelProps {
  projectPath: string;
  sessionID: string | null;
  targetFileToOpen?: { path: string; nonce: number } | null;
  onInsertMention?: (relPath: string) => void;
  onOpenInTab?: (relPath: string, workspaceRoot?: string) => void;
  onOpenReview?: () => void;
  attachedWorkspaces?: Array<{ id: string; name: string; path: string; access: 'read-write' | 'read-only'; isPrimary?: boolean }>;
  onWorkspaceFilesChanged?: () => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

function attachChildren(nodes: FileNode[], targetPath: string, children: FileNode[]): FileNode[] {
  return nodes.map((n) => {
    if (n.path === targetPath) return { ...n, children };
    if (n.children) return { ...n, children: attachChildren(n.children, targetPath, children) };
    return n;
  });
}

function filterTreeNodes(nodes: FileNode[], q: string): FileNode[] {
  if (!q) return nodes;
  const out: FileNode[] = [];
  for (const node of nodes) {
    if (node.isDirectory) {
      const nameMatches = node.name.toLowerCase().includes(q);
      const childMatches = node.children ? filterTreeNodes(node.children, nameMatches ? '' : q) : [];
      if (nameMatches || childMatches.length > 0) {
        out.push({ ...node, children: childMatches });
      }
    } else if (node.name.toLowerCase().includes(q)) {
      out.push(node);
    }
  }
  return out;
}

function getFileTint(filename: string): string {
  if (/\.(ts|tsx)$/i.test(filename)) return '#1a73e8';
  if (/\.(js|jsx|cjs|mjs)$/i.test(filename)) return '#d97706';
  if (/\.(css|scss)$/i.test(filename)) return '#7c3aed';
  if (/\.json$/i.test(filename)) return '#16a34a';
  if (/\.md$/i.test(filename)) return '#0891b2';
  return 'var(--md-sys-color-on-surface-variant)';
}

const IMAGE_EXT_RX = /\.(?:png|jpe?g|webp|gif|svg)$/i;
const BINARY_EXT_RX = /\.(?:pdf|docx?|xlsx?|pptx?|zip|tar|gz|7z|rar|exe|dll|pyd|so|dylib|whl|mp3|wav|ogg|mp4|mov|avi|ttf|otf|woff2?|sqlite|db|ico|bmp)$/i;

export const FilesPanel: React.FC<FilesPanelProps> = ({
  projectPath,
  sessionID,
  targetFileToOpen,
  onInsertMention,
  onOpenInTab,
  onOpenReview,
  attachedWorkspaces = [],
  onWorkspaceFilesChanged,
  onNotify
}) => {
  const [activeBrowseRoot, setActiveBrowseRoot] = useState(projectPath);
  const browseRoot = activeBrowseRoot || projectPath;
  const [subTab, setSubTab] = useState<'tree' | 'diffs'>('tree');
  const [tree, setTree] = useState<FileNode[]>([]);
  const [filterText, setFilterText] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const [binaryNotice, setBinaryNotice] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pendingSwitchPath, setPendingSwitchPath] = useState<string | null>(null);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<any[]>([]);
  const [gitDiff, setGitDiff] = useState<{ isGit: boolean; changedFiles: string[]; fullDiff: string } | null>(null);
  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [checkpointBusy, setCheckpointBusy] = useState(false);
  const openSeqRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setActiveBrowseRoot(projectPath);
  }, [projectPath]);

  const loadFiles = async () => {
    if (!browseRoot) {
      setTree([]);
      return;
    }
    try {
      const nodes = await window.gravityAPI.listFiles(browseRoot);
      setTree(Array.isArray(nodes) ? nodes : []);
    } catch (err: any) {
      onNotify?.(err?.message || 'Failed to load files', 'info');
    }
  };

  const loadDiffs = async () => {
    try {
      const [sessList, repoDiff] = await Promise.all([
        sessionID ? window.gravityAPI.getDiffs(sessionID).catch(() => []) : Promise.resolve([]),
        browseRoot ? window.gravityAPI.getFullGitDiff(browseRoot).catch(() => null) : Promise.resolve(null)
      ]);
      setDiffs(Array.isArray(sessList) ? sessList : []);
      setGitDiff(repoDiff);
    } catch {
      setDiffs([]);
    }
  };

  useEffect(() => {
    loadFiles();
    loadDiffs();
    setSelectedPath(null);
    setFileContent('');
    setPreviewImageUrl(null);
    setBinaryNotice(null);
    setDirty(false);
    setPendingSwitchPath(null);
  }, [browseRoot]);

  useEffect(() => {
    if (subTab === 'diffs') loadDiffs();
  }, [subTab, sessionID, browseRoot]);

  const performOpenFile = async (filePath: string) => {
    const seq = ++openSeqRef.current;
    setSaveMsg(null);
    setPendingSwitchPath(null);
    setConfirmDeleteSelected(false);
    setPreviewImageUrl(null);
    setBinaryNotice(null);
    if (IMAGE_EXT_RX.test(filePath)) {
      try {
        const res = await window.gravityAPI.readImageDataUrl(filePath);
        if (seq !== openSeqRef.current) return;
        setSelectedPath(filePath);
        setFileContent('');
        setPreviewImageUrl(res?.dataUrl || null);
        setDirty(false);
        return;
      } catch (err: any) {
        if (seq !== openSeqRef.current) return;
        setSelectedPath(filePath);
        setFileContent('');
        setBinaryNotice(err?.message || 'Could not preview image file.');
        setDirty(false);
        return;
      }
    }
    if (BINARY_EXT_RX.test(filePath)) {
      setSelectedPath(filePath);
      setFileContent('');
      setBinaryNotice('This file format opens in your default Windows app rather than the code editor.');
      setDirty(false);
      return;
    }
    try {
      const content = await window.gravityAPI.readFile(filePath);
      if (seq !== openSeqRef.current) return;
      setSelectedPath(filePath);
      setFileContent(content);
      setDirty(false);
    } catch (err: any) {
      if (seq !== openSeqRef.current) return;
      const msg = String(err?.message || 'Binary or too large');
      setSelectedPath(filePath);
      setFileContent('');
      setBinaryNotice(
        msg.includes('BINARY_FILE:')
          ? msg.replace(/^.*BINARY_FILE:\s*/i, '')
          : `Cannot preview this file: ${msg}`
      );
      setDirty(false);
    }
  };

  const openFile = async (filePath: string) => {
    if (dirty && selectedPath && selectedPath !== filePath) {
      setPendingSwitchPath(filePath);
      return;
    }
    await performOpenFile(filePath);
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
    try {
      await window.gravityAPI.writeFile({ filePath: selectedPath, content: fileContent });
      setDirty(false);
      setSaveMsg('Saved!');
      onNotify?.(`Saved ${selectedPath.split(/[\\/]/).pop()}`, 'success');
      onWorkspaceFilesChanged?.();
      loadDiffs();
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = setTimeout(() => setSaveMsg(null), 2000);
      return true;
    } catch (err: any) {
      setSaveMsg(err?.message || 'Save failed');
      onNotify?.(err?.message || 'Could not save file', 'error');
      return false;
    }
  };

  const handleDeleteSelectedFile = async () => {
    if (!selectedPath || !browseRoot) return;
    try {
      await window.gravityAPI.deleteFile({ projectDir: browseRoot, filePath: selectedPath });
      const deletedName = selectedPath.split(/[\\/]/).pop() || selectedPath;
      setSelectedPath(null);
      setFileContent('');
      setDirty(false);
      setConfirmDeleteSelected(false);
      await loadFiles();
      onWorkspaceFilesChanged?.();
      loadDiffs();
      onNotify?.(`Deleted ${deletedName}`, 'info');
    } catch (err: any) {
      setConfirmDeleteSelected(false);
      onNotify?.(err?.message || 'Could not delete file', 'error');
    }
  };

  const handleCreateFile = async () => {
    const clean = newFileName.trim();
    if (!clean || !browseRoot) return;
    if (/^[\\/]/.test(clean) || /[<>:"|?*\x00-\x1f]/.test(clean)) {
      onNotify?.('Invalid file name or path.', 'error');
      return;
    }
    try {
      const createdPath = await window.gravityAPI.createFile({
        dirPath: browseRoot,
        relativePath: clean,
        initialContent: ''
      });
      setCreatingFile(false);
      setNewFileName('');
      await loadFiles();
      onWorkspaceFilesChanged?.();
      if (onOpenInTab) {
        onOpenInTab(relPathOf(createdPath), browseRoot);
      } else {
        await performOpenFile(createdPath);
      }
      onNotify?.(`Created ${clean}`, 'success');
    } catch (err: any) {
      setSaveMsg(err?.message || 'Could not create file');
      onNotify?.(err?.message || 'Could not create file', 'error');
    }
  };

  const handleCheckpoint = async () => {
    if (!projectPath || checkpointBusy) return;
    setCheckpointBusy(true);
    try {
      const res = await window.gravityAPI.createGitCheckpoint({
        projectDir: projectPath,
        label: 'manual'
      });
      onNotify?.(res?.message || 'Git checkpoint checked.', res?.ok ? 'success' : 'error');
    } catch (err: any) {
      onNotify?.(err?.message || 'Could not save Git checkpoint', 'error');
    } finally {
      setCheckpointBusy(false);
    }
  };

  const relPathOf = (fullPath: string) =>
    browseRoot && fullPath.startsWith(browseRoot)
      ? fullPath.slice(browseRoot.length).replace(/^[\\/]+/, '')
      : fullPath;

  const q = filterText.trim().toLowerCase();
  const visibleTree = filterTreeNodes(tree, q);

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
                  try {
                    const kids = await window.gravityAPI.listFiles(node.path);
                    setTree((t) => attachChildren(t, node.path, Array.isArray(kids) ? kids : []));
                  } catch {}
                }
              }}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: `4px 8px 4px ${8 + depth * 12}px`,
                border: 'none',
                background: 'transparent',
                color: 'var(--md-sys-color-on-surface)',
                cursor: 'pointer',
                fontSize: 12,
                textAlign: 'left',
                borderRadius: 7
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
          onClick={() => {
            if (onOpenInTab) {
              onOpenInTab(relPathOf(node.path), browseRoot);
            } else {
              openFile(node.path);
            }
          }}
          style={{
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: `4px 8px 4px ${22 + depth * 12}px`,
            border: 'none',
            background: isSel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
            color: 'var(--md-sys-color-on-surface)',
            cursor: 'pointer',
            fontSize: 12,
            textAlign: 'left',
            borderRadius: 7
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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', padding: 10, gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ display: 'flex', gap: 4 }}>
          <button
            className={`m3-chip ${subTab === 'tree' ? 'active' : ''}`}
            style={{ height: 26, fontSize: 11.5, borderRadius: 9999, padding: '0 10px' }}
            onClick={() => setSubTab('tree')}
          >
            Files
          </button>
          <button
            className={`m3-chip ${!onOpenReview && subTab === 'diffs' ? 'active' : ''}`}
            style={{ height: 26, fontSize: 11.5, borderRadius: 9999, padding: '0 10px' }}
            onClick={() => {
              if (onOpenReview) onOpenReview();
              else setSubTab('diffs');
            }}
            title={onOpenReview ? 'Open Changes in Review tab' : 'View uncommitted changes'}
          >
            Changes ({gitDiff?.changedFiles?.length ?? diffs.length})
          </button>
        </div>
        <div style={{ display: 'flex', gap: 3 }}>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            disabled={!browseRoot}
            onClick={() => setCreatingFile((v) => !v)}
            title="New File in Project"
          >
            <FilePlus2 size={14} />
          </button>
          <button
            className="m3-icon-btn"
            style={{ width: 28, height: 28 }}
            disabled={!browseRoot}
            onClick={subTab === 'tree' ? loadFiles : loadDiffs}
            title="Refresh"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {attachedWorkspaces.length > 1 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {attachedWorkspaces.map((ws) => {
            const active = ws.path === browseRoot;
            return (
              <button
                key={ws.id}
                type="button"
                className={`m3-chip ${active ? 'active' : ''}`}
                style={{ height: 23, fontSize: 10.5, borderRadius: 9999, padding: '0 8px' }}
                onClick={() => setActiveBrowseRoot(ws.path)}
                title={`${ws.path} (${ws.access})`}
              >
                {ws.name}{ws.access === 'read-only' ? ' · RO' : ''}
              </button>
            );
          })}
        </div>
      )}

      {creatingFile && (
        <div style={{ display: 'flex', gap: 5 }}>
          <input
            className="m3-input"
            style={{ height: 30, fontSize: 12 }}
            placeholder="e.g. src/utils/helper.ts"
            value={newFileName}
            onChange={(e) => setNewFileName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) handleCreateFile();
              else if (e.key === 'Escape') setCreatingFile(false);
            }}
          />
          <button
            className="m3-btn m3-btn-filled"
            style={{ height: 30, fontSize: 12, padding: '0 10px' }}
            disabled={!newFileName.trim() || !projectPath}
            onClick={handleCreateFile}
          >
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
            {visibleTree.length === 0 ? (
              <div style={{ padding: 14, textAlign: 'center', fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {q ? `No files match "${filterText}".` : 'No files found in this folder.'}
              </div>
            ) : (
              renderNodes(visibleTree)
            )}
          </div>

          {pendingSwitchPath && (
            <div
              style={{
                padding: '7px 10px',
                borderRadius: 10,
                background: 'var(--md-sys-color-secondary-container)',
                color: 'var(--md-sys-color-on-secondary-container)',
                fontSize: 11.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 6,
                flexWrap: 'wrap'
              }}
            >
              <span>Save changes before switching files?</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  className="m3-btn m3-btn-filled"
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={async () => {
                    const ok = await handleSave();
                    if (ok && pendingSwitchPath) await performOpenFile(pendingSwitchPath);
                  }}
                >
                  Save &amp; Switch
                </button>
                <button
                  className="m3-chip"
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={() => {
                    if (pendingSwitchPath) performOpenFile(pendingSwitchPath);
                  }}
                >
                  Discard
                </button>
                <button
                  className="m3-btn m3-btn-text"
                  style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                  onClick={() => setPendingSwitchPath(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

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
                  {selectedPath.split(/[\\/]/).pop()} · {lineCount} lines{dirty ? ' •' : ''}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
                  {saveMsg && <span style={{ fontSize: 11, color: 'var(--md-sys-color-tertiary)' }}>{saveMsg}</span>}
                  {onOpenInTab && (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 25, height: 25 }}
                      onClick={() => onOpenInTab(relPathOf(selectedPath))}
                      title="Open in full numbered File tab"
                    >
                      <ExternalLink size={12} />
                    </button>
                  )}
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
                    onClick={() => performOpenFile(selectedPath)}
                    title="Reload from disk"
                  >
                    <RefreshCw size={12} />
                  </button>
                  <button
                    className="m3-icon-btn"
                    style={{ width: 25, height: 25 }}
                    onClick={() => window.gravityAPI.revealFile(selectedPath)}
                    title="Reveal in Windows Explorer"
                  >
                    <FolderOpen size={12} />
                  </button>
                  {confirmDeleteSelected ? (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                      <button
                        className="m3-btn"
                        style={{ height: 24, padding: '0 7px', fontSize: 10.5, background: 'var(--md-sys-color-error)', color: 'var(--md-sys-color-on-error)' }}
                        onClick={handleDeleteSelectedFile}
                      >
                        Delete
                      </button>
                      <button
                        className="m3-btn m3-btn-text"
                        style={{ height: 24, padding: '0 5px', fontSize: 10.5 }}
                        onClick={() => setConfirmDeleteSelected(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      className="m3-icon-btn"
                      style={{ width: 25, height: 25 }}
                      onClick={() => setConfirmDeleteSelected(true)}
                      title="Delete file from project"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                  <button
                    className="m3-btn m3-btn-filled"
                    style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                    disabled={!dirty || Boolean(binaryNotice) || Boolean(previewImageUrl)}
                    onClick={handleSave}
                    title="Save changes (Ctrl+S)"
                  >
                    <Save size={12} /> Save
                  </button>
                </div>
              </div>
              {previewImageUrl ? (
                <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'space-between', background: 'var(--md-sys-color-surface-container-low)' }}>
                  <div style={{ flex: 1, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
                    <img
                      src={previewImageUrl}
                      alt={selectedPath.split(/[\\/]/).pop() || 'Preview'}
                      style={{ maxWidth: '100%', maxHeight: '100%', borderRadius: 8, objectFit: 'contain' }}
                    />
                  </div>
                  <OcrToolsBar
                    filePath={selectedPath}
                    onSendToChat={(text) => onInsertMention?.(`${relPathOf(selectedPath)}\n\n${text.slice(0, 2000)}`)}
                    onSavedFile={() => { loadFiles(); onWorkspaceFilesChanged?.(); }}
                    onNotify={onNotify}
                  />
                </div>
              ) : binaryNotice ? (
                <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20, textAlign: 'center', background: 'var(--md-sys-color-surface-container-low)' }}>
                  <span className="m3-chip" style={{ fontSize: 11, fontFamily: 'var(--md-font-mono)' }}>
                    {(selectedPath.split('.').pop() || 'FILE').toUpperCase()}
                  </span>
                  <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface)', fontWeight: 500 }}>
                    {selectedPath.split(/[\\/]/).pop()}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', maxWidth: 280 }}>
                    {binaryNotice}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                    <button
                      className="m3-btn m3-btn-filled"
                      style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                      onClick={() => window.gravityAPI.openPath(selectedPath)}
                    >
                      <ExternalLink size={12} /> Open with System App
                    </button>
                    <button
                      className="m3-chip"
                      style={{ height: 30, fontSize: 12, padding: '0 12px' }}
                      onClick={() => window.gravityAPI.revealFile(selectedPath)}
                    >
                      <FolderOpen size={12} /> Show in Folder
                    </button>
                  </div>
                  <OcrToolsBar
                    filePath={selectedPath}
                    onSendToChat={(text) => onInsertMention?.(`${relPathOf(selectedPath)}\n\n${text.slice(0, 2000)}`)}
                    onSavedFile={() => { loadFiles(); onWorkspaceFilesChanged?.(); }}
                    onNotify={onNotify}
                  />
                </div>
              ) : (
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
                  } else if (e.key === 'Tab' && !e.shiftKey) {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const s = el.selectionStart;
                    const end = el.selectionEnd;
                    setFileContent(fileContent.slice(0, s) + '  ' + fileContent.slice(end));
                    setDirty(true);
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = s + 2;
                    });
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
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="m3-card" style={{ flex: 1, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {gitDiff?.isGit && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 5 }}>
                <GitBranch size={13} color="var(--md-sys-color-primary)" />
                {gitDiff.changedFiles.length} uncommitted change(s)
              </span>
              <div style={{ display: 'flex', gap: 5 }}>
                {gitDiff.fullDiff && (
                  <button
                    className="m3-chip"
                    style={{ height: 26, fontSize: 11, padding: '0 9px' }}
                    onClick={() => {
                      navigator.clipboard.writeText(gitDiff.fullDiff).catch(() => {});
                      onNotify?.('Copied Git diff', 'success');
                    }}
                  >
                    <Copy size={11} /> Copy Diff
                  </button>
                )}
                <button
                  className="m3-btn m3-btn-tonal"
                  style={{ height: 26, fontSize: 11.5, padding: '0 10px' }}
                  disabled={checkpointBusy}
                  onClick={handleCheckpoint}
                >
                  {checkpointBusy ? 'Saving...' : 'Save Git Checkpoint'}
                </button>
              </div>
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
                const isBanner = /^===\s*(?:STAGED|UNSTAGED)\s+DIFF\s*===$/.test(line.trim());
                const cls = isBanner
                  ? 'ag-diff-hunk'
                  : line.startsWith('+') && !line.startsWith('+++')
                    ? 'ag-diff-add'
                    : line.startsWith('-') && !line.startsWith('---')
                      ? 'ag-diff-del'
                      : line.startsWith('@@')
                        ? 'ag-diff-hunk'
                        : '';
                return (
                  <div key={i} className={cls} style={isBanner ? { marginTop: 6, marginBottom: 4 } : undefined}>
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
