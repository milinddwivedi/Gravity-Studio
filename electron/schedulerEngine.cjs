'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const SCHEDULES_FILE = path.join(DATA_DIR, 'schedules.json');

function ensureDir(dir) {
  try {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  } catch {}
}

function computeNextRunAt(schedule, now = Date.now()) {
  if (!schedule || schedule.enabled === false) return null;
  if (schedule.kind === 'once') {
    const t = Number(schedule.runAt || 0);
    return t > now ? t : null;
  }
  if (schedule.kind === 'interval') {
    const mins = Math.max(1, Number(schedule.everyMinutes || 60));
    const base = Number(schedule.lastRunAt || schedule.createdAt || now);
    let next = base + mins * 60_000;
    if (next <= now) next = now + mins * 60_000;
    return next;
  }
  if (schedule.kind === 'daily' || schedule.kind === 'weekly') {
    const [hhStr, mmStr] = String(schedule.dailyTime || '09:00').split(':');
    const hh = Math.min(23, Math.max(0, Number(hhStr) || 9));
    const mm = Math.min(59, Math.max(0, Number(mmStr) || 0));
    const allowedDays =
      schedule.kind === 'weekly' && Array.isArray(schedule.daysOfWeek) && schedule.daysOfWeek.length > 0
        ? new Set(schedule.daysOfWeek.map((d) => Number(d) % 7))
        : null;
    for (let offset = 0; offset <= 7; offset++) {
      const d = new Date(now + offset * 86_400_000);
      d.setHours(hh, mm, 0, 0);
      if (d.getTime() <= now) continue;
      if (allowedDays && !allowedDays.has(d.getDay())) continue;
      return d.getTime();
    }
    return now + 86_400_000;
  }
  return null;
}

class SchedulerEngine {
  constructor({ dataDir = DATA_DIR, onTrigger = null, onChange = null } = {}) {
    this.dataDir = dataDir;
    this.filePath = path.join(dataDir, 'schedules.json');
    this.onTrigger = typeof onTrigger === 'function' ? onTrigger : null;
    this.onChange = typeof onChange === 'function' ? onChange : null;
    this.schedules = [];
    this.timer = null;
    this.runningIds = new Set();
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.schedules = Array.isArray(parsed?.schedules) ? parsed.schedules : [];
      } else {
        this.schedules = [];
      }
    } catch {
      this.schedules = [];
    }
  }

  save() {
    ensureDir(this.dataDir);
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, schedules: this.schedules }, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
    if (this.onChange) {
      try { this.onChange(this.list()); } catch {}
    }
  }

  list(projectDir = '') {
    const clean = String(projectDir || '').trim().toLowerCase();
    return this.schedules
      .filter((s) => !clean || String(s.projectDir || '').toLowerCase() === clean)
      .map((s) => ({ ...s, isRunning: this.runningIds.has(s.id) }))
      .sort((a, b) => (a.nextRunAt || Infinity) - (b.nextRunAt || Infinity));
  }

  create(payload = {}) {
    const title = String(payload.title || '').trim();
    const prompt = String(payload.prompt || '').trim();
    if (!title || !prompt) {
      return { ok: false, error: 'Title and prompt are required.' };
    }
    const kind = ['once', 'interval', 'daily', 'weekly'].includes(payload.kind) ? payload.kind : 'daily';
    const now = Date.now();
    const item = {
      id: `sched-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: title.slice(0, 80),
      prompt,
      projectDir: String(payload.projectDir || '').trim(),
      kind,
      everyMinutes: Math.max(1, Number(payload.everyMinutes || 60)),
      dailyTime: /^\d{2}:\d{2}$/.test(String(payload.dailyTime || '')) ? payload.dailyTime : '09:00',
      daysOfWeek: Array.isArray(payload.daysOfWeek) ? payload.daysOfWeek.map(Number) : [1, 2, 3, 4, 5],
      runAt: payload.runAt ? Number(payload.runAt) : null,
      mode: ['auto', 'fast', 'orchestrated'].includes(payload.mode) ? payload.mode : 'auto',
      permissionPreset: ['review', 'auto'].includes(payload.permissionPreset) ? payload.permissionPreset : 'auto',
      enabled: payload.enabled !== false,
      createdAt: now,
      updatedAt: now,
      lastRunAt: null,
      nextRunAt: null,
      logs: []
    };
    item.nextRunAt = computeNextRunAt(item, now);
    this.schedules.unshift(item);
    this.save();
    return { ok: true, schedule: item };
  }

  update(id, patch = {}) {
    const idx = this.schedules.findIndex((s) => s.id === id);
    if (idx < 0) return { ok: false, error: 'Schedule not found.' };
    const next = { ...this.schedules[idx], ...patch, id, updatedAt: Date.now() };
    next.nextRunAt = computeNextRunAt(next, Date.now());
    this.schedules[idx] = next;
    this.save();
    return { ok: true, schedule: next };
  }

  toggle(id, enabled) {
    const idx = this.schedules.findIndex((s) => s.id === id);
    if (idx < 0) return { ok: false, error: 'Schedule not found.' };
    const nextEnabled = typeof enabled === 'boolean' ? enabled : !this.schedules[idx].enabled;
    return this.update(id, { enabled: nextEnabled });
  }

  remove(id) {
    const before = this.schedules.length;
    this.schedules = this.schedules.filter((s) => s.id !== id);
    if (this.schedules.length === before) return { ok: false, error: 'Schedule not found.' };
    this.save();
    return { ok: true };
  }

  async runNow(id) {
    const item = this.schedules.find((s) => s.id === id);
    if (!item) return { ok: false, error: 'Schedule not found.' };
    if (this.runningIds.has(id)) return { ok: false, error: 'This schedule is already running.' };
    const started = Date.now();
    this.runningIds.add(id);
    this.save();
    let ok = false;
    let summary = '';
    try {
      if (this.onTrigger) {
        const res = await this.onTrigger({ ...item });
        ok = Boolean(res?.ok !== false);
        summary = String(res?.summary || (ok ? 'Completed successfully.' : res?.error || 'Run failed.')).slice(0, 300);
      } else {
        ok = true;
        summary = 'Triggered (no executor attached).';
      }
    } catch (err) {
      ok = false;
      summary = String(err?.message || err).slice(0, 300);
    } finally {
      this.runningIds.delete(id);
      const finished = Date.now();
      const idx = this.schedules.findIndex((s) => s.id === id);
      if (idx >= 0) {
        const cur = this.schedules[idx];
        const logs = [
          { at: finished, ok, durationMs: finished - started, summary },
          ...(Array.isArray(cur.logs) ? cur.logs : [])
        ].slice(0, 10);
        const updated = {
          ...cur,
          lastRunAt: finished,
          updatedAt: finished,
          enabled: cur.kind === 'once' ? false : cur.enabled,
          logs
        };
        updated.nextRunAt = computeNextRunAt(updated, finished);
        this.schedules[idx] = updated;
        this.save();
      }
    }
    return { ok, summary };
  }

  async tick(now = Date.now()) {
    const due = this.schedules.filter(
      (s) => s.enabled !== false && s.nextRunAt && s.nextRunAt <= now && !this.runningIds.has(s.id)
    );
    for (const s of due) {
      void this.runNow(s.id);
    }
    return due.length;
  }

  start(intervalMs = 30_000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick(Date.now());
    }, intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = {
  SchedulerEngine,
  computeNextRunAt,
  SCHEDULES_FILE
};
