// How long each level took, and how long the rest will.
//
// A level is finished when enough of its kanji have reached Guru, which is
// what unlocks the next one. Each kanji's record keeps when it first got there
// (`passedAt`), so the dates are worked out from progress already saved.

const DAY = 86400000;
const RECENT_LEVELS = 5;
// Apprentice I to Guru I with no misses: 4h + 8h + 24h + 48h.
const MIN_LEVEL_MS = 84 * 3600000;

/**
 * Levels reached so far, in order: { level, startedAt, finishedAt, ms }.
 * A level starts when the one before it finishes; level 1 starts with its
 * first lesson. finishedAt and ms are null while a level is under way, and any
 * value is null when the saved progress cannot tell.
 */
export function levelHistory({ subjects, progressById, level, levels, threshold }) {
  const kanji = new Map();
  const firstStart = new Map();
  subjects.forEach((subject) => {
    const progress = progressById.get(subject.id);
    if (subject.type === 'kanji') {
      if (!kanji.has(subject.level)) kanji.set(subject.level, { total: 0, passed: [] });
      const entry = kanji.get(subject.level);
      entry.total += 1;
      if (progress?.passedAt) entry.passed.push(progress.passedAt);
    }
    if (progress?.startedAt) {
      firstStart.set(
        subject.level,
        Math.min(firstStart.get(subject.level) ?? Infinity, progress.startedAt)
      );
    }
  });

  const history = [];
  let previousFinish = null;
  for (let number = 1; number <= Math.min(level, levels); number += 1) {
    const { total, passed } = kanji.get(number) || { total: 0, passed: [] };
    passed.sort((a, b) => a - b);
    const needed = Math.max(1, Math.ceil(total * threshold - 1e-9));
    const startedAt = previousFinish ?? firstStart.get(number) ?? null;

    let finishedAt = null;
    if (passed.length >= needed) {
      finishedAt = passed[needed - 1];
    } else if (number < level && passed.length) {
      // Passed under a lower threshold than the one set now.
      finishedAt = passed[passed.length - 1];
    }
    // The last level has none after it, so only its kanji can say it is done.
    if (number === level && level < levels) finishedAt = null;
    if (finishedAt !== null && startedAt !== null) {
      finishedAt = Math.max(finishedAt, startedAt);
    }

    history.push({
      level: number,
      startedAt,
      finishedAt,
      ms: finishedAt !== null && startedAt !== null ? finishedAt - startedAt : null,
    });
    previousFinish = finishedAt;
  }
  return history;
}

/** Time per level, time left, and the finish date for the whole syllabus. */
export function estimateLevels({
  history, levels, totalItems, newPerDay, now = Date.now(),
}) {
  const done = history.filter((entry) => entry.ms !== null);
  const recent = done.slice(-RECENT_LEVELS);
  // Nothing finished yet: assume the daily allowance is used in full.
  const perLevel = recent.length
    ? recent.reduce((sum, entry) => sum + entry.ms, 0) / recent.length
    : newPerDay > 0
      ? Math.max(MIN_LEVEL_MS, (totalItems / levels / newPerDay) * DAY)
      : null;

  const current = history[history.length - 1];
  const finished = current.level === levels && current.finishedAt !== null;
  const spentOnCurrent = current.startedAt === null ? 0 : now - current.startedAt;
  const start = history[0].startedAt;

  let msLeft = null;
  if (finished) {
    msLeft = 0;
  } else if (perLevel !== null) {
    msLeft = Math.max(0, perLevel - spentOnCurrent) + (levels - current.level) * perLevel;
  }
  const finishAt = finished ? current.finishedAt : msLeft === null ? null : now + msLeft;

  return {
    basis: recent.length,
    perLevel,
    finished,
    levelsLeft: finished ? 0 : levels - current.level + 1,
    msLeft,
    finishAt,
    msTotal: finishAt === null ? null : finishAt - (start ?? now),
  };
}

/** "18 hours", "4.5 days", "23 days" */
export function formatDays(ms) {
  if (ms < DAY) {
    const hours = Math.round(ms / 3600000);
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  }
  const days = ms < 10 * DAY ? Math.round((ms / DAY) * 10) / 10 : Math.round(ms / DAY);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}
