import React, { useEffect, useRef, useState } from 'react';
import { Command, Search, X } from 'lucide-react';

export interface PaletteAction {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  run: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  actions: PaletteAction[];
  onClose: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  actions,
  onClose
}) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIdx(0);
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  if (!open) return null;

  const filtered = actions.filter((a) => {
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return a.label.toLowerCase().includes(q) || a.category.toLowerCase().includes(q);
  });

  const safeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-dialog"
        data-testid="command-palette"
        style={{ maxWidth: 560, maxHeight: '72vh' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            padding: '12px 14px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            gap: 10
          }}
        >
          <Command size={16} color="var(--md-sys-color-primary)" />
          <Search size={14} color="var(--md-sys-color-on-surface-variant)" />
          <input
            ref={inputRef}
            style={{
              flex: 1,
              border: 'none',
              background: 'transparent',
              color: 'var(--md-sys-color-on-surface)',
              fontSize: 13.5,
              outline: 'none'
            }}
            placeholder="Type any command, panel, or setting..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onClose();
              } else if (e.key === 'ArrowDown' && filtered.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => (i + 1) % filtered.length);
              } else if (e.key === 'ArrowUp' && filtered.length > 0) {
                e.preventDefault();
                setActiveIdx((i) => (i - 1 + filtered.length) % filtered.length);
              } else if (e.key === 'Enter' && filtered[safeIdx]) {
                e.preventDefault();
                filtered[safeIdx].run();
                onClose();
              }
            }}
          />
          <button className="m3-icon-btn" style={{ width: 26, height: 26 }} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
          {filtered.length === 0 ? (
            <div style={{ padding: 20, textAlign: 'center', fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              No matching commands found.
            </div>
          ) : (
            filtered.map((a, idx) => {
              const sel = idx === safeIdx;
              return (
                <button
                  key={a.id}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => {
                    a.run();
                    onClose();
                  }}
                  style={{
                    width: '100%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    padding: '9px 12px',
                    borderRadius: 10,
                    border: 'none',
                    background: sel ? 'var(--md-sys-color-secondary-container)' : 'transparent',
                    color: sel
                      ? 'var(--md-sys-color-on-secondary-container)'
                      : 'var(--md-sys-color-on-surface)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontSize: 13
                  }}
                >
                  <div>
                    <span style={{ fontWeight: sel ? 600 : 500 }}>{a.label}</span>
                    <span style={{ fontSize: 11, opacity: 0.7, marginLeft: 8 }}>{a.category}</span>
                  </div>
                  {a.shortcut && (
                    <kbd
                      style={{
                        fontSize: 11,
                        fontFamily: 'var(--md-font-mono)',
                        padding: '2px 7px',
                        borderRadius: 6,
                        background: 'var(--md-sys-color-surface-container)',
                        border: '1px solid var(--md-sys-color-outline-variant)'
                      }}
                    >
                      {a.shortcut}
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
