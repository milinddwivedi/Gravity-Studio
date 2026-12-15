import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  kind: 'success' | 'info' | 'error';
  message: string;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;
  return (
    <div
      style={{
        position: 'fixed',
        bottom: 18,
        right: 18,
        zIndex: 1800,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        pointerEvents: 'none'
      }}
    >
      {toasts.map((t) => (
        <div key={t.id} className="ag-toast" style={{ pointerEvents: 'auto' }}>
          {t.kind === 'success' ? (
            <CheckCircle2 size={16} color="var(--md-sys-color-tertiary)" style={{ flexShrink: 0 }} />
          ) : t.kind === 'error' ? (
            <AlertCircle size={16} color="var(--md-sys-color-error)" style={{ flexShrink: 0 }} />
          ) : (
            <Info size={16} color="var(--md-sys-color-primary)" style={{ flexShrink: 0 }} />
          )}
          <span style={{ flex: 1, lineHeight: 1.4 }}>{t.message}</span>
          <button
            className="m3-icon-btn"
            style={{ width: 22, height: 22 }}
            onClick={() => onDismiss(t.id)}
            title="Dismiss"
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
};
