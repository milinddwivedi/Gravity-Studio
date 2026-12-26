import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  SkipBack
} from 'lucide-react';

export interface LocalVideoPlayerProps {
  src: string;
  filePath?: string;
  maxHeight?: string | number;
  autoPlay?: boolean;
  compact?: boolean;
  showTransportBar?: boolean;
  dataTestId?: string;
  style?: React.CSSProperties;
  onOpenExternal?: () => void;
}

const SPEEDS = [0.5, 1, 1.5, 2];

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function describeMediaError(err: MediaError | null): string {
  if (!err) return 'Video playback encountered an error.';
  switch (err.code) {
    case MediaError.MEDIA_ERR_ABORTED:
      return 'Playback was interrupted while loading this clip.';
    case MediaError.MEDIA_ERR_NETWORK:
      return 'Local media stream dropped while seeking or buffering.';
    case MediaError.MEDIA_ERR_DECODE:
      return 'The video stream failed to decode at this timestamp.';
    case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
      return 'This video container or codec is not supported in the built-in player.';
    default:
      return err.message || 'Video playback failed.';
  }
}

export const LocalVideoPlayer: React.FC<LocalVideoPlayerProps> = ({
  src,
  filePath,
  maxHeight = '72vh',
  autoPlay = false,
  compact = false,
  showTransportBar,
  dataTestId,
  style,
  onOpenExternal
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingRestoreRef = useRef<{ time: number; resume: boolean } | null>(null);
  const stallTimerRef = useRef<number | null>(null);

  const [reloadNonce, setReloadNonce] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState(false);
  const [isStalled, setIsStalled] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const effectiveTransportBar = showTransportBar ?? !compact;

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
    setIsStalled(false);
  }, []);

  const startStallWatch = useCallback(() => {
    if (stallTimerRef.current !== null) return;
    stallTimerRef.current = window.setTimeout(() => {
      stallTimerRef.current = null;
      setIsStalled(true);
    }, 2500);
  }, []);

  useEffect(() => {
    setErrorMessage(null);
    setCurrentTime(0);
    setDuration(0);
    setIsPlaying(false);
    clearStallTimer();
    return () => clearStallTimer();
  }, [src, clearStallTimer]);

  const reloadAt = useCallback(
    (targetTime?: number, resume?: boolean) => {
      const v = videoRef.current;
      const savedTime = typeof targetTime === 'number' && Number.isFinite(targetTime) ? targetTime : (v?.currentTime || currentTime || 0);
      const shouldResume = typeof resume === 'boolean' ? resume : Boolean(v && !v.paused);
      pendingRestoreRef.current = { time: Math.max(0, savedTime), resume: shouldResume };
      setErrorMessage(null);
      clearStallTimer();
      setReloadNonce((n) => n + 1);
    },
    [currentTime, clearStallTimer]
  );

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (errorMessage) {
      reloadAt(currentTime, true);
      return;
    }
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      v.play().catch((err) => {
        setErrorMessage(err?.message || 'Could not start playback. Click Reload to recover.');
      });
    } else {
      v.pause();
    }
  }, [errorMessage, currentTime, reloadAt]);

  const seekTo = useCallback((target: number) => {
    const v = videoRef.current;
    if (!v) return;
    const maxD = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : duration;
    const clamped = Math.max(0, maxD > 0 ? Math.min(maxD, target) : target);
    const wasPlaying = !v.paused && !v.ended;
    setErrorMessage(null);
    try {
      v.currentTime = clamped;
      setCurrentTime(clamped);
      if (wasPlaying) {
        v.play().catch(() => {});
      }
    } catch {
      reloadAt(clamped, wasPlaying);
    }
  }, [duration, reloadAt]);

  const seekBy = useCallback(
    (delta: number) => {
      const v = videoRef.current;
      seekTo((v?.currentTime ?? currentTime) + delta);
    },
    [seekTo, currentTime]
  );

  const cycleSpeed = useCallback(() => {
    const idx = SPEEDS.indexOf(playbackRate);
    const next = SPEEDS[(idx + 1) % SPEEDS.length];
    setPlaybackRate(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  }, [playbackRate]);

  const handleOpenSystem = useCallback(() => {
    if (onOpenExternal) {
      onOpenExternal();
      return;
    }
    if (filePath) {
      window.gravityAPI?.openPath?.(filePath).catch(() => {});
    }
  }, [onOpenExternal, filePath]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (k === 'arrowleft') {
        e.preventDefault();
        seekBy(-5);
      } else if (k === 'arrowright') {
        e.preventDefault();
        seekBy(5);
      } else if (k === 'j') {
        e.preventDefault();
        seekBy(-10);
      } else if (k === 'l') {
        e.preventDefault();
        seekBy(10);
      } else if (k === 'm') {
        const v = videoRef.current;
        if (v) v.muted = !v.muted;
      }
    },
    [togglePlay, seekBy]
  );

  return (
    <div
      tabIndex={0}
      onKeyDown={handleKeyDown}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        outline: 'none',
        borderRadius: compact ? 8 : 12,
        overflow: 'hidden',
        background: '#000',
        ...style
      }}
    >
      <div style={{ position: 'relative', width: '100%', background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <video
          ref={videoRef}
          key={`${src}#${reloadNonce}`}
          data-testid={dataTestId}
          src={src}
          controls
          playsInline
          autoPlay={autoPlay}
          loop={loop}
          preload="auto"
          style={{ width: '100%', maxHeight, display: 'block', background: '#000' }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            v.playbackRate = playbackRate;
            if (Number.isFinite(v.duration)) setDuration(v.duration);
            const restore = pendingRestoreRef.current;
            if (restore) {
              pendingRestoreRef.current = null;
              const safeT = Number.isFinite(v.duration) && v.duration > 0
                ? Math.min(restore.time, Math.max(0, v.duration - 0.05))
                : restore.time;
              try { v.currentTime = safeT; } catch {}
              setCurrentTime(safeT);
              if (restore.resume) {
                v.play().catch(() => {});
              }
            }
          }}
          onCanPlay={() => clearStallTimer()}
          onPlaying={() => {
            clearStallTimer();
            setIsPlaying(true);
            setErrorMessage(null);
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => {
            clearStallTimer();
            setIsPlaying(false);
          }}
          onEnded={() => {
            clearStallTimer();
            setIsPlaying(false);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onSeeking={() => startStallWatch()}
          onSeeked={() => clearStallTimer()}
          onWaiting={() => startStallWatch()}
          onStalled={() => startStallWatch()}
          onError={(e) => {
            clearStallTimer();
            setIsPlaying(false);
            setErrorMessage(describeMediaError(e.currentTarget.error));
          }}
        />

        {isStalled && !errorMessage && (
          <div
            style={{
              position: 'absolute',
              top: 10,
              left: '50%',
              transform: 'translateX(-50%)',
              background: 'rgba(12, 16, 22, 0.88)',
              color: '#fff',
              border: '1px solid rgba(255,255,255,0.2)',
              borderRadius: 999,
              padding: '4px 10px',
              fontSize: 11,
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              zIndex: 4
            }}
          >
            <span>Buffering…</span>
            <button
              type="button"
              onClick={() => reloadAt(currentTime, true)}
              style={{
                background: 'rgba(255,255,255,0.16)',
                color: '#fff',
                border: 'none',
                borderRadius: 999,
                padding: '2px 8px',
                fontSize: 10.5,
                cursor: 'pointer',
                fontWeight: 600
              }}
            >
              Reload at {formatTime(currentTime)}
            </button>
          </div>
        )}

        {errorMessage && (
          <div
            data-testid="video-error-banner"
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(10, 12, 18, 0.9)',
              color: '#fff',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              padding: 18,
              textAlign: 'center',
              zIndex: 5
            }}
          >
            <AlertTriangle size={22} color="#f5b73b" />
            <div style={{ fontSize: 12.5, maxWidth: 340, lineHeight: 1.4 }}>{errorMessage}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="m3-btn m3-btn-tonal"
                style={{ height: 28, fontSize: 11.5, padding: '0 12px' }}
                onClick={() => reloadAt(currentTime, true)}
              >
                <RotateCw size={12} /> Reload Player
              </button>
              {(filePath || onOpenExternal) && (
                <button
                  type="button"
                  className="m3-chip"
                  style={{ height: 28, fontSize: 11.5, padding: '0 10px', color: '#fff', borderColor: 'rgba(255,255,255,0.28)' }}
                  onClick={handleOpenSystem}
                >
                  <ExternalLink size={12} /> Open in System Player
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {effectiveTransportBar && (
        <div
          data-testid="video-transport-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
            padding: '6px 10px',
            background: 'var(--md-sys-color-surface-container-low, #161920)',
            borderTop: '1px solid var(--md-sys-color-outline-variant, rgba(255,255,255,0.12))',
            fontSize: 11
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="m3-chip"
              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
              title="Play / Pause (Space)"
              onClick={togglePlay}
            >
              {isPlaying ? <Pause size={11} /> : <Play size={11} />}
              {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className="m3-chip"
              style={{ height: 24, padding: '0 7px', fontSize: 11 }}
              title="Back 5s (←)"
              onClick={() => seekBy(-5)}
            >
              <RotateCcw size={11} /> 5s
            </button>
            <button
              type="button"
              className="m3-chip"
              style={{ height: 24, padding: '0 7px', fontSize: 11 }}
              title="Forward 5s (→)"
              onClick={() => seekBy(5)}
            >
              <RotateCw size={11} /> 5s
            </button>
            <button
              type="button"
              className="m3-chip"
              style={{ height: 24, padding: '0 7px', fontSize: 11 }}
              title="Restart from 0:00"
              onClick={() => seekTo(0)}
            >
              <SkipBack size={11} />
            </button>
            <span style={{ opacity: 0.72, fontFamily: 'var(--md-font-mono)', fontSize: 10.5, marginLeft: 4 }}>
              {formatTime(currentTime)} / {formatTime(duration)}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="m3-chip"
              style={{ height: 24, padding: '0 7px', fontSize: 10.5 }}
              title="Cycle playback speed"
              onClick={cycleSpeed}
            >
              {playbackRate}×
            </button>
            <button
              type="button"
              className="m3-chip"
              style={{
                height: 24,
                padding: '0 7px',
                fontSize: 10.5,
                ...(loop ? { borderColor: 'var(--md-sys-color-primary)', color: 'var(--md-sys-color-primary)' } : {})
              }}
              title="Toggle loop"
              onClick={() => setLoop((v) => !v)}
            >
              <Repeat size={11} />
            </button>
            <button
              type="button"
              className="m3-chip"
              style={{ height: 24, padding: '0 7px', fontSize: 10.5 }}
              title="Reload player at current timestamp"
              onClick={() => reloadAt(currentTime, isPlaying)}
            >
              Reload
            </button>
            {(filePath || onOpenExternal) && (
              <button
                type="button"
                className="m3-chip"
                style={{ height: 24, padding: '0 7px', fontSize: 10.5 }}
                title="Open in default system player"
                onClick={handleOpenSystem}
              >
                <ExternalLink size={11} />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
