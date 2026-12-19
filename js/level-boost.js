// Boost level: what can be done right now to get the current level's kanji
// to Guru sooner. Only kanji count toward a level-up, so only kanji are here.
//
// Two things help: starting the level's kanji you have not learned yet, and
// reviewing early the ones on their way to Guru. Early means at least half of
// the card's interval has passed (see isAheadEligible), with no 12-hour limit:
// a kanji on its 2-day step can be reviewed after a day.

import { GURU, isAheadEligible, isDue } from './srs.js';

/**
 * @param {Array} subjects the whole deck
 * @param {number} level the current level
 * @param {Map} progressById
 * @returns {{
 *   below: Array,      level kanji not yet at Guru
 *   unstarted: Array,  of those, never learned
 *   ready: Array,      of those, due now or reviewable early
 *   nextReadyAt: number|null  when the next started one becomes reviewable
 * }}
 */
export function levelBoostPlan(subjects, level, progressById, now = Date.now()) {
  const below = subjects.filter((subject) => subject.type === 'kanji' && subject.level === level
    && !((progressById.get(subject.id)?.stage || 0) >= GURU));
  const unstarted = below.filter((subject) => !progressById.has(subject.id));
  const started = below.filter((subject) => progressById.has(subject.id));
  const ready = started.filter((subject) => {
    const progress = progressById.get(subject.id);
    return isDue(progress, now) || isAheadEligible(progress, now, Infinity);
  });
  let nextReadyAt = null;
  started.forEach((subject) => {
    if (ready.includes(subject)) return;
    const progress = progressById.get(subject.id);
    if (!progress.nextReviewAt) return;
    const since = progress.lastReviewedAt ?? progress.startedAt ?? now;
    const at = since + (progress.nextReviewAt - since) / 2;
    if (nextReadyAt === null || at < nextReadyAt) nextReadyAt = at;
  });
  return { below, unstarted, ready, nextReadyAt };
}
