import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocalVideoPlayer } from './LocalVideoPlayer';
import {
  AlertCircle,
  AlertTriangle,
  Captions,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Cpu,
  Download,
  FileCode2,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  Music,
  Palette,
  Play,
  RefreshCw,
  Scissors,
  Send,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  Volume2,
  Wand2,
  X
} from 'lucide-react';
import type {
  ChatAttachment,
  VideoPresetsAndBrandsResult,
  VideoQaGate,
  VideoQaReport,
  VideoRunOpOptions,
  VideoStudioStatus,
  VoiceProfileMeta,
  VoiceProfilesListResult
} from '../types';

export interface VideoDirectorHandoffPayload {
  prompt: string;
  attachStudio?: boolean;
  attachment?: ChatAttachment | null;
  clipPath?: string;
}

interface VideoStudioViewProps {
  activeProjectDir: string;
  allProjectDirs: string[];
  initialVideoPath?: string;
  activeModelLabel?: string;
  intelligenceMode?: string;
  onOpenModelPicker?: () => void;
  onOpenGoogleDrive?: () => void;
  onAskDirectorInChat: (payload: VideoDirectorHandoffPayload) => void;
  onNotify: (msg: string, kind?: 'success' | 'info' | 'error') => void;
}

interface OpErrorState {
  label: string;
  message: string;
  op?: string;
  options?: VideoRunOpOptions;
}

interface NormalizedGate {
  id: string;
  name: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  detail?: string;
  value?: string;
}

interface ClipMetaSummary {
  resolution?: string;
  fps?: string;
  duration?: string;
  codec?: string;
  lufs?: string;
  audio?: string;
}

function toMediaUrl(filePath: string): string {
  return `gravity-media://local/?path=${encodeURIComponent(filePath)}`;
}

function baseName(filePath: string): string {
  return String(filePath || '').split(/[\\/]/).pop() || '';
}

function fmtSize(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function isOtioPath(filePath: string): boolean {
  const lower = String(filePath || '').toLowerCase();
  return lower.endsWith('.otio') || lower.endsWith('.otio.json');
}

function normalizeGates(report: VideoQaReport | null | undefined): NormalizedGate[] {
  if (!report) return [];
  if (Array.isArray(report.gates) && report.gates.length > 0) {
    return report.gates.map((g: VideoQaGate, idx: number) => {
      const rawStatus = String(g?.status || '').toUpperCase();
      const status: 'PASS' | 'WARN' | 'FAIL' =
        rawStatus === 'FAIL' || rawStatus === 'ERROR'
          ? 'FAIL'
          : rawStatus === 'WARN' || rawStatus === 'WARNING'
            ? 'WARN'
            : 'PASS';
      const label = g?.name || g?.gate || g?.id || `Gate ${idx + 1}`;
      const val =
        g?.value !== undefined && g?.value !== null && g?.value !== ''
          ? typeof g.value === 'object'
            ? JSON.stringify(g.value)
            : String(g.value)
          : undefined;
      return {
        id: g?.id || `${label}-${idx}`,
        name: String(label).replace(/_/g, ' '),
        status,
        detail: g?.detail ? String(g.detail) : undefined,
        value: val
      };
    });
  }
  if (report.checks && typeof report.checks === 'object') {
    return Object.entries(report.checks).map(([k, v]: [string, any]) => {
      const ok = Boolean(typeof v === 'object' ? v?.pass ?? v?.ok : v);
      return {
        id: k,
        name: k.replace(/_/g, ' '),
        status: ok ? 'PASS' : 'FAIL',
        detail: typeof v === 'object' ? String(v?.detail || v?.value || '') : ''
      };
    });
  }
  return [];
}

function extractClipMeta(
  qaReport: VideoQaReport | null | undefined,
  probeData: any,
  attachment?: ChatAttachment | null
): ClipMetaSummary | null {
  const sources = [
    qaReport?.metrics,
    qaReport?.probe,
    qaReport,
    probeData?.probe,
    probeData?.metrics,
    probeData?.metadata,
    probeData
  ].filter((s) => s && typeof s === 'object');

  const pickNum = (...keys: string[]): number | null => {
    for (const src of sources) {
      for (const k of keys) {
        const v = (src as any)[k];
        if (typeof v === 'number' && Number.isFinite(v)) return v;
        if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
      }
    }
    return null;
  };

  const pickStr = (...keys: string[]): string => {
    for (const src of sources) {
      for (const k of keys) {
        const v = (src as any)[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
    }
    return '';
  };

  const width = pickNum('width', 'video_width', 'w') ?? (attachment?.width || null);
  const height = pickNum('height', 'video_height', 'h') ?? (attachment?.height || null);
  const resStr = width && height ? `${Math.round(width)}×${Math.round(height)}` : pickStr('resolution');
  const fpsNum = pickNum('fps', 'frame_rate', 'avg_frame_rate', 'r_frame_rate');
  const durNum = pickNum('durationSec', 'duration_sec', 'duration', 'duration_s') ?? (attachment?.durationSec || null);
  const codec = pickStr('codec', 'video_codec', 'codec_name', 'vcodec');
  const lufsNum = pickNum('integrated_lufs', 'lufs', 'loudness_lufs', 'input_i');
  const meanDbNum = pickNum('mean_volume_db', 'meanVolumeDb', 'mean_volume');

  let lufs = '';
  if (lufsNum !== null) lufs = `${lufsNum.toFixed(1)} LUFS`;
  else if (meanDbNum !== null) lufs = `${meanDbNum.toFixed(1)} dB`;

  const hasAudioVal = sources.find((s: any) => typeof s.has_audio === 'boolean' || typeof s.hasAudio === 'boolean');
  const hasAudio = hasAudioVal
    ? Boolean((hasAudioVal as any).has_audio ?? (hasAudioVal as any).hasAudio)
    : undefined;

  if (!resStr && fpsNum === null && durNum === null && !codec && !lufs && hasAudio === undefined) {
    return null;
  }

  return {
    resolution: resStr || undefined,
    fps: fpsNum !== null && fpsNum > 0 ? `${Number(fpsNum.toFixed(2))} fps` : undefined,
    duration: durNum !== null && durNum > 0 ? `${durNum.toFixed(1)}s` : undefined,
    codec: codec || undefined,
    lufs: lufs || undefined,
    audio: hasAudio === undefined ? undefined : hasAudio ? 'Audio' : 'Silent'
  };
}

function gatePillStyle(status: 'PASS' | 'WARN' | 'FAIL'): React.CSSProperties | undefined {
  if (status === 'WARN') {
    return {
      background: 'var(--ag-status-warn-bg, rgba(227, 116, 0, 0.14))',
      color: 'var(--ag-status-warn-fg, #a15200)',
      border: '1px solid var(--ag-status-warn-border, rgba(227, 116, 0, 0.35))'
    };
  }
  return undefined;
}

export const VideoStudioView: React.FC<VideoStudioViewProps> = ({
  activeProjectDir,
  allProjectDirs,
  initialVideoPath = '',
  activeModelLabel = '',
  intelligenceMode = 'auto',
  onOpenModelPicker,
  onOpenGoogleDrive,
  onAskDirectorInChat,
  onNotify
}) => {
  const [status, setStatus] = useState<VideoStudioStatus | null>(null);
  const [presetsData, setPresetsData] = useState<VideoPresetsAndBrandsResult | null>(null);
  const [assetsData, setAssetsData] = useState<any>({ assets: [], templates: [], skills: [], githubRepos: [] });
  const [outputs, setOutputs] = useState<any[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>(initialVideoPath);
  const [selectedAttachment, setSelectedAttachment] = useState<ChatAttachment | null>(null);
  const [viewMode, setViewMode] = useState<'video' | 'sheet'>('video');
  const [qaResult, setQaResult] = useState<any>(null);
  const [probeResult, setProbeResult] = useState<any>(null);
  const [opError, setOpError] = useState<OpErrorState | null>(null);

  // Studio controls
  const [selectedBrand, setSelectedBrand] = useState<string>('');
  const [selectedQaProfile, setSelectedQaProfile] = useState<string>('');
  const [selectedPreset, setSelectedPreset] = useState<string>('cinematic');
  const [selectedLut, setSelectedLut] = useState<string>('');
  const [selectedMusic, setSelectedMusic] = useState<string>('');
  const [voiceoverPath, setVoiceoverPath] = useState<string>('');
  const [srtPath, setSrtPath] = useState<string>('');

  // Dynamic Remotion controls
  const [selectedComposition, setSelectedComposition] = useState<string>('VerticalReelKinetic');
  const [remotionDuration, setRemotionDuration] = useState<string>('');
  const [remotionPropsText, setRemotionPropsText] = useState<string>('{}');
  const [showRemotionControls, setShowRemotionControls] = useState<boolean>(false);
  const [showMediaTools, setShowMediaTools] = useState<boolean>(false);

  const [directorPrompt, setDirectorPrompt] = useState('');
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [progressText, setProgressText] = useState('');
  const [showEngines, setShowEngines] = useState(false);
  const [assetTab, setAssetTab] = useState<'audio' | 'luts' | 'templates' | 'repos'>('audio');

  // Personal Voice Profile state (per-user / bundle-safe)
  const [voiceData, setVoiceData] = useState<VoiceProfilesListResult | null>(null);
  const [voiceBusy, setVoiceBusy] = useState<string>('');
  const [showEnrollForm, setShowEnrollForm] = useState(false);
  const [enrollName, setEnrollName] = useState('');
  const [enrollDelivery, setEnrollDelivery] = useState('cinematic-baritone');
  const [enrollSamplePath, setEnrollSamplePath] = useState('');
  const [enrollSampleName, setEnrollSampleName] = useState('');
  const [enrollStartSec, setEnrollStartSec] = useState('');
  const [enrollDurationSec, setEnrollDurationSec] = useState('13.5');
  const [previewAudioPath, setPreviewAudioPath] = useState('');
  const [previewAudioProfileId, setPreviewAudioProfileId] = useState('');

  const inspectSeqRef = useRef(0);
  const directorInputRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshAll = async () => {
    try {
      const [st, presetsRes, ast, outList, voicesRes] = await Promise.all([
        window.gravityAPI?.getVideoStudioStatus?.(activeProjectDir),
        window.gravityAPI?.getVideoPresetsAndBrands?.(activeProjectDir).catch(() => null),
        window.gravityAPI?.listVideoAssets?.(activeProjectDir),
        window.gravityAPI?.listVideoOutputs?.(allProjectDirs),
        window.gravityAPI?.listVoiceProfiles?.(activeProjectDir).catch(() => null)
      ]);
      setStatus(st || null);
      if (presetsRes && presetsRes.ok !== false) {
        setPresetsData(presetsRes);
      }
      if (voicesRes && voicesRes.ok !== false) {
        setVoiceData(voicesRes);
      }
      setAssetsData(ast || { assets: [], templates: [], skills: [], githubRepos: [] });
      const list = Array.isArray(outList) ? outList : [];
      setOutputs(list);
      if (!selectedPath && list[0]?.path) setSelectedPath(list[0].path);
    } catch {
      onNotify('Could not load Video Studio status.', 'error');
    }
  };

  useEffect(() => {
    refreshAll();
  }, [activeProjectDir]);

  useEffect(() => {
    if (initialVideoPath) {
      setSelectedPath(initialVideoPath);
      setSelectedAttachment(null);
      setViewMode('video');
    }
  }, [initialVideoPath]);

  useEffect(() => {
    const off = window.gravityAPI?.onEngineEvent?.((evt: any) => {
      if (evt?.type === 'video-job-progress' && evt.jobId === busyJobId) {
        setProgressText(
          evt.message ||
            (typeof evt.percent === 'number' ? `${evt.percent}% · ${evt.stage || 'Rendering'}` : 'Working…')
        );
      }
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, [busyJobId]);

  const selectedOutput = useMemo(
    () => outputs.find((o) => o.path === selectedPath) || null,
    [outputs, selectedPath]
  );

  // Auto-load sibling QA report + probe clip metadata when a clip is selected
  useEffect(() => {
    const seq = ++inspectSeqRef.current;
    if (!selectedPath || isOtioPath(selectedPath)) {
      setQaResult(null);
      setProbeResult(null);
      return;
    }

    let cancelled = false;
    const loadMetadata = async () => {
      let loadedQa: any = null;
      if (window.gravityAPI?.readVideoQaReport) {
        try {
          const res = await window.gravityAPI.readVideoQaReport({
            reportPath: selectedOutput?.qaReportPath || undefined,
            inputPath: selectedPath
          });
          if (!cancelled && seq === inspectSeqRef.current && res?.ok && res.report) {
            loadedQa = res;
            setQaResult(res);
          } else if (!cancelled && seq === inspectSeqRef.current) {
            setQaResult(null);
          }
        } catch {
          if (!cancelled && seq === inspectSeqRef.current) setQaResult(null);
        }
      }

      const hasMetricsAlready = Boolean(
        loadedQa?.report?.metrics || loadedQa?.report?.probe
      );
      if (!hasMetricsAlready && window.gravityAPI?.probeVideo) {
        try {
          const probed = await window.gravityAPI.probeVideo({ inputPath: selectedPath });
          if (!cancelled && seq === inspectSeqRef.current) {
            setProbeResult(probed || null);
          }
        } catch {
          if (!cancelled && seq === inspectSeqRef.current) setProbeResult(null);
        }
      } else if (!cancelled && seq === inspectSeqRef.current) {
        setProbeResult(null);
      }
    };

    void loadMetadata();
    return () => {
      cancelled = true;
    };
  }, [selectedPath, selectedOutput?.qaReportPath]);

  const engines = status?.engines || {};

  const remotionCompositions = useMemo(() => {
    const fromPresets = Array.isArray(presetsData?.remotionCompositions) ? presetsData!.remotionCompositions : [];
    const fromEngines = Array.isArray(engines.remotionCompositions) ? engines.remotionCompositions : [];
    const merged = Array.from(new Set([...fromPresets, ...fromEngines].filter(Boolean)));
    return merged.length > 0
      ? merged
      : ['VerticalReelKinetic', 'BenchmarkDocumentary', 'ThreeProductShowcase'];
  }, [presetsData?.remotionCompositions, engines.remotionCompositions]);

  useEffect(() => {
    if (remotionCompositions.length > 0 && !remotionCompositions.includes(selectedComposition)) {
      setSelectedComposition(remotionCompositions[0]);
    }
  }, [remotionCompositions, selectedComposition]);

  const polishPresets = useMemo(() => {
    const list = Array.isArray(presetsData?.presets) ? presetsData!.presets.filter(Boolean) : [];
    return list.length > 0 ? list : ['cinematic', 'clean', 'punchy', 'noir'];
  }, [presetsData?.presets]);

  const brands = useMemo(
    () => (Array.isArray(presetsData?.brands) ? presetsData!.brands : []),
    [presetsData?.brands]
  );

  const qaProfiles = useMemo(
    () => (Array.isArray(presetsData?.qaProfiles) ? presetsData!.qaProfiles : []),
    [presetsData?.qaProfiles]
  );

  const assets = Array.isArray(assetsData?.assets) ? assetsData.assets : [];
  const audioAssets = useMemo(
    () => assets.filter((a: any) => /audio|music|sfx/i.test(`${a.category || ''} ${a.type || ''} ${a.path || ''}`)),
    [assets]
  );

  const lutAssets = useMemo(() => {
    const fromAssets = assets
      .filter((a: any) => /\.cube$/i.test(a.path || a.file || a.name || ''))
      .map((a: any) => ({
        name: a.name || a.id || baseName(a.path || a.file || ''),
        path: a.absolutePath || a.path || ''
      }));
    const fromPresets = Array.isArray(presetsData?.luts)
      ? presetsData!.luts.map((l) => ({ name: l.name || baseName(l.path), path: l.path }))
      : [];
    const seen = new Set<string>();
    const combined: Array<{ name: string; path: string }> = [];
    for (const item of [...fromPresets, ...fromAssets]) {
      if (!item.path || seen.has(item.path)) continue;
      seen.add(item.path);
      combined.push(item);
    }
    return combined;
  }, [assets, presetsData?.luts]);

  const contactSheetPath = qaResult?.contactSheetPath || selectedOutput?.contactSheetPath || '';

  const qaReport: VideoQaReport | null = qaResult?.report || null;
  const qaGates = useMemo(() => normalizeGates(qaReport), [qaReport]);
  const qaWarnFailGates = useMemo(
    () => qaGates.filter((g) => g.status === 'FAIL' || g.status === 'WARN'),
    [qaGates]
  );
  const qaOverallStatus = useMemo<'PASS' | 'WARN' | 'FAIL' | null>(() => {
    if (!qaReport && qaGates.length === 0) return null;
    const raw = String(qaReport?.overall || qaReport?.verdict || '').toUpperCase();
    if (raw.includes('FAIL')) return 'FAIL';
    if (raw.includes('WARN')) return 'WARN';
    if (raw.includes('PASS')) return 'PASS';
    if (qaGates.some((g) => g.status === 'FAIL')) return 'FAIL';
    if (qaGates.some((g) => g.status === 'WARN')) return 'WARN';
    if (qaReport?.passed === false) return 'FAIL';
    if (qaReport?.passed === true || qaGates.length > 0) return 'PASS';
    return null;
  }, [qaReport, qaGates]);

  const clipMeta = useMemo(
    () =>
      extractClipMeta(
        qaReport,
        probeResult,
        selectedAttachment?.stagedPath === selectedPath ? selectedAttachment : null
      ),
    [qaReport, probeResult, selectedAttachment, selectedPath]
  );

  const parsedRemotionProps = useMemo(() => {
    const trimmed = remotionPropsText.trim();
    if (!trimmed) return { ok: true as const, value: undefined as Record<string, any> | undefined };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true as const, value: parsed as Record<string, any> };
      }
      return { ok: false as const, error: 'Props must be a JSON object' };
    } catch (e: any) {
      return { ok: false as const, error: e?.message || 'Invalid JSON' };
    }
  }, [remotionPropsText]);

  const pickSourceClip = async () => {
    try {
      const res = await window.gravityAPI?.pickVideoClip?.();
      if (!res || res.canceled) return;
      const att = Array.isArray(res.attachments) ? res.attachments[0] : null;
      const stagedPath = att?.stagedPath || '';
      if (res.ok && att && stagedPath) {
        setSelectedPath(stagedPath);
        setSelectedAttachment(att);
        setOpError(null);
        setViewMode('video');
        onNotify(`Loaded ${att.name || baseName(stagedPath)}`, 'info');
      } else if (Array.isArray(res.errors) && res.errors.length > 0) {
        const msg = res.errors.map((e) => `${e.name ? `${e.name}: ` : ''}${e.error}`).join(' · ');
        setOpError({ label: 'Pick Clip', message: msg });
        onNotify(msg, 'error');
      } else {
        onNotify('No video clip was selected.', 'info');
      }
    } catch (err: any) {
      const msg = err?.message || 'Could not pick video clip.';
      setOpError({ label: 'Pick Clip', message: msg });
      onNotify(msg, 'error');
    }
  };

  const handoffToDirector = async (promptText: string) => {
    const cleanPrompt = promptText.trim();
    if (!cleanPrompt) return;
    let stagedAtt: ChatAttachment | null = null;
    if (selectedPath) {
      if (selectedAttachment && selectedAttachment.stagedPath === selectedPath) {
        stagedAtt = selectedAttachment;
      } else if (window.gravityAPI?.stageAttachments) {
        try {
          const stagedRes = await window.gravityAPI.stageAttachments([
            { path: selectedPath, name: baseName(selectedPath) }
          ]);
          if (Array.isArray(stagedRes?.attachments) && stagedRes.attachments[0]) {
            stagedAtt = stagedRes.attachments[0];
            setSelectedAttachment(stagedAtt);
          }
        } catch {
          // App.tsx will still receive clipPath fallback
        }
      }
    }
    onAskDirectorInChat({
      prompt: cleanPrompt,
      attachStudio: true,
      attachment: stagedAtt,
      clipPath: selectedPath || undefined
    });
  };

  const runOp = async (op: string, label: string, options: VideoRunOpOptions = {}) => {
    if (['auto-cut', 'polish', 'reframe', 'gif', 'qa'].includes(op) && !selectedPath) {
      onNotify('Pick a video clip first.', 'info');
      return;
    }
    const mergedOptions: VideoRunOpOptions = {
      ...(selectedBrand ? { brand: selectedBrand } : {}),
      ...(selectedQaProfile ? { profile: selectedQaProfile } : {}),
      ...(selectedLut && ['auto-cut', 'polish'].includes(op) ? { lutPath: selectedLut } : {}),
      ...options
    };
    const jobId = `vs-${Date.now()}`;
    setBusyJobId(jobId);
    setProgressText(`Starting ${label}…`);
    setOpError(null);
    try {
      let res: any;
      if (op === 'qa' && window.gravityAPI?.runVideoQa) {
        res = await window.gravityAPI.runVideoQa({
          inputPath: selectedPath,
          profile: mergedOptions.profile || undefined
        });
      } else {
        res = await window.gravityAPI?.runVideoOp?.({
          op,
          inputPath: selectedPath,
          projectDir: engines.studioDir || activeProjectDir,
          options: mergedOptions,
          jobId
        });
      }

      if (res?.cancelled) {
        onNotify(`${label} cancelled.`, 'info');
      } else if (res?.ok) {
        setOpError(null);
        if (res.outputPath) {
          setSelectedPath(res.outputPath);
          setSelectedAttachment(null);
          setViewMode('video');
        }
        if (res.qa?.report || res.report) {
          setQaResult(res.qa || res);
        }
        onNotify(`${label} finished cleanly.`, 'success');
        refreshAll();
      } else {
        const msg = res?.error || `${label} failed.`;
        setOpError({ label, message: msg, op, options: mergedOptions });
        onNotify(msg, 'error');
      }
    } catch (err: any) {
      const msg = err?.message || `${label} failed.`;
      setOpError({ label, message: msg, op, options: mergedOptions });
      onNotify(msg, 'error');
    } finally {
      setBusyJobId(null);
      setProgressText('');
    }
  };

  const handleExportOtio = async () => {
    if (!selectedPath) {
      onNotify('Pick a video clip first.', 'info');
      return;
    }
    if (!window.gravityAPI?.exportVideoOtio) {
      onNotify('OTIO export API is unavailable.', 'error');
      return;
    }
    const jobId = `vs-otio-${Date.now()}`;
    setBusyJobId(jobId);
    setProgressText('Exporting OpenTimelineIO (.otio)…');
    setOpError(null);
    try {
      const res = await window.gravityAPI.exportVideoOtio({
        inputPath: selectedPath,
        projectDir: engines.studioDir || activeProjectDir
      });
      if (res?.ok && res.outputPath) {
        onNotify(`Exported OTIO: ${baseName(res.outputPath)}`, 'success');
        refreshAll();
      } else {
        const msg = res?.error || 'OTIO export failed.';
        setOpError({ label: 'Export OTIO', message: msg });
        onNotify(msg, 'error');
      }
    } catch (err: any) {
      const msg = err?.message || 'OTIO export failed.';
      setOpError({ label: 'Export OTIO', message: msg });
      onNotify(msg, 'error');
    } finally {
      setBusyJobId(null);
      setProgressText('');
    }
  };

  const handleRenderCustomRemotion = () => {
    if (!parsedRemotionProps.ok) {
      onNotify(`Props JSON error: ${parsedRemotionProps.error}`, 'error');
      return;
    }
    const durNum = remotionDuration.trim() ? Number(remotionDuration) : undefined;
    const opts: VideoRunOpOptions = {
      composition: selectedComposition,
      ...(parsedRemotionProps.value && Object.keys(parsedRemotionProps.value).length > 0
        ? { props: parsedRemotionProps.value }
        : {}),
      ...(durNum && Number.isFinite(durNum) && durNum > 0 ? { durationSec: durNum } : {}),
      ...(selectedMusic ? { musicPath: selectedMusic } : {})
    };
    void runOp('remotion-render', `Remotion · ${selectedComposition}`, opts);
  };

  const handleTemplateSelect = async (tpl: any, action: 'prompt' | 'run') => {
    const name = tpl?.name || baseName(tpl?.path || '');
    const ext = String(tpl?.ext || '').toLowerCase();
    if (action === 'prompt') {
      const prompt = `Use the studio template "${name}" (${tpl?.path || name}) to produce a polished video${
        selectedBrand ? ` with brand kit "${selectedBrand}"` : ''
      }${selectedQaProfile ? ` targeting QA profile "${selectedQaProfile}"` : ''}.`;
      setDirectorPrompt(prompt);
      directorInputRef.current?.focus();
      onNotify(`Loaded template "${name}" into AI Director prompt.`, 'info');
      return;
    }

    if (ext === '.py' && /manim/i.test(name)) {
      await runOp('manim-scene', `Manim · ${name}`);
      return;
    }

    if (ext === '.json' && tpl?.path && window.gravityAPI?.readFile) {
      try {
        const fileRes = await window.gravityAPI.readFile(tpl.path);
        const content = typeof fileRes === 'string' ? fileRes : fileRes?.content || '';
        if (content) {
          JSON.parse(content);
          setRemotionPropsText(content);
          setShowRemotionControls(true);
          onNotify(`Loaded JSON props from ${name} into Remotion composer.`, 'success');
          return;
        }
      } catch {
        // Fallback to prompt if not readable/parseable JSON
      }
    }

    setDirectorPrompt(`Produce a video using template "${name}" (${tpl?.path || name}).`);
    directorInputRef.current?.focus();
    onNotify(`Loaded "${name}" into AI Director composer.`, 'info');
  };

  const voiceProfiles: VoiceProfileMeta[] = Array.isArray(voiceData?.profiles) ? voiceData!.profiles! : [];
  const activeVoiceProfile: VoiceProfileMeta | null =
    voiceProfiles.find((p) => p.isDefault) ||
    engines.activeVoiceProfile ||
    voiceProfiles[0] ||
    null;
  const voiceModelReady = Boolean(voiceData?.modelReady ?? engines.hasPersonalVoiceModel);

  const handleDownloadVoiceModel = async () => {
    if (!window.gravityAPI?.downloadVoiceCloneModel) return;
    setVoiceBusy('download');
    try {
      const res = await window.gravityAPI.downloadVoiceCloneModel({ dtype: 'q4', projectDir: activeProjectDir });
      if (res?.ok) {
        onNotify(`Personal voice model ready (${res.totalSizeMb || 690} MB).`, 'success');
        await refreshAll();
      } else {
        onNotify(res?.error || 'Could not download voice model.', 'error');
      }
    } catch (err: any) {
      onNotify(err?.message || 'Voice model download failed.', 'error');
    } finally {
      setVoiceBusy('');
    }
  };

  const handlePickVoiceSample = async () => {
    try {
      const res = await window.gravityAPI?.pickVoiceSample?.();
      if (!res || res.canceled) return;
      if (res.ok && res.path) {
        setEnrollSamplePath(res.path);
        setEnrollSampleName(res.name || baseName(res.path));
      } else {
        onNotify(res?.error || 'Could not pick recording.', 'error');
      }
    } catch (err: any) {
      onNotify(err?.message || 'Could not pick recording.', 'error');
    }
  };

  const handleEnrollVoice = async () => {
    if (!window.gravityAPI?.enrollVoiceProfile) return;
    if (!enrollName.trim()) {
      onNotify('Enter a display name for your voice profile.', 'info');
      return;
    }
    if (!enrollSamplePath) {
      onNotify('Pick a clean voice recording (audio or video) first.', 'info');
      return;
    }
    setVoiceBusy('enroll');
    try {
      const startVal = enrollStartSec.trim() ? Number(enrollStartSec) : null;
      const durVal = enrollDurationSec.trim() ? Number(enrollDurationSec) : 13.5;
      const res = await window.gravityAPI.enrollVoiceProfile({
        name: enrollName.trim(),
        inputPath: enrollSamplePath,
        start: startVal !== null && Number.isFinite(startVal) ? startVal : null,
        duration: Number.isFinite(durVal) ? durVal : 13.5,
        delivery: enrollDelivery,
        setDefault: true,
        projectDir: activeProjectDir
      });
      if (res?.ok) {
        onNotify(`Enrolled "${enrollName.trim()}" as active personal voice.`, 'success');
        setEnrollName('');
        setEnrollSamplePath('');
        setEnrollSampleName('');
        setEnrollStartSec('');
        setShowEnrollForm(false);
        await refreshAll();
      } else {
        onNotify(res?.error || 'Voice enrollment failed.', 'error');
      }
    } catch (err: any) {
      onNotify(err?.message || 'Voice enrollment failed.', 'error');
    } finally {
      setVoiceBusy('');
    }
  };

  const handleSetDefaultVoice = async (id: string) => {
    if (!window.gravityAPI?.setDefaultVoiceProfile) return;
    setVoiceBusy(`default:${id}`);
    try {
      const res = await window.gravityAPI.setDefaultVoiceProfile({ id, projectDir: activeProjectDir });
      if (res?.ok) {
        onNotify(`Set "${id}" as default personal voice.`, 'success');
        await refreshAll();
      } else {
        onNotify(res?.error || 'Could not update default voice.', 'error');
      }
    } finally {
      setVoiceBusy('');
    }
  };

  const handleDeleteVoice = async (profile: VoiceProfileMeta) => {
    if (!window.gravityAPI?.deleteVoiceProfile) return;
    setVoiceBusy(`delete:${profile.id}`);
    try {
      const res = await window.gravityAPI.deleteVoiceProfile({ id: profile.id, projectDir: activeProjectDir });
      if (res?.ok) {
        if (previewAudioProfileId === profile.id) {
          setPreviewAudioPath('');
          setPreviewAudioProfileId('');
        }
        onNotify(`Deleted voice profile "${profile.name}".`, 'info');
        await refreshAll();
      } else {
        onNotify(res?.error || 'Could not delete voice profile.', 'error');
      }
    } finally {
      setVoiceBusy('');
    }
  };

  const handlePreviewVoice = async (profile: VoiceProfileMeta) => {
    if (!window.gravityAPI?.previewVoiceProfile) return;
    setVoiceBusy(`preview:${profile.id}`);
    try {
      const res = await window.gravityAPI.previewVoiceProfile({
        id: profile.id,
        delivery: profile.delivery || 'cinematic-baritone',
        projectDir: activeProjectDir
      });
      if (res?.ok && res.outputPath) {
        setPreviewAudioPath(res.outputPath);
        setPreviewAudioProfileId(profile.id);
        onNotify(`Generated sample for "${profile.name}".`, 'success');
      } else {
        onNotify(res?.error || 'Could not generate preview sample.', 'error');
      }
    } catch (err: any) {
      onNotify(err?.message || 'Preview generation failed.', 'error');
    } finally {
      setVoiceBusy('');
    }
  };

  const engineBadges = [
    { name: 'FFmpeg', ready: Boolean(engines.ffmpeg) },
    { name: 'NVENC', ready: Boolean(status?.nvencAvailable) },
    { name: 'Remotion', ready: Boolean(engines.remotionBin) },
    { name: 'Three.js', ready: Boolean(engines.hasThreeJs) },
    { name: 'Blender', ready: Boolean(engines.blender) },
    { name: 'Manim', ready: Boolean(engines.manim) },
    { name: 'HyperFrames', ready: Boolean(engines.hasHyperFramesStudio || engines.hasHyperFrames) },
    { name: 'OTIO', ready: Boolean(engines.opentimelineio) },
    {
      name: activeVoiceProfile ? `Personal Voice: ${activeVoiceProfile.name}` : 'Personal Voice',
      ready: Boolean(voiceModelReady && activeVoiceProfile)
    },
    { name: 'Kokoro TTS', ready: Boolean(engines.hasKokoro) },
    { name: 'Whisper', ready: Boolean(engines.hasFasterWhisper) },
    { name: 'libvmaf', ready: Boolean(engines.hasLibvmaf) },
    { name: 'Rembg', ready: Boolean(engines.hasRembg) },
    { name: 'DepthAnything', ready: Boolean(engines.hasDepthAnything) },
    { name: 'Brands', ready: Boolean(engines.hasBrands || brands.length > 0) },
    { name: 'QA Profiles', ready: Boolean(engines.hasQaProfiles || qaProfiles.length > 0) },
    { name: `${engines.videoSkillsCount || 0} Skills`, ready: (engines.videoSkillsCount || 0) > 0 }
  ];

  const modeLabel =
    intelligenceMode === 'council'
      ? 'Max Team'
      : intelligenceMode === 'orchestrated'
        ? 'Plan & Build'
        : intelligenceMode === 'fast'
          ? 'Fast'
          : 'Auto';

  return (
    <main
      data-testid="video-studio-view"
      className="center-stage"
      style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}
    >
      {/* Clean Header Bar */}
      <header
        className="ag-titlebar-drag ag-view-topbar"
        style={{
          height: 'var(--ag-topbar-height)',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 18px',
          background: 'var(--md-sys-color-surface-container-lowest)',
          borderBottom: '1px solid var(--md-sys-color-outline-variant)',
          gap: 12
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <Clapperboard size={18} color="var(--md-sys-color-primary)" style={{ flexShrink: 0 }} />
          <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            <span style={{ fontFamily: 'var(--md-font-display)', fontWeight: 700, fontSize: 15 }}>
              Video Production Studio
            </span>
            <span style={{ marginLeft: 8, fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              One-click editing, 3D renders, reels &amp; profile QA
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {(activeModelLabel || intelligenceMode) && (
            <button
              type="button"
              className="m3-chip"
              style={{ height: 28, fontSize: 11, padding: '0 10px', gap: 5 }}
              title="Current AI Director model & orchestration mode"
              onClick={() => onOpenModelPicker?.()}
            >
              <Sparkles size={11} />
              <span style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {activeModelLabel || 'Auto Model'}
              </span>
              <span style={{ opacity: 0.65 }}>· {modeLabel}</span>
            </button>
          )}
          {onOpenGoogleDrive && (
            <button
              type="button"
              className="m3-btn m3-btn-outlined"
              data-testid="video-studio-drive-btn"
              style={{ height: 30, fontSize: 11.5 }}
              title="Connect Google Drive for Colab Cloud GPU renders & video backups"
              onClick={onOpenGoogleDrive}
            >
              <Upload size={12} />
              Drive &amp; Colab
            </button>
          )}
          <button
            type="button"
            className="m3-btn m3-btn-outlined"
            style={{ height: 30, fontSize: 11.5 }}
            onClick={() => setShowEngines((v) => !v)}
          >
            <Sparkles size={12} />
            {engineBadges.filter((e) => e.ready).length}/{engineBadges.length} Engines
          </button>
          <button
            type="button"
            className="m3-icon-btn"
            style={{ width: 30, height: 30 }}
            title="Refresh Studio"
            onClick={refreshAll}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </header>

      {showEngines && (
        <div
          style={{
            padding: '8px 18px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            background: 'var(--md-sys-color-surface-container-low)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6
          }}
        >
          {engineBadges.map((b) => (
            <span key={b.name} className={`ag-stage-check-pill ${b.ready ? 'ok' : 'fail'}`}>
              {b.ready ? '●' : '○'} {b.name}
            </span>
          ))}
        </div>
      )}

      {/* 3-Zone Studio Body */}
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: '252px 1fr 276px', overflow: 'hidden' }}>
        {/* Left Rail — Brand/QA Controls, Create & Edit Recipes */}
        <aside
          style={{
            borderRight: '1px solid var(--md-sys-color-outline-variant)',
            padding: 12,
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 12
          }}
        >
          {/* Compact Brand Kit & QA Profile Selector */}
          <div className="m3-card" style={{ padding: 9, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, opacity: 0.68 }}>
              Brand &amp; QA Profile
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}>
                <span style={{ opacity: 0.72 }}>Brand Kit</span>
                <select
                  className="m3-input"
                  style={{ height: 26, fontSize: 11, padding: '0 6px' }}
                  value={selectedBrand}
                  onChange={(e) => setSelectedBrand(e.target.value)}
                >
                  <option value="">None</option>
                  {brands.map((b) => (
                    <option key={b.slug} value={b.slug}>
                      {b.name || b.slug}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}>
                <span style={{ opacity: 0.72 }}>QA Profile</span>
                <select
                  className="m3-input"
                  style={{ height: 26, fontSize: 11, padding: '0 6px' }}
                  value={selectedQaProfile}
                  onChange={(e) => setSelectedQaProfile(e.target.value)}
                  title={qaProfiles.find((p) => p.name === selectedQaProfile)?.description || 'Default QA profile'}
                >
                  <option value="">Default</option>
                  {qaProfiles.map((p) => (
                    <option key={p.name} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* Create New Video */}
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, opacity: 0.65, marginBottom: 6 }}>
              Create New Video
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {[
                {
                  label: '9:16 Vertical Reel',
                  sub: 'Remotion + GSAP',
                  onClick: () =>
                    runOp('remotion-render', '9:16 Reel', {
                      composition: 'VerticalReelKinetic',
                      musicPath: selectedMusic || 'resources/audio/music/upbeat-modern.wav'
                    })
                },
                {
                  label: 'Documentary Explainer',
                  sub: 'Benchmark 16:9',
                  onClick: () =>
                    runOp('remotion-render', 'Documentary', {
                      composition: 'BenchmarkDocumentary',
                      musicPath: selectedMusic || 'resources/audio/music/documentary-pulse.wav'
                    })
                },
                {
                  label: '3D WebGL Showcase',
                  sub: 'Three.js + Remotion',
                  onClick: () =>
                    runOp('remotion-render', '3D WebGL Showcase', {
                      composition: 'ThreeProductShowcase',
                      musicPath: selectedMusic || 'resources/audio/music/cinematic-swell.wav'
                    })
                },
                {
                  label: '3D Product Turntable',
                  sub: 'Blender 5.3',
                  onClick: () => runOp('blender-turntable', 'Blender Turntable')
                },
                {
                  label: 'Animated Data Chart',
                  sub: 'Manim Vector',
                  onClick: () => runOp('manim-scene', 'Manim Scene')
                }
              ].map((rec) => (
                <button
                  key={rec.label}
                  type="button"
                  className="m3-card"
                  disabled={Boolean(busyJobId)}
                  onClick={rec.onClick}
                  style={{
                    padding: '7px 10px',
                    textAlign: 'left',
                    cursor: busyJobId ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 1
                  }}
                >
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{rec.label}</span>
                  <span style={{ fontSize: 10.5, color: 'var(--md-sys-color-on-surface-variant)' }}>{rec.sub}</span>
                </button>
              ))}
            </div>

            {/* Collapsible Custom Remotion Composition Controls */}
            <div className="m3-card" style={{ marginTop: 6, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setShowRemotionControls((v) => !v)}
                style={{
                  width: '100%',
                  padding: '7px 9px',
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  fontSize: 11.5,
                  fontWeight: 600
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Layers size={12} /> Custom Composition
                </span>
                {showRemotionControls ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              {showRemotionControls && (
                <div
                  style={{
                    padding: '0 9px 9px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    borderTop: '1px solid var(--md-sys-color-outline-variant)',
                    paddingTop: 7
                  }}
                >
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}>
                    <span style={{ opacity: 0.72 }}>Composition ({remotionCompositions.length})</span>
                    <select
                      className="m3-input"
                      style={{ height: 26, fontSize: 11, padding: '0 6px' }}
                      value={selectedComposition}
                      onChange={(e) => setSelectedComposition(e.target.value)}
                    >
                      {remotionCompositions.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}>
                    <span style={{ opacity: 0.72 }}>Duration (sec, optional)</span>
                    <input
                      type="number"
                      min={1}
                      max={600}
                      className="m3-input"
                      style={{ height: 26, fontSize: 11, padding: '0 7px' }}
                      placeholder="Auto"
                      value={remotionDuration}
                      onChange={(e) => setRemotionDuration(e.target.value)}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}>
                    <span style={{ opacity: 0.72, display: 'flex', justifyContent: 'space-between' }}>
                      <span>Props JSON</span>
                      {!parsedRemotionProps.ok && (
                        <span style={{ color: 'var(--md-sys-color-error)' }}>Invalid JSON</span>
                      )}
                    </span>
                    <textarea
                      className="m3-textarea"
                      rows={3}
                      style={{ fontSize: 10.5, fontFamily: 'var(--md-font-mono)', padding: 6 }}
                      value={remotionPropsText}
                      onChange={(e) => setRemotionPropsText(e.target.value)}
                      placeholder='{"title": "Launch Reel"}'
                    />
                  </label>
                  <button
                    type="button"
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 28, fontSize: 11.5 }}
                    disabled={Boolean(busyJobId) || !parsedRemotionProps.ok}
                    onClick={handleRenderCustomRemotion}
                  >
                    <Play size={11} /> Render Composition
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Edit Selected Clip */}
          <div>
            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4, opacity: 0.65, marginBottom: 6 }}>
              Edit Selected Clip
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              {[
                { label: 'Auto-Cut Dead Air', Icon: Scissors, onClick: () => runOp('auto-cut', 'Auto-Cut & Polish') },
                {
                  label: `Polish (${selectedPreset})`,
                  Icon: Wand2,
                  onClick: () => runOp('polish', `Polish (${selectedPreset})`, { preset: selectedPreset })
                },
                {
                  label: 'Reframe to 9:16',
                  Icon: Film,
                  onClick: () => runOp('reframe', 'Reframe 9:16', { aspect: '9:16', mode: 'blur' })
                },
                { label: 'Export GIF', Icon: ImageIcon, onClick: () => runOp('gif', 'Export GIF') },
                { label: 'Export OTIO', Icon: FileCode2, onClick: handleExportOtio },
                { label: 'Run QA Check', Icon: ShieldCheck, onClick: () => runOp('qa', 'QA Check') }
              ].map(({ label, Icon, onClick }) => (
                <button
                  key={label}
                  type="button"
                  className="m3-btn m3-btn-outlined"
                  disabled={Boolean(busyJobId) || !selectedPath}
                  onClick={onClick}
                  style={{ height: 30, fontSize: 11.5, justifyContent: 'flex-start', gap: 7 }}
                >
                  <Icon size={13} />
                  {label}
                </button>
              ))}
            </div>

            {/* Collapsible LUT, Audio & Captions Quick Actions */}
            <div className="m3-card" style={{ marginTop: 6, overflow: 'hidden' }}>
              <button
                type="button"
                onClick={() => setShowMediaTools((v) => !v)}
                style={{
                  width: '100%',
                  padding: '7px 9px',
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  fontSize: 11.5,
                  fontWeight: 600
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <Sliders size={12} /> LUT, Audio &amp; Captions
                </span>
                {showMediaTools ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              {showMediaTools && (
                <div
                  style={{
                    padding: '7px 9px 9px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 7,
                    borderTop: '1px solid var(--md-sys-color-outline-variant)'
                  }}
                >
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10.5 }}>
                    <span style={{ opacity: 0.72 }}>Look Preset</span>
                    <select
                      className="m3-input"
                      style={{ height: 25, fontSize: 11, padding: '0 6px' }}
                      value={selectedPreset}
                      onChange={(e) => setSelectedPreset(e.target.value)}
                    >
                      {polishPresets.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10.5, opacity: 0.72 }}>3D LUT (.cube)</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <select
                        className="m3-input"
                        style={{ height: 25, fontSize: 11, padding: '0 6px', flex: 1, minWidth: 0 }}
                        value={selectedLut}
                        onChange={(e) => setSelectedLut(e.target.value)}
                      >
                        <option value="">None</option>
                        {lutAssets.map((l) => (
                          <option key={l.path} value={l.path}>
                            {l.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="m3-btn m3-btn-tonal"
                        style={{ height: 25, padding: '0 8px', fontSize: 10.5 }}
                        disabled={Boolean(busyJobId) || !selectedPath || !selectedLut}
                        onClick={() => runOp('polish', 'Apply LUT', { preset: selectedPreset, lutPath: selectedLut })}
                      >
                        Apply
                      </button>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10.5, opacity: 0.72 }}>Audio / Music &amp; Voiceover</span>
                    <select
                      className="m3-input"
                      style={{ height: 25, fontSize: 11, padding: '0 6px' }}
                      value={selectedMusic}
                      onChange={(e) => setSelectedMusic(e.target.value)}
                    >
                      <option value="">No music bed</option>
                      {audioAssets.map((a: any, idx: number) => {
                        const val = a.absolutePath || a.path || '';
                        const label = a.name || a.id || baseName(val);
                        return (
                          <option key={`${val}-${idx}`} value={val}>
                            {label}
                          </option>
                        );
                      })}
                    </select>
                    <input
                      className="m3-input"
                      style={{ height: 25, fontSize: 10.5, padding: '0 7px' }}
                      placeholder="Voiceover path (optional .wav/.mp3)"
                      value={voiceoverPath}
                      onChange={(e) => setVoiceoverPath(e.target.value)}
                    />
                    <button
                      type="button"
                      className="m3-btn m3-btn-tonal"
                      style={{ height: 25, fontSize: 10.5 }}
                      disabled={Boolean(busyJobId) || !selectedPath || (!selectedMusic && !voiceoverPath.trim())}
                      onClick={() =>
                        runOp('polish', 'Mix Audio', {
                          preset: selectedPreset,
                          ...(selectedMusic ? { musicPath: selectedMusic } : {}),
                          ...(voiceoverPath.trim() ? { voiceoverPath: voiceoverPath.trim() } : {})
                        })
                      }
                    >
                      <Music size={11} /> Mix Audio onto Clip
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 10.5, opacity: 0.72 }}>Captions (.srt)</span>
                    <div style={{ display: 'flex', gap: 4 }}>
                      <input
                        className="m3-input"
                        style={{ height: 25, fontSize: 10.5, padding: '0 7px', flex: 1, minWidth: 0 }}
                        placeholder="Path to .srt file"
                        value={srtPath}
                        onChange={(e) => setSrtPath(e.target.value)}
                      />
                      <button
                        type="button"
                        className="m3-btn m3-btn-tonal"
                        style={{ height: 25, padding: '0 8px', fontSize: 10.5 }}
                        disabled={Boolean(busyJobId) || !selectedPath || !srtPath.trim()}
                        onClick={() =>
                          runOp('polish', 'Burn Captions', {
                            preset: selectedPreset,
                            srtPath: srtPath.trim()
                          })
                        }
                      >
                        <Captions size={11} /> Burn
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </aside>

        {/* Center Stage — Live Preview, Metadata Strip, Error Recovery & QA Scorecard */}
        <section style={{ padding: 16, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 11 }}>
          {busyJobId && (
            <div className="m3-card" style={{ padding: '9px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                <Loader2 size={14} className="spin" />
                <span>{progressText || 'Rendering video…'}</span>
              </div>
              <button
                type="button"
                className="m3-btn m3-btn-outlined"
                style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                onClick={() => window.gravityAPI?.cancelVideoJob?.(busyJobId)}
              >
                <Square size={11} /> Cancel
              </button>
            </div>
          )}

          {/* Persistent Inline Error Card */}
          {opError && (
            <div
              data-testid="video-studio-error-card"
              className="m3-card"
              style={{
                padding: '10px 12px',
                border: '1px solid var(--ag-status-err-border, rgba(179, 38, 30, 0.35))',
                background: 'var(--ag-status-err-bg, rgba(179, 38, 30, 0.1))',
                display: 'flex',
                flexDirection: 'column',
                gap: 7
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12, minWidth: 0 }}>
                  <AlertCircle size={15} color="var(--ag-status-err-fg, var(--md-sys-color-error))" style={{ marginTop: 1, flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 650, color: 'var(--ag-status-err-fg, var(--md-sys-color-error))' }}>
                      {opError.label} failed
                    </div>
                    <div style={{ fontSize: 11.5, marginTop: 2, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
                      {opError.message}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  className="m3-icon-btn"
                  style={{ width: 22, height: 22, flexShrink: 0 }}
                  title="Dismiss error"
                  onClick={() => setOpError(null)}
                >
                  <X size={12} />
                </button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {opError.op && (
                  <button
                    type="button"
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                    disabled={Boolean(busyJobId)}
                    onClick={() =>
                      runOp(opError.op!, `${opError.label} (CPU)`, {
                        ...(opError.options || {}),
                        cpu: true
                      })
                    }
                  >
                    <Cpu size={12} /> Retry CPU
                  </button>
                )}
                <button
                  type="button"
                  className="m3-btn m3-btn-filled"
                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                  onClick={() => {
                    const diagnosticPrompt = [
                      `Fix this Video Studio error from "${opError.label}":`,
                      opError.op ? `- Operation: ${opError.op}` : '',
                      selectedPath ? `- Clip: ${selectedPath}` : '',
                      opError.options && Object.keys(opError.options).length > 0
                        ? `- Options: ${JSON.stringify(opError.options)}`
                        : '',
                      `- Error:\n\`\`\`\n${opError.message.slice(0, 2000)}\n\`\`\``
                    ]
                      .filter(Boolean)
                      .join('\n');
                    void handoffToDirector(diagnosticPrompt);
                  }}
                >
                  <Send size={11} /> Send Error to AI Director
                </button>
              </div>
            </div>
          )}

          {/* Top Action Toolbar */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="m3-btn m3-btn-filled"
                style={{ height: 30, fontSize: 12 }}
                onClick={pickSourceClip}
              >
                <Upload size={13} /> Pick Clip
              </button>
              {contactSheetPath && (
                <>
                  <button
                    type="button"
                    className={`m3-chip ${viewMode === 'video' ? 'active' : ''}`}
                    onClick={() => setViewMode('video')}
                  >
                    Video Player
                  </button>
                  <button
                    type="button"
                    className={`m3-chip ${viewMode === 'sheet' ? 'active' : ''}`}
                    onClick={() => setViewMode('sheet')}
                  >
                    Contact Sheet
                  </button>
                </>
              )}
            </div>
            {selectedPath && (
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button
                  type="button"
                  className="m3-btn m3-btn-outlined"
                  style={{ height: 28, fontSize: 11.5, padding: '0 9px' }}
                  disabled={Boolean(busyJobId)}
                  onClick={handleExportOtio}
                >
                  <FileCode2 size={12} /> Export OTIO
                </button>
                <button
                  type="button"
                  className="m3-btn m3-btn-text"
                  style={{ height: 28, fontSize: 11.5 }}
                  onClick={() => window.gravityAPI?.revealFile?.(selectedPath)}
                >
                  <FolderOpen size={12} /> Show in Folder
                </button>
              </div>
            )}
          </div>

          {/* Media Player / Preview Stage */}
          <div
            className="m3-card"
            style={{
              minHeight: 260,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: selectedPath && !isOtioPath(selectedPath) ? '#090D16' : 'var(--md-sys-color-surface-container-low)',
              overflow: 'hidden',
              padding: selectedPath && !isOtioPath(selectedPath) ? 0 : 24
            }}
          >
            {!selectedPath ? (
              <div style={{ textAlign: 'center', color: 'var(--md-sys-color-on-surface-variant)' }}>
                <Film size={32} style={{ opacity: 0.45, marginBottom: 8 }} />
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>Select a video or choose a recipe</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>
                  Pick any clip from your PC or render a new Reel, Documentary, 3D Spin, or Chart in 1 click.
                </div>
              </div>
            ) : isOtioPath(selectedPath) ? (
              <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                <Clapperboard size={30} color="var(--md-sys-color-primary)" />
                <div style={{ fontSize: 13.5, fontWeight: 650 }}>{baseName(selectedPath)}</div>
                <div style={{ fontSize: 11.5, opacity: 0.72, maxWidth: 420, wordBreak: 'break-all' }}>
                  OpenTimelineIO interchange timeline — open in DaVinci Resolve, Premiere, or inspect in folder.
                </div>
              </div>
            ) : viewMode === 'sheet' && contactSheetPath ? (
              <img src={toMediaUrl(contactSheetPath)} alt="Contact Sheet" style={{ width: '100%', maxHeight: 420, objectFit: 'contain' }} />
            ) : selectedPath.toLowerCase().endsWith('.gif') ? (
              <img src={toMediaUrl(selectedPath)} alt="GIF preview" style={{ maxWidth: '100%', maxHeight: 420 }} />
            ) : (
              <LocalVideoPlayer
                src={toMediaUrl(selectedPath)}
                filePath={selectedPath}
                maxHeight={420}
                showTransportBar
              />
            )}
          </div>

          {/* Clip Metadata Strip */}
          {selectedPath && (
            <div
              data-testid="video-metadata-strip"
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 6,
                padding: '6px 10px',
                borderRadius: 8,
                background: 'var(--md-sys-color-surface-container-low)',
                border: '1px solid var(--md-sys-color-outline-variant)',
                fontSize: 11
              }}
            >
              <strong style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={selectedPath}>
                {baseName(selectedPath)}
              </strong>
              {clipMeta?.resolution && <span className="ag-stage-mini-pill">{clipMeta.resolution}</span>}
              {clipMeta?.fps && <span className="ag-stage-mini-pill">{clipMeta.fps}</span>}
              {clipMeta?.duration && <span className="ag-stage-mini-pill">{clipMeta.duration}</span>}
              {clipMeta?.codec && <span className="ag-stage-mini-pill">{clipMeta.codec}</span>}
              {clipMeta?.lufs && <span className="ag-stage-mini-pill">{clipMeta.lufs}</span>}
              {clipMeta?.audio && <span className="ag-stage-mini-pill">{clipMeta.audio}</span>}
              {!clipMeta && !isOtioPath(selectedPath) && (
                <span style={{ opacity: 0.65 }}>Run QA or probe to inspect technical metadata</span>
              )}
            </div>
          )}

          {/* QA Scorecard (renders report.gates array with PASS / WARN / FAIL badges) */}
          {qaGates.length > 0 && (
            <div data-testid="video-qa-scorecard" className="m3-card" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ fontSize: 12.5, fontWeight: 650, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {qaOverallStatus === 'FAIL' ? (
                    <AlertCircle size={14} color="var(--ag-status-err-fg, var(--md-sys-color-error))" />
                  ) : qaOverallStatus === 'WARN' ? (
                    <AlertTriangle size={14} color="var(--ag-status-warn-fg, #a15200)" />
                  ) : (
                    <CheckCircle2 size={14} color="var(--md-sys-color-tertiary)" />
                  )}
                  <span>Quality Scorecard</span>
                  {qaOverallStatus && (
                    <span
                      className={`ag-stage-check-pill ${qaOverallStatus === 'PASS' ? 'ok' : qaOverallStatus === 'FAIL' ? 'fail' : ''}`}
                      style={gatePillStyle(qaOverallStatus)}
                    >
                      {qaOverallStatus}
                    </span>
                  )}
                  {qaReport?.profile && <span className="ag-stage-mini-pill">{qaReport.profile}</span>}
                </div>
                <span style={{ fontSize: 11, opacity: 0.7 }}>
                  {qaGates.filter((g) => g.status === 'PASS').length}/{qaGates.length} passed
                </span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {qaGates.map((g) => (
                  <span
                    key={g.id}
                    className={`ag-stage-check-pill ${g.status === 'PASS' ? 'ok' : g.status === 'FAIL' ? 'fail' : ''}`}
                    style={gatePillStyle(g.status)}
                    title={[g.detail, g.value ? `Value: ${g.value}` : ''].filter(Boolean).join(' · ')}
                  >
                    {g.status} {g.name}
                    {g.value ? ` (${g.value})` : ''}
                  </span>
                ))}
              </div>
              {qaWarnFailGates.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 11.5, marginTop: 2 }}>
                  {qaWarnFailGates.map((g) => (
                    <div
                      key={`detail-${g.id}`}
                      style={{
                        color:
                          g.status === 'FAIL'
                            ? 'var(--ag-status-err-fg, var(--md-sys-color-error))'
                            : 'var(--ag-status-warn-fg, #a15200)'
                      }}
                    >
                      <strong>
                        [{g.status}] {g.name}:
                      </strong>{' '}
                      {g.detail || g.value || 'Attention required'}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Recent Renders Gallery */}
          <div>
            <div style={{ fontSize: 12, fontWeight: 650, marginBottom: 6 }}>
              Recent Renders &amp; Outputs ({outputs.length})
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))', gap: 8 }}>
              {outputs.slice(0, 12).map((item) => (
                <button
                  key={item.path}
                  type="button"
                  className="m3-card"
                  onClick={() => {
                    setSelectedPath(item.path);
                    setSelectedAttachment(null);
                    setOpError(null);
                    setViewMode('video');
                  }}
                  style={{
                    padding: 8,
                    textAlign: 'left',
                    cursor: 'pointer',
                    border: selectedPath === item.path ? '2px solid var(--md-sys-color-primary)' : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4
                  }}
                >
                  {item.contactSheetPath ? (
                    <img
                      src={toMediaUrl(item.contactSheetPath)}
                      alt={item.name}
                      style={{ width: '100%', height: 64, objectFit: 'cover', borderRadius: 6 }}
                    />
                  ) : (
                    <div style={{ height: 64, borderRadius: 6, background: 'var(--md-sys-color-surface-container)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {isOtioPath(item.path) ? (
                        <FileCode2 size={18} style={{ opacity: 0.55 }} />
                      ) : (
                        <Film size={18} style={{ opacity: 0.4 }} />
                      )}
                    </div>
                  )}
                  <div style={{ fontSize: 11.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.name}
                  </div>
                  <div style={{ fontSize: 10, opacity: 0.65 }}>{fmtSize(item.sizeBytes)}</div>
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* Right Drawer — Assets & 1-Sentence AI Director */}
        <aside
          style={{
            borderLeft: '1px solid var(--md-sys-color-outline-variant)',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            overflow: 'hidden'
          }}
        >
          {/* Personal Voice Profile Card (Multi-user / bundle-safe) */}
          <div className="m3-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 650, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Mic size={13} color="var(--md-sys-color-primary)" />
                Personal Voice Profile
              </span>
              <span
                className="ag-stage-mini-pill"
                style={{
                  fontSize: 10,
                  background: voiceModelReady ? 'rgba(16, 185, 129, 0.14)' : 'rgba(245, 158, 11, 0.14)',
                  color: voiceModelReady ? '#059669' : '#b45309'
                }}
              >
                {voiceModelReady ? (activeVoiceProfile ? `Active: ${activeVoiceProfile.name}` : 'Model Ready') : 'Model Missing'}
              </span>
            </div>

            {!voiceModelReady && (
              <button
                type="button"
                className="m3-btn m3-btn-tonal"
                style={{ height: 28, fontSize: 11 }}
                disabled={Boolean(voiceBusy)}
                onClick={handleDownloadVoiceModel}
              >
                {voiceBusy === 'download' ? <Loader2 size={12} className="spin" /> : <Download size={12} />}
                Download Voice Model (~690 MB)
              </button>
            )}

            {voiceProfiles.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 150, overflowY: 'auto' }}>
                {voiceProfiles.map((vp) => (
                  <div
                    key={vp.id}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 4,
                      padding: '6px 7px',
                      borderRadius: 8,
                      border: `1px solid ${vp.isDefault ? 'var(--md-sys-color-primary)' : 'var(--md-sys-color-outline-variant)'}`,
                      background: vp.isDefault ? 'rgba(59, 130, 246, 0.06)' : 'transparent'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span style={{ fontSize: 11.5, fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0 }}>
                        {vp.isDefault && <Star size={11} color="var(--md-sys-color-primary)" fill="var(--md-sys-color-primary)" />}
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{vp.name}</span>
                        {vp.characterReady && (
                          <span
                            className="ag-stage-mini-pill"
                            style={{ fontSize: 9, padding: '1px 5px', background: 'rgba(59, 130, 246, 0.14)', color: 'var(--md-sys-color-primary)' }}
                            title={vp.characterSummary || 'Visual character benchmark sheet available'}
                          >
                            Character Ref
                          </span>
                        )}
                      </span>
                      <span style={{ fontSize: 9.5, opacity: 0.72, whiteSpace: 'nowrap' }}>{vp.delivery || 'cinematic-baritone'}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {!vp.isDefault && (
                        <button
                          type="button"
                          className="m3-chip"
                          style={{ height: 22, fontSize: 10, padding: '0 6px' }}
                          disabled={Boolean(voiceBusy)}
                          onClick={() => handleSetDefaultVoice(vp.id)}
                        >
                          <Star size={10} /> Set Default
                        </button>
                      )}
                      <button
                        type="button"
                        className="m3-chip"
                        style={{ height: 22, fontSize: 10, padding: '0 6px' }}
                        disabled={Boolean(voiceBusy) || !voiceModelReady}
                        onClick={() => handlePreviewVoice(vp)}
                      >
                        {voiceBusy === `preview:${vp.id}` ? <Loader2 size={10} className="spin" /> : <Volume2 size={10} />}
                        Test Sample
                      </button>
                      <button
                        type="button"
                        className="m3-chip"
                        style={{ height: 22, fontSize: 10, padding: '0 6px', marginLeft: 'auto' }}
                        disabled={Boolean(voiceBusy)}
                        title={`Delete ${vp.name}`}
                        onClick={() => handleDeleteVoice(vp)}
                      >
                        <Trash2 size={10} />
                      </button>
                    </div>
                    {previewAudioPath && previewAudioProfileId === vp.id && (
                      <audio
                        controls
                        src={toMediaUrl(previewAudioPath)}
                        style={{ width: '100%', height: 28, marginTop: 2 }}
                      />
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 11, opacity: 0.74, lineHeight: 1.35 }}>
                No personal voice enrolled yet. Enroll a clean 10–15s recording to narrate videos in your own voice.
              </div>
            )}

            <button
              type="button"
              className="m3-btn m3-btn-tonal"
              style={{ height: 26, fontSize: 11 }}
              disabled={Boolean(voiceBusy)}
              onClick={() => setShowEnrollForm((v) => !v)}
            >
              <Mic size={11} /> {showEnrollForm ? 'Close Enrollment' : 'Learn My Voice'}
            </button>

            {showEnrollForm && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, paddingTop: 4, borderTop: '1px solid var(--md-sys-color-outline-variant)' }}>
                <input
                  className="m3-input"
                  style={{ height: 26, fontSize: 11, padding: '0 7px' }}
                  placeholder="Profile name (e.g. Alex)"
                  value={enrollName}
                  onChange={(e) => setEnrollName(e.target.value)}
                />
                <select
                  className="m3-input"
                  style={{ height: 26, fontSize: 11, padding: '0 6px' }}
                  value={enrollDelivery}
                  onChange={(e) => setEnrollDelivery(e.target.value)}
                >
                  <option value="cinematic-baritone">Cinematic Baritone (Deep &amp; Authoritative)</option>
                  <option value="documentary">Documentary (Warm &amp; Grounded)</option>
                  <option value="energetic">Energetic (Crisp &amp; Punchy)</option>
                  <option value="natural">Natural (Clean Identity)</option>
                </select>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 26, fontSize: 10.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                    onClick={handlePickVoiceSample}
                  >
                    <Upload size={11} /> {enrollSampleName || 'Pick Recording'}
                  </button>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4 }}>
                  <input
                    className="m3-input"
                    style={{ height: 24, fontSize: 10.5, padding: '0 6px' }}
                    placeholder="Start sec (auto)"
                    value={enrollStartSec}
                    onChange={(e) => setEnrollStartSec(e.target.value)}
                  />
                  <input
                    className="m3-input"
                    style={{ height: 24, fontSize: 10.5, padding: '0 6px' }}
                    placeholder="Dur sec (13.5)"
                    value={enrollDurationSec}
                    onChange={(e) => setEnrollDurationSec(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  className="m3-btn m3-btn-filled"
                  style={{ height: 28, fontSize: 11 }}
                  disabled={Boolean(voiceBusy) || !voiceModelReady || !enrollName.trim() || !enrollSamplePath}
                  onClick={handleEnrollVoice}
                >
                  {voiceBusy === 'enroll' ? <Loader2 size={12} className="spin" /> : <Mic size={12} />}
                  Enroll Voice Profile
                </button>
              </div>
            )}
          </div>

          {/* AI Director 1-Sentence Box */}
          <div className="m3-card" style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12, fontWeight: 650, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 5 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Sparkles size={13} color="var(--md-sys-color-primary)" />
                AI Video Director
              </span>
              {selectedPath && (
                <span
                  className="ag-stage-mini-pill"
                  style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                  title={`Will attach ${baseName(selectedPath)} as a real ChatAttachment`}
                >
                  + {baseName(selectedPath)}
                </span>
              )}
            </div>
            <textarea
              ref={directorInputRef}
              className="m3-textarea"
              rows={2}
              style={{ fontSize: 12 }}
              placeholder="Describe your video in 1 sentence… (e.g. 'make a 15s SaaS launch reel')"
              value={directorPrompt}
              onChange={(e) => setDirectorPrompt(e.target.value)}
            />
            <button
              type="button"
              className="m3-btn m3-btn-filled"
              style={{ height: 30, fontSize: 12 }}
              disabled={!directorPrompt.trim()}
              onClick={() => {
                const promptToSend = directorPrompt.trim();
                const extras = [
                  selectedBrand ? `Brand Kit: ${selectedBrand}` : '',
                  selectedQaProfile ? `QA Profile: ${selectedQaProfile}` : ''
                ]
                  .filter(Boolean)
                  .join(' · ');
                void handoffToDirector(extras ? `${promptToSend}\n(${extras})` : promptToSend);
                setDirectorPrompt('');
              }}
            >
              <Send size={12} /> Create with AI Director
            </button>
          </div>

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {[
              { id: 'audio', label: 'Audio', Icon: Music },
              { id: 'luts', label: 'LUTs', Icon: Palette },
              { id: 'templates', label: 'Templates', Icon: Film },
              { id: 'repos', label: 'Repos', Icon: Sparkles }
            ].map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={`m3-chip ${assetTab === id ? 'active' : ''}`}
                style={{ height: 24, fontSize: 11, padding: '0 8px' }}
                onClick={() => setAssetTab(id as any)}
              >
                <Icon size={11} /> {label}
              </button>
            ))}
          </div>

          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {assetTab === 'audio' &&
              (audioAssets.length === 0 ? (
                <div style={{ fontSize: 12, opacity: 0.7 }}>No audio assets indexed.</div>
              ) : (
                audioAssets.map((a: any, i: number) => {
                  const assetPath = a.absolutePath || a.path || '';
                  const active = Boolean(assetPath && selectedMusic === assetPath);
                  return (
                    <div
                      key={i}
                      className="m3-card"
                      style={{
                        padding: 8,
                        fontSize: 11.5,
                        border: active ? '2px solid var(--md-sys-color-primary)' : undefined
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 4 }}>
                        <span style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {a.name || a.id || baseName(assetPath)}
                        </span>
                        {assetPath && (
                          <button
                            type="button"
                            className={`m3-chip ${active ? 'active' : ''}`}
                            style={{ height: 20, fontSize: 10, padding: '0 7px' }}
                            onClick={() => setSelectedMusic(active ? '' : assetPath)}
                          >
                            {active ? 'Selected' : 'Use'}
                          </button>
                        )}
                      </div>
                      {a.absolutePath && /\.(wav|mp3|ogg)$/i.test(a.absolutePath) && (
                        <audio controls preload="none" src={toMediaUrl(a.absolutePath)} style={{ width: '100%', height: 28 }} />
                      )}
                    </div>
                  );
                })
              ))}

            {assetTab === 'luts' &&
              (lutAssets.length === 0 ? (
                <div style={{ fontSize: 12, opacity: 0.7 }}>No .cube LUTs found.</div>
              ) : (
                lutAssets.map((a, i) => {
                  const active = selectedLut === a.path;
                  return (
                    <button
                      key={`${a.path}-${i}`}
                      type="button"
                      className="m3-card"
                      onClick={() => setSelectedLut(active ? '' : a.path)}
                      style={{
                        padding: 8,
                        textAlign: 'left',
                        cursor: 'pointer',
                        border: active ? '2px solid var(--md-sys-color-primary)' : undefined,
                        fontSize: 11.5
                      }}
                    >
                      <div style={{ fontWeight: 600 }}>{a.name}</div>
                      <div style={{ fontSize: 10, opacity: 0.65 }}>
                        {active ? 'Selected for Polish / Auto-Cut' : 'Click to select LUT'}
                      </div>
                    </button>
                  );
                })
              ))}

            {assetTab === 'templates' &&
              ((assetsData?.templates || []).length === 0 ? (
                <div style={{ fontSize: 12, opacity: 0.7 }}>No templates found.</div>
              ) : (
                (assetsData?.templates || []).map((t: any) => {
                  const ext = String(t.ext || '').toLowerCase();
                  const canRunDirect = (ext === '.py' && /manim/i.test(t.name || '')) || ext === '.json';
                  return (
                    <div
                      key={t.path}
                      className="m3-card"
                      style={{ padding: 8, fontSize: 11.5, display: 'flex', flexDirection: 'column', gap: 5 }}
                    >
                      <div
                        style={{ cursor: 'pointer' }}
                        onClick={() => void handleTemplateSelect(t, 'prompt')}
                        title="Click to load template into AI Director prompt"
                      >
                        <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {t.name}
                        </div>
                        <div style={{ fontSize: 10, opacity: 0.65 }}>{t.ext || 'template'}</div>
                      </div>
                      <div style={{ display: 'flex', gap: 5 }}>
                        <button
                          type="button"
                          className="m3-chip"
                          style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                          onClick={() => void handleTemplateSelect(t, 'prompt')}
                        >
                          Use Prompt
                        </button>
                        {canRunDirect && (
                          <button
                            type="button"
                            className="m3-chip"
                            style={{ height: 22, fontSize: 10.5, padding: '0 7px' }}
                            disabled={Boolean(busyJobId)}
                            onClick={() => void handleTemplateSelect(t, 'run')}
                          >
                            {ext === '.json' ? 'Load Props' : 'Run'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              ))}

            {assetTab === 'repos' &&
              (assetsData?.githubRepos || []).map((r: any) => (
                <button
                  key={r.url}
                  type="button"
                  className="ag-timeline-row"
                  onClick={() => window.gravityAPI?.openExternal?.(r.url)}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                  <span style={{ fontSize: 10, opacity: 0.65 }}>GitHub</span>
                </button>
              ))}
          </div>
        </aside>
      </div>
    </main>
  );
};
