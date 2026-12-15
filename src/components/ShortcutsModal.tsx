import React, { useState } from 'react';
import { Keyboard, Search, X } from 'lucide-react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUT_GROUPS = [
  {
    group: 'Workspace & Navigation',
    items: [
      { keys: 'Ctrl + Shift + P', action: 'Open Command Palette' },
      { keys: 'Ctrl + `', action: 'Toggle Integrated Terminal' },
      { keys: 'Ctrl + Shift + B', action: 'Collapse / Expand Left Sidebar' },
      { keys: 'Ctrl + B', action: 'Toggle Built-In Browser Panel' },
      { keys: 'Ctrl + /', action: 'Show Keyboard Shortcuts' },
      { keys: 'Escape', action: 'Close Active Modal, Popover, or Search' }
    ]
  },
  {
    group: 'Chat & Composer',
    items: [
      { keys: 'Ctrl + N', action: 'Start New Coding Chat' },
      { keys: 'Ctrl + K', action: 'Open AI Model Picker' },
      { keys: 'Ctrl + F', action: 'Search Messages Inside Current Chat' },
      { keys: 'Ctrl + V', action: 'Paste Screenshot Image Directly Into Chat' },
      { keys: '@ / /', action: 'Reference Files (@) or Workflows (/), Arrow Keys + Enter' },
      { keys: 'Enter / Shift+Enter', action: 'Send Message / Insert New Line' }
    ]
  },
  {
    group: 'Built-In Browser & Files',
    items: [
      { keys: 'Ctrl + T / Ctrl + W', action: 'Open New Browser Tab / Close Tab' },
      { keys: 'Ctrl + Tab', action: 'Switch Next / Previous Browser Tab' },
      { keys: 'Ctrl + L', action: 'Focus Browser Address Bar' },
      { keys: 'Ctrl + S', action: 'Save Open File in Right Files Panel' }
    ]
  }
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
  const [search, setSearch] = useState('');
  if (!open) return null;

  const q = search.trim().toLowerCase();

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-dialog"
        data-testid="shortcuts-modal"
        style={{ maxWidth: 620 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Keyboard size={18} color="var(--md-sys-color-primary)" />
            <strong style={{ fontSize: 16 }}>Keyboard Shortcuts</strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ position: 'relative', width: 200 }}>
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
                placeholder="Filter shortcuts..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <button className="m3-icon-btn" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {SHORTCUT_GROUPS.map((g) => {
            const visible = g.items.filter(
              (i) => !q || i.action.toLowerCase().includes(q) || i.keys.toLowerCase().includes(q)
            );
            if (visible.length === 0) return null;
            return (
              <div key={g.group} className="m3-card" style={{ padding: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--md-sys-color-primary)', marginBottom: 8 }}>
                  {g.group}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {visible.map((i) => (
                    <div
                      key={i.keys}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                        fontSize: 12.5,
                        padding: '4px 0',
                        borderBottom: '1px solid var(--md-sys-color-outline-variant)'
                      }}
                    >
                      <span>{i.action}</span>
                      <kbd
                        style={{
                          fontFamily: 'var(--md-font-mono)',
                          fontSize: 11,
                          padding: '2px 8px',
                          borderRadius: 6,
                          background: 'var(--md-sys-color-surface-container)',
                          border: '1px solid var(--md-sys-color-outline-variant)',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {i.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
