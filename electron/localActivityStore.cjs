const fs = require('fs');
const path = require('path');

function createLocalActivityStore(filePath) {
  const readAll = () => {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  };
  const writeAll = (sessions) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const temporary = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(sessions, null, 2), 'utf8');
    fs.renameSync(temporary, filePath);
  };

  return {
    loadSession(sessionID) {
      const records = readAll()[sessionID];
      return Array.isArray(records) ? records : [];
    },
    upsert(sessionID, activity) {
      if (!sessionID || !activity?.id) return [];
      const sessions = readAll();
      const records = Array.isArray(sessions[sessionID]) ? sessions[sessionID] : [];
      const index = records.findIndex((item) => item.id === activity.id);
      const next = { ...activity };
      if (next.status === 'error') next.status = 'failed';
      if (index < 0) records.push(next);
      else records[index] = { ...records[index], ...next, startedAt: records[index].startedAt || next.startedAt };
      sessions[sessionID] = records.slice(-120);
      writeAll(sessions);
      return sessions[sessionID];
    },
    recoverInterrupted(now = Date.now()) {
      const sessions = readAll();
      let changed = false;
      for (const [sessionID, records] of Object.entries(sessions)) {
        if (!Array.isArray(records)) continue;
        sessions[sessionID] = records.map((activity) => {
          if (activity?.status !== 'running') return activity;
          changed = true;
          return { ...activity, status: 'interrupted', error: 'Gravity Studio closed before this action finished. It was not replayed.', updatedAt: now };
        });
      }
      if (changed) writeAll(sessions);
      return changed;
    }
  };
}

module.exports = { createLocalActivityStore };
