// Boost level: which of the current level's kanji can be pushed toward Guru now.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { levelBoostPlan } from '../js/level-boost.js';
import { startSubject, GURU } from '../js/srs.js';

const H = 3600 * 1000;
const now = Date.UTC(2026, 11, 19, 12);
const kanji = (c, level) => ({ id: `k-${c}`, type: 'kanji', level, characters: c });
const deck = [kanji('一', 4), kanji('二', 4), kanji('三', 4), kanji('四', 4), kanji('五', 4), kanji('六', 3),
  { id: 'v-x', type: 'vocabulary', level: 4, characters: 'x' }];

test('splits the level kanji into unstarted, ready now and waiting', () => {
  const progress = new Map([
    ['k-一', { ...startSubject('k-一', 'kanji', 4, now - 50 * H), stage: GURU, nextReviewAt: now + 99 * H }],
    // 2-day step, reviewed 30 h ago: past halfway, ready although due in 18 h
    ['k-二', { ...startSubject('k-二', 'kanji', 4, now - 60 * H), stage: 4, lastReviewedAt: now - 30 * H, nextReviewAt: now + 18 * H }],
    // learned 1 h ago: 4-hour step, halfway in 1 h
    ['k-三', startSubject('k-三', 'kanji', 4, now - 1 * H)],
    // already due
    ['k-四', { ...startSubject('k-四', 'kanji', 4, now - 10 * H), nextReviewAt: now - H }],
  ]);
  const plan = levelBoostPlan(deck, 4, progress, now);
  assert.deepEqual(plan.below.map((s) => s.characters), ['二', '三', '四', '五']);
  assert.deepEqual(plan.unstarted.map((s) => s.characters), ['五']);
  assert.deepEqual(plan.ready.map((s) => s.characters).sort(), ['二', '四']);
  assert.equal(plan.nextReadyAt, now + 1 * H);
});

test('a level with every kanji at Guru has nothing to boost', () => {
  const progress = new Map(deck.filter((s) => s.type === 'kanji' && s.level === 4)
    .map((s) => [s.id, { ...startSubject(s.id, 'kanji', 4, now - 99 * H), stage: GURU }]));
  const plan = levelBoostPlan(deck, 4, progress, now);
  assert.equal(plan.below.length, 0);
  assert.equal(plan.nextReadyAt, null);
});
