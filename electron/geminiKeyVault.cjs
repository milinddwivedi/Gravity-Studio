const fs = require('fs');
const path = require('path');

let electronSafeStorage = null;
try {
  const electron = require('electron');
  if (electron && electron.safeStorage) {
    electronSafeStorage = electron.safeStorage;
  }
} catch {}

const DEFAULT_VAULT_PATH = path.resolve(__dirname, '..', 'data', 'gemini-keys.vault.json');

function maskApiKey(rawKey) {
  const s = String(rawKey || '').trim();
  if (!s) return '••••';
  if (s.length < 10) return '••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function canEncryptWithOS() {
  try {
    return Boolean(electronSafeStorage && typeof electronSafeStorage.isEncryptionAvailable === 'function' && electronSafeStorage.isEncryptionAvailable());
  } catch {
    return false;
  }
}

function encryptSecret(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (canEncryptWithOS()) {
    try {
      const buf = electronSafeStorage.encryptString(clean);
      return 'dpapi:' + buf.toString('base64');
    } catch {}
  }
  return clean;
}

function decryptSecret(stored) {
  const s = String(stored || '');
  if (!s) return '';
  if (s.startsWith('dpapi:')) {
    if (canEncryptWithOS()) {
      try {
        const buf = Buffer.from(s.slice(6), 'base64');
        return electronSafeStorage.decryptString(buf);
      } catch {
        return '';
      }
    }
    return '';
  }
  return s;
}

class GeminiKeyVault {
  constructor(opts = {}) {
    this.vaultPath = opts.vaultPath || DEFAULT_VAULT_PATH;
    this.data = {
      version: 1,
      activeKeyId: null,
      paidAutoFallback: false,
      alwaysResetToFreeOnLaunch: true,
      keys: []
    };
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(this.vaultPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.vaultPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.data = {
            version: 1,
            activeKeyId: parsed.activeKeyId || null,
            paidAutoFallback: Boolean(parsed.paidAutoFallback),
            alwaysResetToFreeOnLaunch:
              parsed.alwaysResetToFreeOnLaunch === undefined
                ? true
                : Boolean(parsed.alwaysResetToFreeOnLaunch),
            keys: Array.isArray(parsed.keys) ? parsed.keys : []
          };
        }
      }
    } catch {}
    this._sortEntries();
  }

  _save() {
    try {
      this._sortEntries();
      const dir = path.dirname(this.vaultPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.vaultPath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch {}
  }

  _sortEntries() {
    this.data.keys.sort((a, b) => {
      const ta = a.tier === 'paid' ? 1 : 0;
      const tb = b.tier === 'paid' ? 1 : 0;
      if (ta !== tb) return ta - tb;
      return (a.addedAt || 0) - (b.addedAt || 0);
    });
  }

  _findEntry(keyId) {
    return this.data.keys.find((k) => k.id === keyId) || null;
  }

  _toPublicEntry(k) {
    return {
      id: k.id,
      label: k.label,
      tier: k.tier === 'paid' ? 'paid' : 'free',
      maskedKey: k.maskedKey || '••••',
      source: k.source || 'manual',
      addedAt: k.addedAt || 0,
      lastUsedAt: k.lastUsedAt || null,
      cooldownUntil: k.cooldownUntil && k.cooldownUntil > Date.now() ? k.cooldownUntil : null,
      lastError: k.lastError || null,
      isActive: k.id === this.data.activeKeyId
    };
  }

  getPublicState() {
    this._sortEntries();
    const active = this._findEntry(this.data.activeKeyId);
    return {
      keys: this.data.keys.map((k) => this._toPublicEntry(k)),
      activeKeyId: active ? active.id : null,
      activeTier: active ? (active.tier === 'paid' ? 'paid' : 'free') : null,
      activeLabel: active ? active.label : null,
      paidAutoFallback: Boolean(this.data.paidAutoFallback),
      alwaysResetToFreeOnLaunch: Boolean(this.data.alwaysResetToFreeOnLaunch)
    };
  }

  getActiveRawKey() {
    const active = this._findEntry(this.data.activeKeyId);
    if (!active) return { entry: null, rawKey: null };
    const rawKey = decryptSecret(active.secret);
    if (!rawKey) return { entry: active, rawKey: null };
    return { entry: this._toPublicEntry(active), rawKey };
  }

  getRawKeyByTier(tier) {
    const targetTier = tier === 'paid' ? 'paid' : 'free';
    const match = this.data.keys.find((k) => (k.tier === 'paid' ? 'paid' : 'free') === targetTier);
    if (!match) return { entry: null, rawKey: null };
    const rawKey = decryptSecret(match.secret);
    if (!rawKey) return { entry: this._toPublicEntry(match), rawKey: null };
    return { entry: this._toPublicEntry(match), rawKey };
  }

  bootstrapFromEnv(env = process.env) {
    const envRaw = String(env.GOOGLE_GENERATIVE_AI_API_KEY || env.GEMINI_API_KEY || '').trim();
    if (this.data.keys.length === 0 && envRaw.length >= 10) {
      const entry = {
        id: 'gk-env-free-1',
        label: 'Gemini Free (Saved)',
        tier: 'free',
        maskedKey: maskApiKey(envRaw),
        secret: encryptSecret(envRaw),
        source: 'env',
        addedAt: Date.now(),
        lastUsedAt: Date.now(),
        cooldownUntil: null,
        lastError: null
      };
      this.data.keys.push(entry);
      this.data.activeKeyId = entry.id;
      this._save();
    }

    if (this.data.alwaysResetToFreeOnLaunch) {
      const cur = this._findEntry(this.data.activeKeyId);
      const firstFree = this.data.keys.find((k) => k.tier !== 'paid');
      if ((!cur || cur.tier === 'paid') && firstFree) {
        this.data.activeKeyId = firstFree.id;
        firstFree.lastUsedAt = Date.now();
        this._save();
      }
    }

    const activeRes = this.getActiveRawKey();
    return {
      activeEntry: activeRes.entry,
      rawKey: activeRes.rawKey,
      state: this.getPublicState()
    };
  }

  addKey({ key, label, tier = 'free', activateNow = false }) {
    const cleanKey = String(key || '').trim();
    if (cleanKey.length < 10) {
      throw new Error('Gemini API key looks too short (expected >= 10 characters)');
    }
    const cleanTier = tier === 'paid' ? 'paid' : 'free';

    // Deduplicate by decrypted raw key
    let existing = null;
    for (const item of this.data.keys) {
      if (decryptSecret(item.secret) === cleanKey) {
        existing = item;
        break;
      }
    }

    const existingSameTierCount = this.data.keys.filter((k) => (k.tier === 'paid' ? 'paid' : 'free') === cleanTier).length;
    const defaultLabel =
      cleanTier === 'paid'
        ? existingSameTierCount === 0
          ? 'Gemini Paid'
          : `Gemini Paid #${existingSameTierCount + 1}`
        : `Gemini Free #${existingSameTierCount + 1}`;
    const finalLabel = String(label || '').trim() || existing?.label || defaultLabel;

    let targetEntry;
    if (existing) {
      existing.label = finalLabel;
      existing.tier = cleanTier;
      existing.maskedKey = maskApiKey(cleanKey);
      existing.secret = encryptSecret(cleanKey);
      existing.cooldownUntil = null;
      existing.lastError = null;
      targetEntry = existing;
    } else {
      targetEntry = {
        id: `gk-${cleanTier}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: finalLabel,
        tier: cleanTier,
        maskedKey: maskApiKey(cleanKey),
        secret: encryptSecret(cleanKey),
        source: 'manual',
        addedAt: Date.now(),
        lastUsedAt: null,
        cooldownUntil: null,
        lastError: null
      };
      this.data.keys.push(targetEntry);
    }

    const currentActive = this._findEntry(this.data.activeKeyId);
    const shouldActivate =
      Boolean(activateNow) ||
      !currentActive ||
      (cleanTier === 'free' && currentActive.tier === 'paid' && false); // keep explicit Paid if already on Paid unless activateNow

    // Also auto-activate when adding a Free key and NO key was active (already handled by !currentActive),
    // or if adding a Free key while activeKeyId is invalid. Never switch off Free -> Paid automatically on add unless activateNow=true.
    let activated = false;
    if (Boolean(activateNow) || !currentActive || (cleanTier === 'free' && !this.data.keys.some((k) => k.id === this.data.activeKeyId))) {
      this.data.activeKeyId = targetEntry.id;
      targetEntry.lastUsedAt = Date.now();
      activated = true;
    }

    this._save();
    return {
      entry: this._toPublicEntry(targetEntry),
      rawKey: decryptSecret(targetEntry.secret),
      activated,
      state: this.getPublicState()
    };
  }

  setActiveKey(keyId) {
    const target = this._findEntry(keyId);
    if (!target) {
      throw new Error('Selected Gemini API key was not found');
    }
    const rawKey = decryptSecret(target.secret);
    if (!rawKey) {
      throw new Error('Could not decrypt the selected Gemini API key on this machine');
    }
    target.cooldownUntil = null;
    target.lastError = null;
    target.lastUsedAt = Date.now();
    this.data.activeKeyId = target.id;
    this._save();
    return {
      entry: this._toPublicEntry(target),
      rawKey,
      state: this.getPublicState()
    };
  }

  removeKey(keyId) {
    const idx = this.data.keys.findIndex((k) => k.id === keyId);
    if (idx === -1) {
      return { activeEntry: null, rawKey: null, activeChanged: false, state: this.getPublicState() };
    }
    const wasActive = this.data.activeKeyId === keyId;
    this.data.keys.splice(idx, 1);
    this._sortEntries();

    let nextActive = null;
    if (wasActive) {
      nextActive =
        this.data.keys.find((k) => k.tier !== 'paid') || this.data.keys[0] || null;
      this.data.activeKeyId = nextActive ? nextActive.id : null;
      if (nextActive) nextActive.lastUsedAt = Date.now();
    } else {
      nextActive = this._findEntry(this.data.activeKeyId);
    }

    this._save();
    return {
      activeEntry: nextActive ? this._toPublicEntry(nextActive) : null,
      rawKey: nextActive ? decryptSecret(nextActive.secret) : null,
      activeChanged: wasActive,
      state: this.getPublicState()
    };
  }

  updatePolicy({ paidAutoFallback, alwaysResetToFreeOnLaunch } = {}) {
    if (typeof paidAutoFallback === 'boolean') {
      this.data.paidAutoFallback = paidAutoFallback;
    }
    if (typeof alwaysResetToFreeOnLaunch === 'boolean') {
      this.data.alwaysResetToFreeOnLaunch = alwaysResetToFreeOnLaunch;
    }
    this._save();
    return this.getPublicState();
  }

  markKeyQuotaExhausted(keyId, cooldownMs = 20 * 60 * 1000, errorText = '') {
    const target = this._findEntry(keyId);
    if (!target) return this.getPublicState();
    target.cooldownUntil = Date.now() + Math.max(60000, Number(cooldownMs) || 20 * 60 * 1000);
    target.lastError = String(errorText || 'Quota or rate limit reached').slice(0, 180);
    this._save();
    return this.getPublicState();
  }

  pickNextAvailableKey({ allowPaid = false, excludeKeyId = null } = {}) {
    this._sortEntries();
    const now = Date.now();
    const isUsable = (k) =>
      k.id !== excludeKeyId &&
      (!k.cooldownUntil || k.cooldownUntil <= now) &&
      Boolean(decryptSecret(k.secret));

    const freeCandidate = this.data.keys.find((k) => k.tier !== 'paid' && isUsable(k)) || null;
    const paidStandby = this.data.keys.find((k) => k.tier === 'paid' && isUsable(k)) || null;

    if (freeCandidate) {
      freeCandidate.lastUsedAt = now;
      this.data.activeKeyId = freeCandidate.id;
      this._save();
      return {
        switched: true,
        entry: this._toPublicEntry(freeCandidate),
        rawKey: decryptSecret(freeCandidate.secret),
        tier: 'free',
        hasPaidStandby: Boolean(paidStandby),
        paidKeyId: paidStandby?.id || null,
        paidLabel: paidStandby?.label || null,
        state: this.getPublicState()
      };
    }

    if (allowPaid && this.data.paidAutoFallback && paidStandby) {
      paidStandby.lastUsedAt = now;
      this.data.activeKeyId = paidStandby.id;
      this._save();
      return {
        switched: true,
        entry: this._toPublicEntry(paidStandby),
        rawKey: decryptSecret(paidStandby.secret),
        tier: 'paid',
        hasPaidStandby: true,
        paidKeyId: paidStandby.id,
        paidLabel: paidStandby.label,
        state: this.getPublicState()
      };
    }

    return {
      switched: false,
      entry: null,
      rawKey: null,
      tier: null,
      hasPaidStandby: Boolean(paidStandby),
      paidKeyId: paidStandby?.id || null,
      paidLabel: paidStandby?.label || null,
      state: this.getPublicState()
    };
  }
}

module.exports = {
  GeminiKeyVault,
  maskApiKey
};
