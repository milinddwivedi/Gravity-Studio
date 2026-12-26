import React from 'react';
import {
  Bot,
  Clapperboard,
  FileCode2,
  FolderGit2,
  Keyboard,
  MessageSquare,
  Plug,
  Settings,
  ShieldCheck,
  Terminal,
  Wrench,
  Sun,
  Moon
} from 'lucide-react';
import type { NavSection, ThemeMode } from '../types';

interface NavRailProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  themeMode: ThemeMode;
  resolvedTheme?: 'light' | 'dark';
  seasonalTouches?: boolean;
  onToggleTheme: () => void;
  engineReady: boolean;
  ollamaReady: boolean;
  ollamaModelCount?: number;
  activeRunsCount?: number;
  terminalOpen?: boolean;
  onToggleTerminal?: () => void;
  onOpenShortcuts?: () => void;
}

const NAV_ITEMS: Array<{ id: NavSection; label: string; Icon: React.FC<{ size?: number }> }> = [
  { id: 'projects', label: 'Projects', Icon: FolderGit2 },
  { id: 'chats', label: 'Chats', Icon: MessageSquare },
  { id: 'agents', label: 'Agents', Icon: Bot },
  { id: 'video-studio', label: 'Studio', Icon: Clapperboard },
  { id: 'skills', label: 'Skills', Icon: Wrench },
  { id: 'plugins', label: 'Plugins', Icon: Plug },
  { id: 'files', label: 'Files', Icon: FileCode2 },
  { id: 'parity', label: 'Parity', Icon: ShieldCheck },
  { id: 'settings', label: 'Settings', Icon: Settings }
];

export const NavRail: React.FC<NavRailProps> = ({
  activeNav,
  onSelectNav,
  themeMode,
  resolvedTheme,
  seasonalTouches = false,
  onToggleTheme,
  engineReady,
  ollamaReady,
  ollamaModelCount = 0,
  activeRunsCount = 0,
  terminalOpen,
  onToggleTerminal,
  onOpenShortcuts
}) => {
  return (
    <aside className="nav-rail" aria-label="Primary Navigation">
      <div className="nav-rail-brand-bar ag-titlebar-drag">
        <div
          title="Gravity Studio"
          className="ag-no-drag"
          style={{
            position: 'relative',
            width: 30,
            height: 30,
            borderRadius: 9,
            background: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'var(--md-font-display)',
            fontWeight: 700,
            fontSize: 14,
            boxShadow: 'var(--md-elevation-1)'
          }}
        >
          G
          {seasonalTouches && (
            <span
              title="Seasonal touches enabled"
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: -3,
                right: -3,
                fontSize: 10,
                lineHeight: 1
              }}
            >
              ✦
            </span>
          )}
        </div>
      </div>

      {NAV_ITEMS.map(({ id, label, Icon }) => {
        const isActive = activeNav === id;
        return (
          <button
            key={id}
            className={`nav-rail-item ${isActive ? 'active' : ''}`}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelectNav(id)}
            title={label}
          >
            <div className="nav-rail-pill" style={{ position: 'relative' }}>
              <Icon size={18} />
              {id === 'agents' && activeRunsCount > 0 && (
                <span
                  aria-label={`${activeRunsCount} active runs`}
                  style={{
                    position: 'absolute',
                    top: 1,
                    right: 4,
                    minWidth: 14,
                    height: 14,
                    borderRadius: 9999,
                    padding: '0 3px',
                    fontSize: 9,
                    fontWeight: 700,
                    background: 'var(--md-sys-color-primary)',
                    color: 'var(--md-sys-color-on-primary)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  {activeRunsCount}
                </span>
              )}
            </div>
            <span>{label}</span>
          </button>
        );
      })}

      <div style={{ flex: 1 }} />

      <div
        data-testid="local-provider-health"
        data-state={ollamaReady ? 'ready' : 'offline'}
        role="group"
        aria-label={ollamaReady
          ? `Local model service available${ollamaModelCount > 0 ? `, ${ollamaModelCount} models found` : ', no installed models found'}`
          : 'Local model service not responding. Start Ollama to use local models.'}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 5,
          padding: '6px 4px',
          borderRadius: 10,
          background: 'var(--md-sys-color-surface-container)',
          width: 54,
          marginBottom: 4
        }}
        title={`Cloud model service: ${engineReady ? 'Available' : 'Not connected'}. ${ollamaReady
          ? `Local model service: Available${ollamaModelCount > 0 ? `; ${ollamaModelCount} model${ollamaModelCount === 1 ? '' : 's'} found` : '; no installed models found'}.`
          : 'Local model service: Not responding. Start Ollama, then try again.'}`}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: engineReady ? '#188038' : '#e37400'
            }}
          />
          <span>Cloud</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10 }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: ollamaReady ? '#188038' : '#b3261e'
            }}
          />
          <span>Local</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 2 }}>
        {onToggleTerminal && (
          <button
            className="m3-icon-btn"
            style={{ width: 32, height: 32, color: terminalOpen ? 'var(--md-sys-color-primary)' : undefined }}
            onClick={onToggleTerminal}
            title="Toggle Terminal (Ctrl+`)"
          >
            <Terminal size={16} />
          </button>
        )}
        {onOpenShortcuts && (
          <button
            className="m3-icon-btn"
            style={{ width: 32, height: 32 }}
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts (Ctrl+/)"
          >
            <Keyboard size={16} />
          </button>
        )}
      </div>

      <button
        className="m3-icon-btn"
        onClick={onToggleTheme}
        title={(resolvedTheme || (themeMode === 'dark' ? 'dark' : 'light')) === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode'}
      >
        {(resolvedTheme || (themeMode === 'dark' ? 'dark' : 'light')) === 'light' ? <Moon size={19} /> : <Sun size={19} />}
      </button>
    </aside>
  );
};
