import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  FileSearch,
  FileText,
  Loader2,
  ScanText,
  Send,
  X
} from 'lucide-react';

interface OcrToolsBarProps {
  filePath: string;
  onSendToChat?: (text: string) => void;
  onSavedFile?: (savedPath: string) => void;
  onNotify?: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

export const OCR_SUPPORTED_RX = /\.(?:pdf|png|jpe?g|webp|bmp|tiff?)$/i;
export const PDF_RX = /\.pdf$/i;

interface OcrResultState {
  mode: 'ocr' | 'pdf-extract';
  ok: boolean;
  pageCount?: number;
  averageConfidence?: number;
  lowConfidence?: boolean;
  likelyScanned?: boolean;
  recommendation?: string;
  warnings?: string[];
  text?: string;
  exportedTextPath?: string;
  exportedPdfPath?: string;
  error?: string;
}

function replaceExt(fullPath: string, suffix: string): string {
  return fullPath.replace(/\.[^.\\/]+$/, '') + suffix;
}

export const OcrToolsBar: React.FC<OcrToolsBarProps> = ({
  filePath,
  onSendToChat,
  onSavedFile,
  onNotify
}) => {
  const [runtimeReady, setRuntimeReady] = useState<boolean | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressMsg, setProgressMsg] = useState('');
  const [result, setResult] = useState<OcrResultState | null>(null);
  const [copied, setCopied] = useState(false);
  const activeJobIdRef = useRef<string | null>(null);

  const isPdf = PDF_RX.test(filePath);
  const supported = OCR_SUPPORTED_RX.test(filePath);

  useEffect(() => {
    setResult(null);
    setProgressPct(0);
    setProgressMsg('');
  }, [filePath]);

  useEffect(() => {
    if (!supported) return;
    let alive = true;
    window.gravityAPI.getDocRuntimeStatus().then((st: any) => {
      if (alive) setRuntimeReady(Boolean(st?.ready));
    }).catch(() => {
      if (alive) setRuntimeReady(false);
    });
    const unsub = window.gravityAPI.onEngineEvent((evt: any) => {
      if (evt?.type === 'doc-ocr-progress' && evt.jobId && evt.jobId === activeJobIdRef.current) {
        setProgressPct(Number(evt.percent || 0));
        setProgressMsg(String(evt.message || 'Running offline OCR...'));
      } else if (evt?.type === 'doc-setup-progress') {
        setProgressPct(Number(evt.percent || 0));
        setProgressMsg(String(evt.message || 'Setting up local OCR engine...'));
      }
    });
    return () => {
      alive = false;
      unsub?.();
    };
  }, [supported]);

  if (!supported) return null;

  const handleSetup = async () => {
    setSettingUp(true);
    setProgressPct(5);
    setProgressMsg('Preparing private local OCR runtime...');
    try {
      const res = await window.gravityAPI.setupDocRuntime();
      const ready = Boolean(res?.ok && res?.status?.ready);
      setRuntimeReady(ready);
      if (ready) {
        onNotify?.('Local offline OCR engine is ready!', 'success');
      } else {
        onNotify?.(res?.error || 'Could not set up local OCR engine.', 'error');
      }
    } catch (err: any) {
      onNotify?.(err?.message || 'Setup failed.', 'error');
    } finally {
      setSettingUp(false);
      setProgressMsg('');
      setProgressPct(0);
    }
  };

  const handleExtractPdf = async () => {
    setBusy(true);
    setResult(null);
    setProgressMsg('Extracting embedded PDF text...');
    try {
      const res = await window.gravityAPI.extractPdfText(filePath);
      setResult({
        mode: 'pdf-extract',
        ok: Boolean(res?.ok),
        pageCount: res?.pageCount,
        likelyScanned: Boolean(res?.likelyScanned),
        recommendation: res?.recommendation,
        text: res?.text || '',
        error: res?.error
      });
    } catch (err: any) {
      setResult({ mode: 'pdf-extract', ok: false, error: err?.message || 'Failed to read PDF.' });
    } finally {
      setBusy(false);
      setProgressMsg('');
    }
  };

  const handleRunOcr = async ({ saveTxt = false, saveSearchablePdf = false } = {}) => {
    const jobId = `ocr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    activeJobIdRef.current = jobId;
    setBusy(true);
    setProgressPct(5);
    setProgressMsg('Starting offline OCR...');
    try {
      const exportTextPath = saveTxt ? replaceExt(filePath, '.ocr.txt') : '';
      const exportSearchablePdfPath = saveSearchablePdf ? replaceExt(filePath, '.searchable.pdf') : '';
      const res = await window.gravityAPI.runOcr({
        jobId,
        inputPath: filePath,
        exportTextPath,
        exportSearchablePdfPath,
        dpi: 200
      });
      if (res?.cancelled) {
        setResult({ mode: 'ocr', ok: false, error: 'OCR cancelled.' });
        return;
      }
      if (!res?.ok) {
        setResult({ mode: 'ocr', ok: false, error: res?.error || 'OCR failed.' });
        return;
      }
      setResult({
        mode: 'ocr',
        ok: true,
        pageCount: res.pageCount,
        averageConfidence: res.averageConfidence,
        lowConfidence: Boolean(res.lowConfidence),
        warnings: res.warnings || [],
        text: res.text || '',
        exportedTextPath: res.exportedText?.path || '',
        exportedPdfPath: res.exportedPdf?.path || ''
      });
      if (res.exportedText?.path) {
        onSavedFile?.(res.exportedText.path);
        onNotify?.(`Saved extracted text to ${res.exportedText.path.split(/[\\/]/).pop()}`, 'success');
      }
      if (res.exportedPdf?.path) {
        onSavedFile?.(res.exportedPdf.path);
        onNotify?.(`Saved searchable PDF to ${res.exportedPdf.path.split(/[\\/]/).pop()}`, 'success');
      }
    } catch (err: any) {
      setResult({ mode: 'ocr', ok: false, error: err?.message || 'OCR error.' });
    } finally {
      activeJobIdRef.current = null;
      setBusy(false);
      setProgressMsg('');
      setProgressPct(0);
    }
  };

  const handleCancel = async () => {
    const id = activeJobIdRef.current;
    if (id) await window.gravityAPI.cancelOcr(id).catch(() => {});
  };

  const handleSaveTextOnly = async () => {
    if (!result?.text) return;
    const outPath = replaceExt(filePath, '.ocr.txt');
    try {
      await window.gravityAPI.writeFile({ filePath: outPath, content: result.text + '\n' });
      setResult((prev) => (prev ? { ...prev, exportedTextPath: outPath } : prev));
      onSavedFile?.(outPath);
      onNotify?.(`Saved ${outPath.split(/[\\/]/).pop()}`, 'success');
    } catch (err: any) {
      onNotify?.(err?.message || 'Could not save text file.', 'error');
    }
  };

  return (
    <div
      data-testid="ocr-tools-bar"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '8px 10px',
        width: '100%',
        maxWidth: 520,
        borderTop: '1px solid var(--md-sys-color-outline-variant)',
        background: 'var(--md-sys-color-surface-container-low)',
        textAlign: 'left'
      }}
    >
      {runtimeReady === false ? (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
            Offline OCR engine is not installed yet (free, private, no cloud uploads).
          </span>
          <button
            data-testid="ocr-setup-btn"
            className="m3-btn m3-btn-tonal"
            style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
            disabled={settingUp}
            onClick={handleSetup}
          >
            {settingUp ? <Loader2 size={12} className="spin" /> : <ScanText size={12} />}
            {settingUp ? 'Setting up...' : 'Set Up Local OCR Engine'}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {isPdf && (
            <button
              data-testid="ocr-extract-pdf-btn"
              className="m3-chip"
              style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
              disabled={busy || runtimeReady === null}
              onClick={handleExtractPdf}
              title="Extract embedded text from a digital PDF"
            >
              <FileText size={12} /> Extract Text
            </button>
          )}
          <button
            data-testid="ocr-run-btn"
            className="m3-btn m3-btn-tonal"
            style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
            disabled={busy || runtimeReady === null}
            onClick={() => handleRunOcr()}
            title="Run 100% local offline OCR to read text from scans or images"
          >
            {busy ? <Loader2 size={12} className="spin" /> : <ScanText size={12} />}
            Run OCR
          </button>
          <button
            data-testid="ocr-searchable-pdf-btn"
            className="m3-chip"
            style={{ height: 28, fontSize: 11.5, padding: '0 10px' }}
            disabled={busy || runtimeReady === null}
            onClick={() => handleRunOcr({ saveSearchablePdf: true })}
            title="Run offline OCR and save a searchable PDF copy"
          >
            <FileSearch size={12} /> Searchable PDF
          </button>
          {busy && (
            <button
              data-testid="ocr-cancel-btn"
              className="m3-btn m3-btn-text"
              style={{ height: 26, fontSize: 11, color: 'var(--md-sys-color-error)' }}
              onClick={handleCancel}
            >
              <X size={12} /> Cancel
            </button>
          )}
        </div>
      )}

      {(busy || settingUp) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ height: 4, borderRadius: 999, background: 'var(--md-sys-color-surface-container-highest)', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.max(5, progressPct)}%`,
                height: '100%',
                background: 'var(--md-sys-color-primary)',
                transition: 'width 180ms ease'
              }}
            />
          </div>
          <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
            {progressMsg || 'Working offline...'}
          </div>
        </div>
      )}

      {result && (
        <div
          data-testid="ocr-result-panel"
          className="m3-card"
          style={{
            padding: 8,
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            background: 'var(--md-sys-color-surface)'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <strong style={{ fontSize: 11.5 }}>
                {result.ok
                  ? `${result.mode === 'ocr' ? 'OCR Result' : 'Extracted Text'} (${result.pageCount || 1} page${result.pageCount === 1 ? '' : 's'})`
                  : 'Notice'}
              </strong>
              {result.ok && typeof result.averageConfidence === 'number' && result.mode === 'ocr' && (
                <span
                  className="m3-chip"
                  style={{
                    height: 20,
                    fontSize: 10.5,
                    padding: '0 7px',
                    background: result.lowConfidence
                      ? 'var(--md-sys-color-error-container)'
                      : 'var(--md-sys-color-secondary-container)',
                    color: result.lowConfidence
                      ? 'var(--md-sys-color-on-error-container)'
                      : 'var(--md-sys-color-on-secondary-container)'
                  }}
                >
                  {Math.round(result.averageConfidence * 100)}% confidence
                </span>
              )}
            </div>
            {result.ok && result.text && (
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  className="m3-icon-btn"
                  style={{ width: 22, height: 22 }}
                  title="Copy text"
                  onClick={() => {
                    navigator.clipboard.writeText(result.text || '').catch(() => {});
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1500);
                  }}
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                </button>
                <button
                  className="m3-chip"
                  style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                  onClick={handleSaveTextOnly}
                >
                  Save .txt
                </button>
                {onSendToChat && (
                  <button
                    className="m3-chip"
                    style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                    onClick={() => onSendToChat(result.text || '')}
                  >
                    <Send size={10} /> Chat
                  </button>
                )}
              </div>
            )}
          </div>

          {!result.ok && (
            <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-error)' }}>
              {result.error || 'Could not process document.'}
            </div>
          )}

          {result.likelyScanned && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                padding: '5px 8px',
                borderRadius: 8,
                fontSize: 11,
                background: 'var(--md-sys-color-tertiary-container)',
                color: 'var(--md-sys-color-on-tertiary-container)'
              }}
            >
              <AlertTriangle size={12} />
              <span>{result.recommendation || 'This PDF looks scanned. Click Run OCR to extract text.'}</span>
            </div>
          )}

          {result.warnings && result.warnings.length > 0 && (
            <div
              data-testid="ocr-warning-banner"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 6,
                padding: '5px 8px',
                borderRadius: 8,
                fontSize: 11,
                background: 'var(--md-sys-color-error-container)',
                color: 'var(--md-sys-color-on-error-container)'
              }}
            >
              <AlertTriangle size={12} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{result.warnings.join(' ')}</span>
            </div>
          )}

          {result.ok && (
            <pre
              style={{
                margin: 0,
                maxHeight: 160,
                overflow: 'auto',
                padding: 8,
                borderRadius: 6,
                fontSize: 11,
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                fontFamily: 'var(--md-font-mono)',
                background: 'var(--md-sys-color-surface-container-lowest)'
              }}
            >
              {result.text || '(No readable text detected.)'}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
