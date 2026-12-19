import React, { useEffect, useState } from 'react';
import { Check, Cpu, Download, Globe, HardDrive, Search, ShieldCheck, Sparkles, Star, Trash2, X, Zap } from 'lucide-react';
import type { ModelInfo } from '../types';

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
  favoriteModelKeys?: string[];
  onToggleFavoriteModel?: (key: string) => void;
  initialFilter?: 'all' | 'favorites' | 'free' | 'offline';
  pullProgress?: Record<string, PullProgressInfo>;
  onModelsUpdated?: () => void;
}

export const ModelPickerModal: React.FC<ModelPickerModalProps> = ({
  open,
  onClose,
  models,
  selectedModel,
  onSelectModel,
  autoFailover,
  onToggleFailover,
  favoriteModelKeys = [],
  onToggleFavoriteModel,
  initialFilter = 'all',
  pullProgress = {},
  onModelsUpdated
}) => {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'favorites' | 'free' | 'offline'>(initialFilter);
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
      setFilterMode(initialFilter);
      loadCatalog();
    }
  }, [open, initialFilter]);

  if (!open) return null;

  const filtered = models.filter((m) => {
    if (filterMode === 'favorites' && !favoriteModelKeys.includes(m.key)) return false;
    if (filterMode === 'free' && !m.isFree) return false;
    if (filterMode === 'offline' && !m.isOffline) return false;
    if (!query.trim()) return true;
    return (
      m.name.toLowerCase().includes(query.toLowerCase()) ||
      m.bestFor.toLowerCase().includes(query.toLowerCase()) ||
      m.key.toLowerCase().includes(query.toLowerCase())
    );
  });

  const favoritesList = filtered.filter((m) => favoriteModelKeys.includes(m.key));

  const recommendedCloud = filtered.filter(
    (m) =>
      m.providerID === 'opencode' &&
      [
        'deepseek-v4.1-flash-free',
        'subq-savant-1.4-free',
        'nemotron-3.5-super-vl-free',
        'nemotron-3.5-lightning-free',
        'mimo-v2.6-flash-free'
      ].includes(m.id)
  );
  const otherFreeCloud = filtered.filter(
    (m) => m.providerID === 'opencode' && !recommendedCloud.includes(m)
  );
  const offlineLocal = filtered.filter((m) => m.providerID === 'ollama');
  const extraProviders = filtered.filter(
    (m) => m.providerID !== 'opencode' && m.providerID !== 'ollama'
  );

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
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 8 }}>
          {list.map((m) => {
            const isSel = m.key === selectedModel;
            return (
              <button
                key={m.key}
                onClick={() => {
                  onSelectModel(m.key);
                  onClose();
                }}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '11px 13px',
                  borderRadius: 16,
                  border: isSel
                    ? '2px solid var(--md-sys-color-primary)'
                    : '1px solid var(--md-sys-color-outline-variant)',
                  background: isSel
                    ? 'var(--md-sys-color-primary-container)'
                    : 'var(--md-sys-color-surface-container-low)',
                  color: isSel
                    ? 'var(--md-sys-color-on-primary-container)'
                    : 'var(--md-sys-color-on-surface)',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 3 }}>{m.name}</div>
                  <div style={{ fontSize: 11.5, opacity: 0.85, lineHeight: 1.4 }}>{m.bestFor}</div>
                  {m.isOffline && m.runtimeReady === false && (
                    <div style={{ fontSize: 10.5, color: 'var(--md-sys-color-error)', marginTop: 3 }}>
                      Ollama is stopped — click Start / reconnect below to run this model.
                    </div>
                  )}
                  {m.isOffline && m.runtimeReady !== false && m.nativeToolCalling !== undefined && (
                    <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 3 }}>
                      Ollama reports {m.nativeToolCalling ? 'native tool calling' : 'no native tool calling'}
                      {m.contextLength ? ` · ${m.contextLength.toLocaleString()} context tokens` : ''}
                    </div>
                  )}
                  <div
                    style={{
                      display: 'inline-block',
                      marginTop: 6,
                      padding: '2px 8px',
                      borderRadius: 9999,
                      fontSize: 10.5,
                      fontWeight: 600,
                      background: isSel
                        ? 'var(--md-sys-color-surface-container-lowest)'
                        : 'var(--md-sys-color-secondary-container)',
                      color: isSel
                        ? 'var(--md-sys-color-on-surface)'
                        : 'var(--md-sys-color-on-secondary-container)'
                    }}
                  >
                    {m.badge}
                  </div>
                </div>
                  {onToggleFavoriteModel && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavoriteModel(m.key);
                      }}
                      title={favoriteModelKeys.includes(m.key) ? 'Remove from favorites' : 'Pin to favorites'}
                      style={{ cursor: 'pointer', padding: 2 }}
                    >
                      <Star
                        size={15}
                        fill={favoriteModelKeys.includes(m.key) ? '#f59e0b' : 'none'}
                        color={favoriteModelKeys.includes(m.key) ? '#f59e0b' : 'var(--md-sys-color-outline)'}
                      />
                    </span>
                  )}
                  {isSel && <Check size={18} style={{ flexShrink: 0, marginTop: 2 }} />}
              </button>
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
            {(['all', 'favorites', 'free', 'offline'] as const).map((fm) => (
              <button
                key={fm}
                className={`m3-chip ${filterMode === fm ? 'active' : ''}`}
                style={{ height: 30, borderRadius: 9999, textTransform: 'capitalize' }}
                onClick={() => setFilterMode(fm)}
              >
                {fm === 'favorites' ? `★ Starred (${favoriteModelKeys.length})` : fm}
              </button>
            ))}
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
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '18px 22px' }}>
          {filterMode !== 'favorites' && favoritesList.length > 0 &&
            renderGroup(
              'Starred Favorites',
              'Your pinned go-to models.',
              favoritesList,
              <Star size={18} color="#f59e0b" />
            )}

          {renderGroup(
            'Recommended Free Cloud Models (No Login Needed)',
            'Top picks for coding, screenshots, and huge projects.',
            recommendedCloud,
            <Globe size={18} color="var(--md-sys-color-primary)" />
          )}

          {renderGroup(
            '100% Unlimited Offline (Installed on Your PC)',
            'Runs on your computer. Each installed model shows the tools and context size Ollama reports.',
            offlineLocal,
            <Cpu size={18} color="var(--md-sys-color-tertiary)" />
          )}

          {(filterMode === 'all' || filterMode === 'offline') && catalogState && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <HardDrive size={18} color="var(--md-sys-color-primary)" />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                      Download Bigger Free Local Models (Unlimited on Your PC)
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--md-sys-color-on-surface-variant)' }}>
                      Detected {catalogState.totalRamGb} GB RAM · Save folder: <code>{catalogState.modelsDir}</code>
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
                              className="m3-icon-btn"
                              style={{ width: 26, height: 26 }}
                              title={`Remove ${item.tag} from disk`}
                              onClick={async () => {
                                await window.gravityAPI.deleteLocalModel(item.tag).catch(() => {});
                                loadCatalog();
                                onModelsUpdated?.();
                              }}
                            >
                              <Trash2 size={13} />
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

          {renderGroup(
            'Connected Extra Cloud Accounts',
            'Added from Accounts & Settings (OpenRouter, Google AI Studio, Groq).',
            extraProviders,
            <Sparkles size={18} color="var(--md-sys-color-primary)" />
          )}

          {renderGroup(
            'More Free Experimental Cloud Models',
            'Additional built-in free options if you want to explore.',
            otherFreeCloud,
            <Globe size={18} color="var(--md-sys-color-secondary)" />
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
              Tip: <strong>DeepSeek V4.1 Flash Free</strong> has zero data retention and works great as
              your everyday default.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
