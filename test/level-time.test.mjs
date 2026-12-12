import { test } from 'node:test';
import assert from 'node:assert/strict';

import { levelHistory, estimateLevels, formatDays } from '../js/level-time.js';

const DAY = 86400000;
const T0 = Date.UTC(2026, 8, 1);
const day = (n) => T0 + n * DAY;

// Two kanji-only levels of ten, plus a third.
const subjects = [1, 2, 3].flatMap((level) =>
  Array.from({ length: 10 }, (_, i) => ({ id: `k${level}-${i}`, type: 'kanji', level })));
const progress = (passes) => new Map(Object.entries(passes).flatMap(([level, days]) =>
  days.map((d, i) => [`k${level}-${i}`, {
    startedAt: day(level === '1' ? 0 : 1), passedAt: d === null ? null : day(d),
  }])));
const history = (passes, level, overrides = {}) => levelHistory({
  subjects, progressById: progress(passes), level, levels: 3, threshold: 0.9, ...overrides,
});

const NINE_BY_8 = [4, 4, 4, 5, 5, 6, 6, 7, 8, 30];

test('a level ends when 90% of its kanji have passed, and the next starts then', () => {
  const result = history({ 1: NINE_BY_8, 2: [10, 10, 11, 11, 12, 12, 13, 14, 20, null] }, 3);
  assert.deepEqual(result.map((l) => l.ms), [8 * DAY, 12 * DAY, null]);
  assert.equal(result[2].startedAt, day(20));
});

test('the level under way has no finish', () => {
  const result = history({ 1: NINE_BY_8 }, 2);
  assert.equal(result.length, 2);
  assert.equal(result[1].finishedAt, null);
});

test('the last level finishes once its kanji have passed', () => {
  const passes = { 1: NINE_BY_8, 2: Array(10).fill(15), 3: Array(10).fill(21) };
  const result = history(passes, 3);
  assert.equal(result[2].ms, 6 * DAY);
  const estimate = estimateLevels({
    history: result, levels: 3, totalItems: 30, newPerDay: 10, now: day(40),
  });
  assert.equal(estimate.finished, true);
  assert.equal(estimate.msLeft, 0);
  assert.equal(estimate.msTotal, 21 * DAY);
});

test('a level passed under a lower threshold still has a time', () => {
  const result = history({ 1: NINE_BY_8.slice(0, 9) }, 2, { threshold: 1 });
  assert.equal(result[0].ms, 8 * DAY);
});

test('the estimate uses finished levels and credits time on the current one', () => {
  const estimate = estimateLevels({
    history: history({ 1: NINE_BY_8 }, 2), levels: 3, totalItems: 30, newPerDay: 10, now: day(11),
  });
  // 8 days a level: 5 left of level 2, then 8 for level 3.
  assert.equal(estimate.msLeft, 13 * DAY);
  assert.equal(estimate.msTotal, 24 * DAY);
  assert.equal(estimate.levelsLeft, 2);
});

test('a current level that has overrun adds nothing negative', () => {
  const estimate = estimateLevels({
    history: history({ 1: NINE_BY_8 }, 2), levels: 3, totalItems: 30, newPerDay: 10, now: day(50),
  });
  assert.equal(estimate.msLeft, 8 * DAY);
});

test('before any level is finished it goes by the daily allowance', () => {
  const fresh = levelHistory({
    subjects, progressById: new Map(), level: 1, levels: 3, threshold: 0.9,
  });
  const at = (totalItems, newPerDay) => estimateLevels({
    history: fresh, levels: 3, totalItems, newPerDay, now: T0,
  });
  assert.equal(at(210, 10).msTotal, 21 * DAY);
  assert.equal(at(30, 100).msTotal, 10.5 * DAY, 'kanji need 3.5 days to reach Guru');
  assert.equal(at(210, 0).msTotal, null);
});

test('durations read naturally', () => {
  assert.equal(formatDays(18 * 3600000), '18 hours');
  assert.equal(formatDays(4.52 * DAY), '4.5 days');
  assert.equal(formatDays(DAY), '1 day');
  assert.equal(formatDays(23.4 * DAY), '23 days');
});
