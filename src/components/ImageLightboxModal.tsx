import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import type { ChatAttachment } from '../types';
import { LocalVideoPlayer } from './LocalVideoPlayer';

export interface LightboxImageItem {
  src: string;
  name: string;
  stagedPath?: string;
}

interface ImageLightboxModalProps {
  open: boolean;
  images: LightboxImageItem[];
  initialIndex?: number;
  filePreview?: (ChatAttachment & { previewText?: string; loading?: boolean; error?: string }) | null;
  onClose: () => void;
  onOpenInWorkbench?: (srcOrPath: string, label?: string) => void;
}

function formatSize(bytes?: number): string {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export const ImageLightboxModal: React.FC<ImageLightboxModalProps> = ({
  open,
  images,
  initialIndex = 0,
  filePreview = null,
  onClose,
  onOpenInWorkbench
}) => {
  const [idx, setIdx] = useState(initialIndex);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setIdx(Math.max(0, Math.min(initialIndex, Math.max(0, images.length - 1))));
    setZoom(1);
  }, [initialIndex, images.length, open, filePreview?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (!filePreview && images.length > 1 && e.key === 'ArrowRight') {
        e.preventDefault();
        setIdx((cur) => (cur + 1) % images.length);
        setZoom(1);
      } else if (!filePreview && images.length > 1 && e.key === 'ArrowLeft') {
        e.preventDefault();
        setIdx((cur) => (cur - 1 + images.length) % images.length);
        setZoom(1);
      } else if (!filePreview && (e.key === '+' || e.key === '=')) {
        setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100));
      } else if (!filePreview && e.key === '-') {
        setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100));
      } else if (!filePreview && e.key === '0') {
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, images.length, filePreview, onClose]);

  if (!open) return null;

  if (filePreview) {
    return (
      <div
        data-testid="attachment-preview-modal"
        onClick={onClose}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 2000,
          background: 'rgba(10, 12, 16, 0.72)',
          backdropFilter: 'blur(6px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24
        }}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="m3-card"
          style={{
            width: 'min(760px, 92vw)',
            maxHeight: '84vh',
            borderRadius: 16,
            background: 'var(--md-sys-color-surface)',
            color: 'var(--md-sys-color-on-surface)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxShadow: '0 24px 64px rgba(0,0,0,0.45)'
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '12px 16px',
              borderBottom: '1px solid var(--md-sys-color-outline-variant)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
              {filePreview.kind === 'xlsx' || filePreview.kind === 'csv' ? (
                <FileSpreadsheet size={18} color="var(--md-sys-color-primary)" />
              ) : filePreview.kind === 'video' ? (
                <Film size={18} color="var(--md-sys-color-primary)" />
              ) : (
                <FileText size={18} color="var(--md-sys-color-primary)" />
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {filePreview.name}
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  {filePreview.kind.toUpperCase()}
                  {formatSize(filePreview.sizeBytes) ? ` · ${formatSize(filePreview.sizeBytes)}` : ''}
                  {filePreview.pageCount ? ` · ${filePreview.pageCount} page${filePreview.pageCount === 1 ? '' : 's'}` : ''}
                  {filePreview.embeddedImageCount ? ` · ${filePreview.embeddedImageCount} embedded image${filePreview.embeddedImageCount === 1 ? '' : 's'}` : ''}
                  {filePreview.sheetCount ? ` · ${filePreview.sheetCount} sheet${filePreview.sheetCount === 1 ? '' : 's'}` : ''}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              {filePreview.stagedPath && (
                <button
                  className="m3-chip"
                  style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
                  onClick={() => window.gravityAPI?.revealFile?.(filePreview.stagedPath)}
                >
                  <FolderOpen size={12} /> Show in folder
                </button>
              )}
              <button
                className="m3-icon-btn"
                data-testid="lightbox-close-btn"
                aria-label="Close preview"
                onClick={onClose}
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
            {filePreview.loading ? (
              <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>Loading file preview…</div>
            ) : filePreview.error ? (
              <div style={{ fontSize: 13, color: 'var(--md-sys-color-error)' }}>{filePreview.error}</div>
            ) : filePreview.kind === 'video' && filePreview.mediaUrl ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <LocalVideoPlayer
                  dataTestId="video-lightbox-player"
                  src={filePreview.mediaUrl}
                  filePath={filePreview.stagedPath}
                  autoPlay
                  maxHeight="62vh"
                  showTransportBar
                  style={{ borderRadius: 10 }}
                />
                {filePreview.previewText && (
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)', fontFamily: 'var(--md-font-mono)' }}>
                    {filePreview.previewText}
                  </div>
                )}
              </div>
            ) : filePreview.kind === 'audio' && filePreview.mediaUrl ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 0' }}>
                <audio src={filePreview.mediaUrl} controls style={{ width: '100%' }} />
                {filePreview.previewText && (
                  <div style={{ fontSize: 12, color: 'var(--md-sys-color-on-surface-variant)' }}>{filePreview.previewText}</div>
                )}
              </div>
            ) : filePreview.previewText ? (
              <pre
                style={{
                  margin: 0,
                  padding: 12,
                  borderRadius: 10,
                  background: 'var(--md-sys-color-surface-container-low)',
                  fontFamily: 'var(--md-font-mono)',
                  fontSize: 12,
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere'
                }}
              >
                {filePreview.previewText}
              </pre>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--md-sys-color-on-surface-variant)' }}>
                {filePreview.extractionNote || 'Preview is not available for this binary file format.'}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const active = images[idx];
  if (!active) return null;

  return (
    <div
      data-testid="image-lightbox-modal"
      onClick={onClose}
      onWheel={(e) => {
        if (Math.abs(e.deltaY) < 4) return;
        e.preventDefault();
        setZoom((z) => {
          const next = e.deltaY < 0 ? z + 0.15 : z - 0.15;
          return Math.max(0.5, Math.min(3, Math.round(next * 100) / 100));
        });
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2000,
        background: 'rgba(10, 12, 16, 0.86)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: 16
      }}
    >
      {/* Top Toolbar */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 1120,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          padding: '8px 14px',
          borderRadius: 12,
          background: 'rgba(28, 30, 36, 0.88)',
          color: '#f1f3f4',
          border: '1px solid rgba(255,255,255,0.12)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <ImageIcon size={15} style={{ opacity: 0.85, flexShrink: 0 }} />
          <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {active.name}
          </span>
          {images.length > 1 && (
            <span
              data-testid="lightbox-counter"
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 9999,
                background: 'rgba(255,255,255,0.14)',
                flexShrink: 0
              }}
            >
              {idx + 1} / {images.length}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
            style={{
              width: 30, height: 30, borderRadius: 8, border: 'none',
              background: 'rgba(255,255,255,0.1)', color: '#fff', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center'
            }}
          >
            <ZoomOut size={14} />
          </button>
          <span style={{ fontSize: 11.5, minWidth: 42, textAlign: 'center', fontFamily: 'var(--md-font-mono)' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
            style={{
              width: 30, height: 30, borderRadius: 8, border: 'none',
              background: 'rgba(255,255,255,0.1)', color: '#fff', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center'
            }}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            title="Reset zoom (0)"
            onClick={() => setZoom(1)}
            style={{
              height: 30, padding: '0 8px', borderRadius: 8, border: 'none',
              background: 'rgba(255,255,255,0.1)', color: '#fff', cursor: 'pointer',
              fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 4
            }}
          >
            <RotateCcw size={12} /> Fit
          </button>
          {onOpenInWorkbench && (
            <button
              type="button"
              onClick={() => {
                onOpenInWorkbench(active.src || active.stagedPath || '', active.name);
                onClose();
              }}
              style={{
                height: 30, padding: '0 10px', borderRadius: 8, border: 'none',
                background: 'rgba(168, 199, 250, 0.22)', color: '#d3e3fd', cursor: 'pointer',
                fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5
              }}
            >
              <ExternalLink size={12} /> Open in Workbench
            </button>
          )}
          <button
            type="button"
            data-testid="lightbox-close-btn"
            aria-label="Close image popup"
            onClick={onClose}
            style={{
              width: 30, height: 30, borderRadius: 8, border: 'none',
              background: 'rgba(255,255,255,0.14)', color: '#fff', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center'
            }}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Main Centered Image Stage */}
      <div
        style={{
          flex: 1,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          overflow: 'auto',
          padding: 12
        }}
      >
        {images.length > 1 && (
          <button
            type="button"
            data-testid="lightbox-prev-btn"
            aria-label="Previous image"
            onClick={(e) => {
              e.stopPropagation();
              setIdx((cur) => (cur - 1 + images.length) % images.length);
              setZoom(1);
            }}
            style={{
              position: 'fixed',
              left: 22,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 40,
              height: 40,
              borderRadius: '50%',
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(28,30,36,0.8)',
              color: '#fff',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <ChevronLeft size={20} />
          </button>
        )}

        <img
          src={active.src}
          alt={active.name}
          onClick={(e) => e.stopPropagation()}
          style={{
            maxWidth: '88vw',
            maxHeight: '76vh',
            objectFit: 'contain',
            borderRadius: 10,
            transform: `scale(${zoom})`,
            transformOrigin: 'center center',
            transition: zoom === 1 ? 'transform 140ms ease' : undefined,
            boxShadow: '0 20px 60px rgba(0,0,0,0.55)',
            userSelect: 'none'
          }}
        />

        {images.length > 1 && (
          <button
            type="button"
            data-testid="lightbox-next-btn"
            aria-label="Next image"
            onClick={(e) => {
              e.stopPropagation();
              setIdx((cur) => (cur + 1) % images.length);
              setZoom(1);
            }}
            style={{
              position: 'fixed',
              right: 22,
              top: '50%',
              transform: 'translateY(-50%)',
              width: 40,
              height: 40,
              borderRadius: '50%',
              border: '1px solid rgba(255,255,255,0.2)',
              background: 'rgba(28,30,36,0.8)',
              color: '#fff',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <ChevronRight size={20} />
          </button>
        )}
      </div>

      {/* Bottom Thumbnail Strip for Multi-Image Galleries */}
      {images.length > 1 ? (
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '6px 10px',
            borderRadius: 12,
            background: 'rgba(28,30,36,0.82)',
            border: '1px solid rgba(255,255,255,0.12)'
          }}
        >
          {images.map((im, i) => (
            <button
              key={`${im.name}-${i}`}
              type="button"
              onClick={() => {
                setIdx(i);
                setZoom(1);
              }}
              style={{
                padding: 2,
                borderRadius: 7,
                border: i === idx ? '2px solid #a8c7fa' : '1px solid rgba(255,255,255,0.2)',
                background: 'transparent',
                cursor: 'pointer',
                opacity: i === idx ? 1 : 0.65
              }}
            >
              <img
                src={im.src}
                alt={im.name}
                style={{ width: 42, height: 32, objectFit: 'cover', borderRadius: 5, display: 'block' }}
              />
            </button>
          ))}
        </div>
      ) : (
        <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)' }}>
          Scroll or press + / - to zoom · Press Esc or click outside to close
        </div>
      )}
    </div>
  );
};
