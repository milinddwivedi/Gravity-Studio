import React, { useEffect, useState } from 'react';
import { Check, Cpu, Download, Globe, HardDrive, Search, ShieldCheck, Star, Trash2, X, Zap } from 'lucide-react';
import type { GeminiVaultState, ModelInfo } from '../types';

export interface PullProgressInfo {
  tag: string;
  status: string;
  percent: number;
  completed?: number;
  total?: number;
  done?: boolean;
  error?: string;
}

interface LocalCatalogEntry {
  tag: string;
  name: string;
  sizeLabel: string;
  tier: string;
  recommended?: boolean;
  description: string;
  installed: boolean;
  pulling?: boolean;
  nativeToolCalling?: boolean;
  vision?: boolean;
  thinking?: boolean;
  contextLength?: number;
  capabilitySource?: string;
}

interface ModelPickerModalProps {
  open: boolean;
  onClose: () => void;
  models: ModelInfo[];
  selectedModel: string;
  onSelectModel: (key: string) => void;
  autoFailover: boolean;
  onToggleFailover: () => void;
  autoModelNetworkPreference?: 'offline' | 'online' | 'either';
  onChangeAutoModelNetworkPreference?: (preference: 'offline' | 'online' | 'either') => void;
  favoriteModelKeys?: string[];
  onToggleFavoriteModel?: (key: string) => void;
  initialFilter?: 'all' | 'favorites' | 'free' | 'offline';
  pullProgress?: Record<string, PullProgressInfo>;
  onModelsUpdated?: () => void;
  geminiVault?: GeminiVaultState | null;
  switchingGeminiKey?: boolean;
  onSwitchGeminiKey?: (keyId: string) => void;
}

export const ModelPickerModal: React.FC<ModelPickerModalProps> = ({
  open,
  onClose,
  models,
  selectedModel,
  onSelectModel,
  autoFailover,
  onToggleFailover,
  autoModelNetworkPreference = 'either',
  onChangeAutoModelNetworkPreference,
  favoriteModelKeys = [],
  onToggleFavoriteModel,
  initialFilter = 'all',
  pullProgress = {},
  onModelsUpdated,
  geminiVault = null,
  switchingGeminiKey = false,
  onSwitchGeminiKey
}) => {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'online' | 'offline'>(
    initialFilter === 'offline' ? 'offline' : 'all'
  );
  const [accessMode, setAccessMode] = useState<'any' | 'free' | 'paid'>(initialFilter === 'free' ? 'free' : 'any');
  const [categoryMode, setCategoryMode] = useState<string>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(initialFilter === 'favorites');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [catalogState, setCatalogState] = useState<{
    ollamaRunning: boolean;
    ollamaError?: string;
    ollamaTechnicalError?: string;
    ollamaBaseUrl?: string;
    totalRamGb: number;
    modelsDir: string;
    catalog: LocalCatalogEntry[];
  } | null>(null);
  const [startingOllama, setStartingOllama] = useState(false);
  const [ollamaStartError, setOllamaStartError] = useState('');
  const [confirmDeleteTag, setConfirmDeleteTag] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const connectOllama = async () => {
    setStartingOllama(true);
    setOllamaStartError('');
    try {
      const result = await window.gravityAPI.startLocalOllama();
      if (!result?.ok) setOllamaStartError(result?.error || 'Ollama did not respond. Check that it is installed and try again.');
      loadCatalog();
      onModelsUpdated?.();
    } catch (error: any) {
      setOllamaStartError(error?.message || 'Gravity Studio could not reach Ollama.');
    } finally {
      setStartingOllama(false);
    }
  };

  const loadCatalog = () => {
    window.gravityAPI
      ?.getLocalModelCatalog?.()
      .then((res: any) => {
        if (res) setCatalogState(res);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (open) {
      setFilterMode(initialFilter === 'offline' ? 'offline' : 'all');
      setAccessMode(initialFilter === 'free' ? 'free' : 'any');
      setFavoritesOnly(initialFilter === 'favorites');
      loadCatalog();
    }
  }, [open, initialFilter]);

  if (!open) return null;

  const allSelectable = models.filter((m) => m.key !== 'gravity/auto');
  const getOutcome = (m: ModelInfo) =>
    m.capabilityTestOutcome ||
    (m.testedCapabilities?.projectTask?.passed ||
    m.testedCapabilities?.uiEditTask?.passed ||
    Number(m.capabilityScore?.coding || 0) >= 100
      ? 'verified-coding'
      : m.freeTierZeroQuota
        ? 'paid-only-on-free'
        : m.capabilityTestStatus === 'tested'
          ? 'failed'
          : 'untested');

  const humanizeModelSummary = (raw: string | undefined, outcome: string): string => {
    const text = String(raw || '').trim();
    const looksRawJson =
      /"type"\s*:|"error"\s*:|\\"error\\"|"status"\s*:\s*\d{3}|Did not complete the website edit test:\s*\{/i.test(text) ||
      (text.includes('{') && text.length > 100);
    if (outcome === 'verified-coding' && (!text || /^Did not complete/i.test(text) || looksRawJson)) {
      return 'Verified for coding & project edits (passed core capability checks).';
    }
    if (outcome === 'verified-chat' && (!text || looksRawJson)) {
      return 'Verified for chat & explanations.';
    }
    if (looksRawJson) {
      if (/"status"\s*:\s*503|high demand|overloaded/i.test(text)) {
        return 'Temporary provider high-demand (503) during an earlier check.';
      }
      if (/"status"\s*:\s*429|rate[_\s-]?limit|quota/i.test(text)) {
        return 'Temporarily rate-limited (429) during an earlier check.';
      }
      if (/"status"\s*:\s*40[13]|unauthorized|api key/i.test(text)) {
        return 'Provider rejected authentication during an earlier check.';
      }
      return 'Previous test run hit a provider error — open Model details to inspect.';
    }
    return text;
  };

  const isFreeModel = (m: ModelInfo) => Boolean(m.hasFreeAccess || m.accessClass === 'free');
  const isPaidModel = (m: ModelInfo) => Boolean(m.hasPaidAccess || m.accessClass === 'paid');
  const isVerifiedModel = (m: ModelInfo) => {
    const outcome = getOutcome(m);
    return outcome === 'verified-coding' || outcome === 'verified-chat';
  };

  const counts = {
    all: allSelectable.length,
    online: allSelectable.filter((m) => !m.isOffline).length,
    offline: allSelectable.filter((m) => m.isOffline).length,
    free: allSelectable.filter((m) =>
      (filterMode === 'all' || (filterMode === 'offline') === Boolean(m.isOffline)) && isFreeModel(m)
    ).length,
    paid: allSelectable.filter((m) =>
      (filterMode === 'all' || (filterMode === 'offline') === Boolean(m.isOffline)) && isPaidModel(m)
    ).length,
    verified: allSelectable.filter(isVerifiedModel).length
  };

  const matchesAccess = (m: ModelInfo) => {
    if (accessMode === 'any') return true;
    if (accessMode === 'free') return isFreeModel(m);
    if (accessMode === 'paid') return isPaidModel(m);
    return true;
  };

  const filtered = allSelectable.filter((m) => {
    if (favoritesOnly && !favoriteModelKeys.includes(m.key)) return false;
    if (verifiedOnly && !isVerifiedModel(m)) return false;
    if (filterMode === 'online' && m.isOffline) return false;
    if (filterMode === 'offline' && !m.isOffline) return false;
    if (!matchesAccess(m)) return false;
    if (categoryMode !== 'all' && (m.category || 'coding') !== categoryMode) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      m.name.toLowerCase().includes(q) ||
      m.bestFor.toLowerCase().includes(q) ||
      m.key.toLowerCase().includes(q) ||
      (m.categoryLabel || '').toLowerCase().includes(q)
    );
  });

  const outcomeSortWeight: Record<string, number> = {
    'verified-coding': 0,
    'verified-chat': 1,
    untested: 2,
    'paid-only-on-free': 3,
    failed: 4
  };

  const googleFreeKey = geminiVault?.keys?.find((k) => k.tier === 'free') || null;
  const googlePaidKey = geminiVault?.keys?.find((k) => k.tier === 'paid') || null;
  const activeGoogleTier = geminiVault?.activeTier || null;
  const availableCategories = Array.from(
    new Set(allSelectable.map((m) => m.category || 'coding'))
  );
  const categoryLabels: Record<string, string> = {
    all: 'All types',
    coding: 'Coding',
    reasoning: 'Reasoning',
    fast: 'Fast',
    vision: 'Vision',
    'open-weight': 'Open-weight',
    research: 'Research',
    specialized: 'Specialized',
    backup: 'Backup'
  };

  const groupedModels = Array.from(new Set(filtered.map((m) => m.providerID))).map((provider) => ({
    provider,
    models: filtered
      .filter((m) => m.providerID === provider)
      .sort((a, b) => (outcomeSortWeight[getOutcome(a)] ?? 2) - (outcomeSortWeight[getOutcome(b)] ?? 2))
  }));

  const getTestedCapabilities = (m: ModelInfo) => {
    const caps = m.testedCapabilities || {};
    const tags = [
      caps.projectTask?.passed && 'Coding',
      caps.planning?.passed && 'Planning',
      caps.vision?.passed && 'Vision',
      caps.toolExecution?.passed && 'Tool use',
      m.capabilityScore?.everyday && 'Everyday'
    ].filter(Boolean);
    return tags as string[];
  };

  const renderGroup = (title: string, subtitle: string, list: ModelInfo[], icon: React.ReactNode) => {
    if (list.length === 0) return null;
    return (
      <div style={{ marginBottom: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          {icon}
          <div>
            <div style={{ fontWeight: 600, fontSize: 13.5 }}>{title}</div>
            <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              {subtitle}
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 8 }}>
          {list.map((m) => {
            const isSel = m.key === selectedModel;
            const tags = getTestedCapabilities(m);
            return (
              <div
                key={m.key}
                style={{
                  padding: '10px 12px',
                  borderRadius: 12,
                  border: isSel
                    ? '2px solid var(--md-sys-color-primary)'
                    : '1px solid var(--md-sys-color-outline-variant)',
                  background: isSel
                    ? 'var(--md-sys-color-primary-container)'
                    : 'var(--md-sys-color-surface-container-low)',
                  color: isSel
                    ? 'var(--md-sys-color-on-primary-container)'
                    : 'var(--md-sys-color-on-surface)'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                  <button
                    onClick={() => { onSelectModel(m.key); onClose(); }}
                    style={{ display: 'block', minWidth: 0, flex: 1, padding: 0, border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}
                    aria-label={`Select ${m.name}`}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 3 }}>{m.name}</div>
                    <div style={{ fontSize: 11.5, opacity: 0.85, lineHeight: 1.4 }}>
                      {(() => {
                        const outcome = getOutcome(m);
                        if (outcome === 'verified-coding' || outcome === 'verified-chat' || outcome === 'paid-only-on-free' || outcome === 'failed' || m.capabilityTestStatus === 'tested') {
                          return humanizeModelSummary(m.bestFor, outcome) || 'Gravity tested this model.';
                        }
                        return 'Gravity has not tested this model yet.';
                      })()}
                    </div>
                  </button>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {onToggleFavoriteModel && (
                      <button
                        className="m3-icon-btn"
                        style={{ width: 26, height: 26 }}
                        onClick={() => onToggleFavoriteModel(m.key)}
                        aria-label={favoriteModelKeys.includes(m.key) ? 'Remove from favorites' : 'Add to favorites'}
                        title={favoriteModelKeys.includes(m.key) ? 'Remove from favorites' : 'Add to favorites'}
                      >
                        <Star size={14} fill={favoriteModelKeys.includes(m.key) ? '#f59e0b' : 'none'} color={favoriteModelKeys.includes(m.key) ? '#f59e0b' : 'var(--md-sys-color-outline)'} />
                      </button>
                    )}
                    {isSel && <Check size={17} aria-label="Selected" />}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 5, marginTop: 7, fontSize: 10.5 }}>
                  <span className="m3-chip" style={{ height: 22, padding: '0 7px' }}>{m.isOffline ? 'Offline · ' + m.providerID : 'Online · ' + m.providerID}</span>
                  {m.categoryLabel && (
                    <span className="m3-chip" style={{ height: 22, padding: '0 7px', opacity: m.category === 'specialized' || m.category === 'research' ? 0.8 : 1 }}>
                      {m.categoryLabel}
                    </span>
                  )}
                  <span className="m3-chip" style={{ height: 22, padding: '0 7px' }}>{m.accessLabel || 'Access not verified'}</span>
                  {(() => {
                    const outcome = getOutcome(m);
                    if (outcome === 'verified-coding') {
                      return (
                        <span className="m3-chip" style={{ height: 22, padding: '0 7px', color: 'var(--ag-status-ok-fg)', background: 'var(--ag-status-ok-bg)', borderColor: 'var(--ag-status-ok-border)', fontWeight: 600 }}>
                          ✓ Verified
                        </span>
                      );
                    }
                    if (outcome === 'verified-chat') {
                      return (
                        <span className="m3-chip" style={{ height: 22, padding: '0 7px', color: 'var(--md-sys-color-on-surface-variant)' }}>
                          ✓ Chat only
                        </span>
                      );
                    }
                    if (outcome === 'paid-only-on-free') {
                      return (
                        <span className="m3-chip" style={{ height: 22, padding: '0 7px', color: 'var(--ag-status-warn-fg)', background: 'var(--ag-status-warn-bg)', borderColor: 'var(--ag-status-warn-border)', fontWeight: 600 }}>
                          Needs Paid key
                        </span>
                      );
                    }
                    if (outcome === 'failed') {
                      return (
                        <span className="m3-chip" style={{ height: 22, padding: '0 7px', color: 'var(--md-sys-color-error)', fontWeight: 600 }}>
                          Failed test
                        </span>
                      );
                    }
                    return (
                      <span className="m3-chip" style={{ height: 22, padding: '0 7px', color: 'var(--md-sys-color-on-surface-variant)' }}>
                        Not tested
                      </span>
                    );
                  })()}
                  {m.runtimeReady === false && <span style={{ color: 'var(--md-sys-color-error)' }}>Ollama is stopped</span>}
                  {tags.map((tag) => <span key={tag} style={{ color: 'var(--md-sys-color-primary)' }}>{tag}</span>)}
                </div>
                <details style={{ marginTop: 5, fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)' }}>
                  <summary style={{ cursor: 'pointer' }}>Model details</summary>
                  <div style={{ padding: '5px 0 0', lineHeight: 1.5 }}>
                    <div>Model: <code>{m.key}</code></div>
                    {m.license && <div>License: {m.license}</div>}
                    {m.accessDetails && <div>{m.accessDetails}</div>}
                    {m.testedAt && <div>Last tested: {new Date(m.testedAt).toLocaleString()}</div>}
                    {m.capabilityTestStatus !== 'tested' && m.nativeToolCalling !== undefined && <div>Ollama metadata reports native tool calling: {m.nativeToolCalling ? 'yes' : 'no'} (not a Gravity execution test).</div>}
                    {m.contextLength && <div>Context available in current Ollama setup: {m.contextLength.toLocaleString()} tokens.</div>}
                    {m.accessSource && <a href={m.accessSource} onClick={(event) => { event.preventDefault(); window.gravityAPI.openExternal(m.accessSource); }}>Provider / license source</a>}
                  </div>
                </details>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: '18px 22px 14px',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div>
            <div style={{ fontFamily: 'var(--md-font-display)', fontSize: 18, fontWeight: 600 }}>
              Choose Your AI Model
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
              This model is used for Fast chats and, by default, the Build role. Plan and Review can use their own assigned models in Settings → Team. Choosing an agent does not change this selection.
            </div>
          </div>
          <button className="m3-icon-btn" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Auto-failover Banner + Search */}
        <div
          style={{
            padding: '12px 22px',
            background: 'var(--md-sys-color-surface-container-low)',
            borderBottom: '1px solid var(--md-sys-color-outline-variant)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <button
              onClick={onToggleFailover}
              className={`m3-chip ${autoFailover ? 'active' : ''}`}
              style={{ height: 30, borderRadius: 9999 }}
            >
              <Zap size={13} />
              Failover: {autoFailover ? 'ON' : 'OFF'}
            </button>
            {(['all', 'online', 'offline'] as const).map((category) => (
              <button key={category} className={`m3-chip ${filterMode === category ? 'active' : ''}`} style={{ height: 30, borderRadius: 9999, textTransform: 'capitalize' }} onClick={() => setFilterMode(category)}>
                {category === 'all' ? `All (${counts.all})` : category === 'online' ? `Online (${counts.online})` : `Offline (${counts.offline})`}
              </button>
            ))}
            <span style={{ width: 1, height: 22, background: 'var(--md-sys-color-outline-variant)', margin: '0 2px' }} />
            {(['any', 'free', 'paid'] as const).map((access) => (
              <button key={access} className={`m3-chip ${accessMode === access ? 'active' : ''}`} style={{ height: 30, borderRadius: 9999, textTransform: 'capitalize' }} onClick={() => setAccessMode(access)}>
                {access === 'any' ? 'Any cost' : access === 'free' ? `Free (${counts.free})` : `Paid (${counts.paid})`}
              </button>
            ))}
            <button className={`m3-chip ${verifiedOnly ? 'active' : ''}`} style={{ height: 30, borderRadius: 9999 }} onClick={() => setVerifiedOnly((value) => !value)}>
              <Check size={12} /> Verified only ({counts.verified})
            </button>
            <button className={`m3-chip ${favoritesOnly ? 'active' : ''}`} style={{ height: 30, borderRadius: 9999 }} onClick={() => setFavoritesOnly((value) => !value)}>
              <Star size={12} /> Starred ({favoriteModelKeys.length})
            </button>
          </div>

          <div style={{ position: 'relative', width: 250 }}>
            <Search
              size={14}
              style={{
                position: 'absolute',
                left: 11,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--md-sys-color-on-surface-variant)'
              }}
            />
            <input
              className="m3-input"
              style={{ height: 34, paddingLeft: 32, borderRadius: 9999, fontSize: 12.5 }}
              placeholder="Search models..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', width: '100%' }}>
            <span style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', marginRight: 2 }}>Type:</span>
            {['all', ...availableCategories].map((cat) => (
              <button
                key={cat}
                className={`m3-chip ${categoryMode === cat ? 'active' : ''}`}
                style={{ height: 26, borderRadius: 9999, fontSize: 11, padding: '0 9px' }}
                onClick={() => setCategoryMode(cat)}
              >
                {categoryLabels[cat] || cat}
              </button>
            ))}
          </div>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px' }}>
          {filterMode !== 'offline' && (googleFreeKey || googlePaidKey) && (
            <div
              data-testid="gemini-key-tier-banner"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                padding: '11px 14px',
                borderRadius: 12,
                marginBottom: 14,
                border: '1px solid var(--md-sys-color-outline-variant)',
                background: activeGoogleTier === 'paid' ? 'var(--ag-status-warn-bg)' : 'var(--md-sys-color-surface-container)',
                color: activeGoogleTier === 'paid' ? 'var(--ag-status-warn-fg)' : 'var(--md-sys-color-on-surface)'
              }}
            >
              <div style={{ fontSize: 12, lineHeight: 1.45, flex: 1, minWidth: 220 }}>
                <div>
                  <strong>Active Google key:</strong>{' '}
                  {activeGoogleTier === 'paid'
                    ? `PAID (${googlePaidKey?.label || 'Paid'}${googlePaidKey?.maskedKey ? ` · ${googlePaidKey.maskedKey}` : ''}) — charges apply`
                    : `FREE (${googleFreeKey?.label || 'Free'}${googleFreeKey?.maskedKey ? ` · ${googleFreeKey.maskedKey}` : ''})`}
                </div>
                <div style={{ fontSize: 11.5, opacity: 0.85, marginTop: 2 }}>
                  All Google Gemini models share this key. Picking a model changes only the model — switch Free/Paid here.
                </div>
              </div>
              {onSwitchGeminiKey && (googleFreeKey || googlePaidKey) && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {googleFreeKey && (
                    <button
                      className={`m3-btn ${activeGoogleTier !== 'paid' ? 'm3-btn-filled' : 'm3-btn-tonal'}`}
                      style={{ height: 30, fontSize: 11.5, padding: '0 11px' }}
                      disabled={switchingGeminiKey || activeGoogleTier !== 'paid'}
                      onClick={() => onSwitchGeminiKey(googleFreeKey.id)}
                    >
                      {activeGoogleTier !== 'paid' ? '✓ Free key' : 'Free key'}
                    </button>
                  )}
                  {googlePaidKey && (
                    <button
                      className={`m3-btn ${activeGoogleTier === 'paid' ? 'm3-btn-filled' : 'm3-btn-tonal'}`}
                      style={{ height: 30, fontSize: 11.5, padding: '0 11px' }}
                      disabled={switchingGeminiKey || activeGoogleTier === 'paid'}
                      onClick={() => onSwitchGeminiKey(googlePaidKey.id)}
                    >
                      {activeGoogleTier === 'paid' ? '✓ Paid key' : 'Paid key'}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {!favoritesOnly && (filterMode === 'all' || filterMode === 'online' || filterMode === 'offline') && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '11px 14px', border: '1px solid var(--md-sys-color-primary)', borderRadius: 12, marginBottom: 16, background: 'var(--md-sys-color-primary-container)', color: 'var(--md-sys-color-on-primary-container)' }}>
              <button onClick={() => { onSelectModel('gravity/auto'); onClose(); }} style={{ border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', textAlign: 'left', flex: 1, minWidth: 220 }}>
                <strong>Auto · choose a tested model for each task {selectedModel === 'gravity/auto' ? '· currently selected' : ''}</strong>
                <div style={{ fontSize: 11.5, marginTop: 3 }}>Uses proven capability checks. If no suitable model has passed, Gravity explains that instead of guessing.</div>
              </button>
              <label style={{ fontSize: 11.5, display: 'flex', alignItems: 'center', gap: 6 }}>
                Use
                <select className="m3-input" aria-label="Auto model connection preference" value={autoModelNetworkPreference} onChange={(event) => onChangeAutoModelNetworkPreference?.(event.target.value as 'offline' | 'online' | 'either')} style={{ height: 29, width: 128, fontSize: 11.5, padding: '0 7px' }}>
                  <option value="either">Online or offline</option>
                  <option value="offline">Offline only</option>
                  <option value="online">Online only</option>
                </select>
              </label>
            </div>
          )}

          {groupedModels.map(({ provider, models: providerModels }) => renderGroup(
            `${provider === 'ollama' ? 'Ollama' : provider === 'google' ? 'Google Gemini' : provider} (${providerModels.length})`,
            providerModels.some((model) => model.isOffline) ? 'Runs on this computer. Gravity testing is shown on each model.' : 'Requires an internet connection. Cost and access depend on the provider and your account.',
            providerModels,
            providerModels.some((model) => model.isOffline) ? <Cpu size={18} color="var(--md-sys-color-tertiary)" /> : <Globe size={18} color="var(--md-sys-color-primary)" />
          ))}

          {accessMode !== 'any' && filtered.length === 0 && (
            <div style={{ padding: 16, color: 'var(--md-sys-color-on-surface-variant)', fontSize: 12.5 }}>
              No models have verified {accessMode} access in this group. Models with unknown billing or license terms are available under “Any cost.”
            </div>
          )}

          {(filterMode === 'all' || filterMode === 'offline') && accessMode === 'any' && catalogState && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <HardDrive size={18} color="var(--md-sys-color-primary)" />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                      Add a local model
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      Tuned for your PC (32 GB RAM · 4 GB VRAM) — slow dense and tiny models are hidden.
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--md-sys-color-on-surface-variant)', opacity: 0.85 }}>
                      Detected {catalogState.totalRamGb} GB RAM · Model files: <code>{catalogState.modelsDir}</code>
                      {!catalogState.ollamaRunning ? ' · Ollama not running right now' : ''}
                    </div>
                  </div>
                </div>
                {!catalogState.ollamaRunning && (
                  <button
                    className="m3-btn m3-btn-tonal"
                    style={{ height: 30, fontSize: 11.5, padding: '0 10px' }}
                    disabled={startingOllama}
                    onClick={connectOllama}
                  >
                    <Zap size={13} /> {startingOllama ? 'Connecting…' : 'Start / reconnect'}
                  </button>
                )}
              </div>

              {!catalogState.ollamaRunning && (ollamaStartError || catalogState.ollamaError) && (
                <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-error)', marginBottom: 8 }}>
                  {ollamaStartError || catalogState.ollamaError}
                  {catalogState.ollamaBaseUrl ? ` Address: ${catalogState.ollamaBaseUrl}` : ''}
                  {catalogState.ollamaTechnicalError && (
                    <details style={{ marginTop: 4, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      <summary style={{ cursor: 'pointer' }}>Technical connection details</summary>
                      <code style={{ display: 'block', marginTop: 4, whiteSpace: 'pre-wrap' }}>{catalogState.ollamaTechnicalError}</code>
                    </details>
                  )}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 8 }}>
                {catalogState.catalog.map((item) => {
                  const prog = pullProgress[item.tag];
                  const isPulling = Boolean(prog && !prog.done && !prog.error);
                  const isInstalled = item.installed || Boolean(prog?.done && !prog?.error);
                  const modelKey = `ollama/${item.tag}`;
                  return (
                    <div
                      key={item.tag}
                      className="m3-card"
                      style={{
                        padding: '11px 13px',
                        borderRadius: 16,
                        background: 'var(--md-sys-color-surface-container-low)',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 8
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <span style={{ fontWeight: 600, fontSize: 13 }}>{item.name}</span>
                          <span
                            style={{
                              fontSize: 10.5,
                              fontWeight: 600,
                              padding: '2px 7px',
                              borderRadius: 9999,
                              background: 'var(--md-sys-color-secondary-container)',
                              color: 'var(--md-sys-color-on-secondary-container)'
                            }}
                          >
                            {item.sizeLabel}
                          </span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--md-sys-color-primary)', fontWeight: 600, marginTop: 2 }}>
                          {item.tier}
                        </div>
                        <div style={{ fontSize: 11.5, opacity: 0.85, lineHeight: 1.4, marginTop: 3 }}>
                          {item.description}
                        </div>
                        {isInstalled && item.nativeToolCalling !== undefined && (
                          <div style={{ fontSize: 10.5, opacity: 0.8, marginTop: 4 }}>
                            Ollama reports {item.nativeToolCalling ? 'native tool calling' : 'no native tool calling'}
                            {item.contextLength ? ` · up to ${item.contextLength.toLocaleString()} context tokens` : ''}
                          </div>
                        )}
                      </div>

                      {isPulling && (
                        <div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
                            <span>{prog.status}</span>
                            <span>{prog.percent || 0}%</span>
                          </div>
                          <div style={{ height: 6, borderRadius: 9999, background: 'var(--md-sys-color-surface-container-highest)', overflow: 'hidden' }}>
                            <div
                              style={{
                                width: `${prog.percent || 4}%`,
                                height: '100%',
                                background: 'var(--md-sys-color-primary)',
                                transition: 'width 200ms ease'
                              }}
                            />
                          </div>
                        </div>
                      )}

                      {prog?.error && (
                        <div style={{ fontSize: 11, color: 'var(--md-sys-color-error)' }}>{prog.error}</div>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                        {isPulling ? (
                          <button
                            className="m3-chip"
                            style={{ height: 27, fontSize: 11.5 }}
                            onClick={() => window.gravityAPI.cancelLocalModelPull(item.tag)}
                          >
                            <X size={12} /> Cancel
                          </button>
                        ) : isInstalled ? (
                          <>
                            <button
                              className="m3-btn m3-btn-tonal"
                              style={{ height: 27, fontSize: 11.5, padding: '0 10px' }}
                              onClick={() => {
                                onSelectModel(modelKey);
                                onClose();
                              }}
                            >
                              <Check size={12} /> Use Now
                            </button>
                            <button
                              className={confirmDeleteTag === item.tag ? 'm3-btn m3-btn-tonal' : 'm3-icon-btn'}
                              style={
                                confirmDeleteTag === item.tag
                                  ? { height: 26, fontSize: 10.5, padding: '0 8px', color: 'var(--md-sys-color-error)' }
                                  : { width: 26, height: 26 }
                              }
                              title={confirmDeleteTag === item.tag ? `Click again to remove ${item.tag}` : `Remove ${item.tag} from disk`}
                              onClick={async () => {
                                if (confirmDeleteTag !== item.tag) {
                                  setConfirmDeleteTag(item.tag);
                                  setTimeout(() => setConfirmDeleteTag((c) => (c === item.tag ? null : c)), 3500);
                                  return;
                                }
                                setConfirmDeleteTag(null);
                                await window.gravityAPI.deleteLocalModel(item.tag).catch(() => {});
                                loadCatalog();
                                onModelsUpdated?.();
                              }}
                            >
                              {confirmDeleteTag === item.tag ? 'Remove?' : <Trash2 size={13} />}
                            </button>
                          </>
                        ) : (
                          <button
                            className="m3-btn m3-btn-filled"
                            style={{ height: 28, fontSize: 11.5, padding: '0 12px' }}
                            disabled={startingOllama}
                            onClick={async () => {
                              await window.gravityAPI.pullLocalModel(item.tag);
                              loadCatalog();
                              onModelsUpdated?.();
                            }}
                          >
                            <Download size={12} /> {catalogState.ollamaRunning ? `Download (${item.sizeLabel})` : `Start & Download (${item.sizeLabel})`}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}


          <div
            style={{
              marginTop: 8,
              padding: '10px 14px',
              borderRadius: 14,
              background: 'var(--md-sys-color-surface-container)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              fontSize: 12,
              color: 'var(--md-sys-color-on-surface-variant)'
            }}
          >
            <ShieldCheck size={16} />
            <span>
              Tip: Use <strong>Auto</strong> to route across verified models, Free-first Gemini keys to protect Paid credits, or Ollama for 100% offline coding.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
