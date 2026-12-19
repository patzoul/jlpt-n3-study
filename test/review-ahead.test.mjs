// Review ahead: which cards not yet due may be brought forward.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isAheadEligible, startSubject, applyReview, BURNED } from '../js/srs.js';

const H = 3600 * 1000;
const now = Date.UTC(2026, 11, 19, 12);

test('a card due within 12 hours and halfway through its interval can be reviewed ahead', () => {
  // Stage 4 has a 2-day interval: reviewed 40 h ago, due in 8 h.
  const card = { ...startSubject('k-王', 'kanji', 1, now - 60 * H), stage: 4, lastReviewedAt: now - 40 * H, nextReviewAt: now + 8 * H };
  assert.equal(isAheadEligible(card, now), true);
});

test('a card due later than 12 hours from now is left alone', () => {
  const card = { ...startSubject('k-王', 'kanji', 1, now - 100 * H), stage: 5, lastReviewedAt: now - 100 * H, nextReviewAt: now + 13 * H };
  assert.equal(isAheadEligible(card, now), false);
});

test('a card just learned is not asked again straight away', () => {
  const fresh = startSubject('k-王', 'kanji', 1, now - 1 * H); // due in 3 h, 1 h of 4 gone
  assert.equal(isAheadEligible(fresh, now), false);
  const later = startSubject('k-王', 'kanji', 1, now - 2 * H); // 2 h of 4 gone
  assert.equal(isAheadEligible(later, now), true);
});

test('due, burned and unstarted cards are not review-ahead cards', () => {
  const due = { ...startSubject('k-王', 'kanji', 1, now - 5 * H) };
  assert.equal(isAheadEligible(due, now), false, 'already due: a normal review');
  const burned = { ...applyReview(startSubject('k-王', 'kanji', 1, now - 10 * H), 0, now - 3 * H), stage: BURNED, nextReviewAt: null };
  assert.equal(isAheadEligible(burned, now), false);
  assert.equal(isAheadEligible(undefined, now), false);
});
