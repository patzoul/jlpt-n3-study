import {
  loadContent, allSubjects, getSubject, getManifest, isUnlocked, blockingKanji,
  levelProgress, questionsFor, aliasIds, applyMeaningEdits,
  similarGroups,
} from './content.js';
import {
  filterGroups, groupsForMissed, lookalikesOf, similarGroupsHtml,
} from './similar-view.js';
import { checkAnswer, answersFor } from './answer.js';
import {
  STAGE_GROUPS, GURU, BURNED, applyReview, startSubject, isDue, isAheadEligible, stageName,
  stageGroup, stageInfo,
} from './srs.js';
import * as store from './store.js';
import { toKana } from './kana.js';
import { renderStats } from './stats.js';
import { lessonPlan } from './lesson-order.js';
import { levelBoostPlan } from './level-boost.js';
import { renderExam } from './exam-view.js';
import * as sync from './sync.js';

const state = {
  settings: { ...store.DEFAULT_SETTINGS },
  progress: new Map(),
  level: 1,
  streak: { count: 0, lastDate: null },
  daily: { newStarted: 0, reviewsDone: 0 },
  session: null,
  syncError: null,
  browse: { type: 'all', level: 'all', stage: 'all', query: '', similar: false },
};

// --------------------------------------------------------------- utilities

const $ = (selector) => document.querySelector(selector);

function todayKey(date = new Date()) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shuffle(list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function relativeTime(timestamp) {
  if (timestamp === null || timestamp === undefined) {
    return '—';
  }
  const diff = timestamp - Date.now();
  const abs = Math.abs(diff);
  const minute = 60000;
  const hour = 3600000;
  const day = 86400000;
  let text;
  if (abs < minute) text = 'less than a minute';
  else if (abs < hour) text = `${Math.round(abs / minute)} min`;
  else if (abs < day) text = `${Math.round(abs / hour)} hr`;
  else text = `${Math.round(abs / day)} days`;
  return diff <= 0 ? 'now' : `in ${text}`;
}

function typeLabel(type) {
  return { kanji: 'Kanji', vocabulary: 'Vocabulary', grammar: 'Grammar' }[type] || type;
}

// ----------------------------------------------------------------- queries

function dueSubjects(now = Date.now()) {
  return allSubjects().filter((subject) => isDue(state.progress.get(subject.id), now));
}

function currentLevelBoost(now = Date.now()) {
  return levelBoostPlan(allSubjects(), state.level, state.progress, now);
}

/** Cards not yet due that Review ahead may bring forward. */
function aheadSubjects(now = Date.now()) {
  return allSubjects().filter((subject) => isAheadEligible(state.progress.get(subject.id), now));
}

/** Every card that can be started now, in the order to teach it. */
function availableLessons() {
  const waiting = allSubjects().filter(
    (subject) =>
      !state.progress.has(subject.id) && isUnlocked(subject, state.level, state.progress)
  );
  return lessonPlan(waiting, allSubjects(), state.progress);
}

function reviewsRemainingToday() {
  return Math.max(0, state.settings.reviewsPerDay - state.daily.reviewsDone);
}

/** Today's new-card allowance: the daily setting plus any boost for today. */
function newAllowanceToday() {
  return state.settings.newPerDay + (state.daily.boost || 0);
}

function lessonsRemainingToday() {
  return Math.max(0, newAllowanceToday() - state.daily.newStarted);
}

function nextReviewTime() {
  let soonest = null;
  state.progress.forEach((progress) => {
    if (progress.stage > 0 && progress.stage < BURNED && progress.nextReviewAt) {
      if (soonest === null || progress.nextReviewAt < soonest) {
        soonest = progress.nextReviewAt;
      }
    }
  });
  return soonest;
}

function stageCounts() {
  const counts = Object.fromEntries(STAGE_GROUPS.map((group) => [group, 0]));
  state.progress.forEach((progress) => {
    if (progress.stage > 0) {
      counts[stageGroup(progress.stage)] += 1;
    }
  });
  return counts;
}

// ----------------------------------------------------------------- session

function buildSession(mode) {
  const askReading = state.settings.askReading;
  let subjects;

  if (mode === 'review' || mode === 'ahead') {
    const cap = reviewsRemainingToday();
    if (cap <= 0) {
      return null;
    }
    // Ahead: soonest due first, so a capped session takes the closest ones.
    subjects = mode === 'review'
      ? shuffle(dueSubjects()).slice(0, cap)
      : aheadSubjects().sort((a, b) => state.progress.get(a.id).nextReviewAt
        - state.progress.get(b.id).nextReviewAt).slice(0, cap);
    mode = 'review';
  } else if (mode === 'level') {
    // Boost level: teach the level's unstarted kanji if any, else review
    // early the ones on their way to Guru. Neither is held to the daily caps.
    const plan = currentLevelBoost();
    if (plan.unstarted.length) {
      subjects = plan.unstarted;
      mode = 'lesson';
    } else {
      subjects = plan.ready;
      mode = 'review';
    }
  } else {
    const cap = Math.min(lessonsRemainingToday(), state.settings.lessonBatchSize);
    if (cap <= 0) {
      return null;
    }
    subjects = availableLessons().slice(0, cap);
  }

  if (!subjects.length) {
    return null;
  }

  const queue = [];
  subjects.forEach((subject) => {
    questionsFor(subject, askReading).forEach((question) => {
      queue.push({ subjectId: subject.id, kind: question.kind });
    });
  });

  return {
    mode,
    subjects: subjects.map((subject) => subject.id),
    queue: mode === 'review' ? shuffle(queue) : queue,
    total: queue.length,
    wrong: new Map(),
    done: new Set(),
    log: [],
    correct: 0,
    incorrect: 0,
    teaching: mode === 'lesson' ? 0 : -1,
    current: null,
    revealed: false,
  };
}

async function submitAnswer(raw) {
  const session = state.session;
  const item = session.current;
  if (!item || session.revealed || session.checking) {
    return;
  }
  const subject = getSubject(item.subjectId);
  const correct = checkAnswer(subject, item.kind, raw);
  if (correct === null) {
    return;
  }

  // Finishing an item saves it before the result shows, which takes a moment.
  // A second Enter in that moment must not count the same answer again: it
  // used to, and dropped the next question from the queue unasked.
  session.checking = true;
  try {
    await gradeAnswer(session, item, subject, correct, raw);
  } finally {
    session.checking = false;
  }

  if (correct && state.settings.autoAdvance) {
    setTimeout(() => {
      if (state.session === session && session.revealed) {
        advance();
      }
    }, 700);
  }
}

async function gradeAnswer(session, item, subject, correct, raw) {
  session.log.push({
    subjectId: subject.id,
    type: subject.type,
    kind: item.kind,
    correct,
    at: Date.now(),
    level: subject.level,
  });

  if (correct) {
    session.correct += 1;
    session.done.add(`${item.subjectId}:${item.kind}`);
    session.queue.shift();
    await maybeCompleteSubject(subject);
  } else {
    session.incorrect += 1;
    session.wrong.set(item.subjectId, (session.wrong.get(item.subjectId) || 0) + 1);
    // Put it back a few places so it comes round again this session.
    const [failed] = session.queue.splice(0, 1);
    const position = Math.min(session.queue.length, 3 + Math.floor(Math.random() * 4));
    session.queue.splice(position, 0, failed);
  }

  session.revealed = true;
  session.lastCorrect = correct;
  session.lastAnswer = raw;
  renderSession();
}

/** When every question for a subject is answered, write its SRS update. */
async function maybeCompleteSubject(subject) {
  const session = state.session;
  const questions = questionsFor(subject, state.settings.askReading);
  const finished = questions.every((question) =>
    session.done.has(`${subject.id}:${question.kind}`)
  );
  if (!finished) {
    return;
  }

  const wrong = session.wrong.get(subject.id) || 0;
  const existing = state.progress.get(subject.id);

  // A lesson only introduces the item: it lands at Apprentice I whether or not
  // the closing quiz went smoothly. Reviews are what move it up the ladder.
  const updated = session.mode === 'lesson' || !existing
    ? startSubject(subject.id, subject.type, subject.level)
    : applyReview(existing, wrong);

  state.progress.set(subject.id, updated);
  await store.putProgress(updated);

  if (session.mode === 'review') {
    state.daily = await store.bumpDaily(todayKey(), 'reviewsDone');
  } else {
    state.daily = await store.bumpDaily(todayKey(), 'newStarted');
  }
}

function advance() {
  const session = state.session;
  if (!session || !session.revealed || session.checking) {
    return;   // Enter and the Next button can land together; move on once
  }
  session.revealed = false;
  session.lastCorrect = null;
  if (!session.queue.length) {
    finishSession();
    return;
  }
  session.current = session.queue[0];
  renderSession();
}

async function finishSession() {
  const session = state.session;
  await store.logReviews(session.log);
  await touchStreak();
  await maybeLevelUp();
  state.session = { ...session, finished: true };
  render();

  // Push the session to the other devices in the background. A failure here is
  // not worth interrupting the summary screen for — the next sync catches up.
  backgroundSync();
}

// --------------------------------------------------------------------- sync

let syncInFlight = null;
let syncRequestedAgain = false;
let lastSyncAt = 0;

// Switching away and straight back should not hit the server every time.
const RESUME_SYNC_GAP_MS = 10 * 1000;

function sessionInProgress() {
  return Boolean(state.session && !state.session.finished);
}

/**
 * Sync without blocking anything. Only one runs at a time: a request made
 * while one is running becomes a single follow-up run, so its result covers
 * everything done up to that point.
 */
function backgroundSync() {
  if (!sync.isConfigured(state.syncConfig)) {
    return Promise.resolve(null);
  }
  if (syncInFlight) {
    syncRequestedAgain = true;
    return syncInFlight;
  }
  syncInFlight = (async () => {
    let pulled = false;
    let result = null;
    do {
      syncRequestedAgain = false;
      result = await sync.syncQuietly();
      lastSyncAt = Date.now();
      pulled = pulled || Boolean(result && result.pulledChanges);
    } while (syncRequestedAgain);

    state.syncError = result?.error || null;
    if (result && !result.error) {
      await hydrate();
      // Redraw only between sessions; doing it mid-answer would wipe what is
      // being typed. A session picks up the merged state as it goes anyway.
      if (pulled && !sessionInProgress()) {
        render();
      }
    }
    showSyncState();
    return result;
  })().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

function lastSyncedText() {
  const at = state.syncConfig?.lastSyncedAt;
  if (!at) {
    return 'never';
  }
  const when = new Date(at).toLocaleString([], {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
  return `${sync.timeAgo(at)} (${when})`;
}

function syncCodeText() {
  return state.syncConfig?.code || 'shown after the next sync';
}

/**
 * Say so when sync is failing, and keep the time of the last one current.
 * Only touches its own elements, so it never disturbs what is being typed,
 * and waits for a session to end rather than shifting the page mid-answer.
 */
function showSyncState() {
  if (sessionInProgress()) {
    return;
  }
  const failing = Boolean(state.syncError && state.syncConfig);
  const onSettings = location.hash === '#settings' && !state.session;

  // Settings shows the error beside the sync buttons instead.
  const notice = $('#syncNotice');
  notice.hidden = !failing || onSettings;
  $('#syncNoticeText').textContent = failing
    ? `Not syncing: ${state.syncError} Last synced ${lastSyncedText()}. `
      + 'Your progress is saved on this device.'
    : '';

  const last = $('#lastSynced');
  if (last) {
    last.textContent = lastSyncedText();
  }
  const code = $('#syncCode');
  if (code) {
    code.textContent = syncCodeText();
  }
  const status = $('#syncStatus');
  if (status && failing) {
    status.textContent = state.syncError;
    status.className = 'muted bad';
  } else if (status?.classList.contains('bad')) {
    status.textContent = '';
    status.className = 'muted';
  }
}

/**
 * An app left open in the background (an installed iPhone app especially)
 * does not reload when you come back to it, so pull on return instead.
 */
function syncOnReturn() {
  if (document.visibilityState !== 'visible') {
    return;
  }
  if (sessionInProgress() || Date.now() - lastSyncAt < RESUME_SYNC_GAP_MS) {
    return;
  }
  backgroundSync();
}

async function touchStreak() {
  const today = todayKey();
  const streak = state.streak;
  if (streak.lastDate === today) {
    return;
  }
  const yesterday = todayKey(new Date(Date.now() - 86400000));
  streak.count = streak.lastDate === yesterday ? streak.count + 1 : 1;
  streak.lastDate = today;
  await store.saveStreak(streak);
}

async function maybeLevelUp() {
  const manifest = getManifest();
  let levelled = false;
  while (state.level < manifest.levels) {
    const progress = levelProgress(
      state.level, state.progress, state.settings.levelUpThreshold
    );
    if (!progress.canLevelUp) {
      break;
    }
    state.level += 1;
    levelled = true;
  }
  if (levelled) {
    await store.saveLevel(state.level);
  }
  return levelled;
}

// ------------------------------------------------------------------ render

function render() {
  const view = location.hash.replace('#', '') || 'dashboard';
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.view === view);
  });
  $('#levelBadge').textContent = `Level ${state.level}`;
  document.body.classList.toggle('hide-furigana', !state.settings.showFurigana);
  showSyncState();

  const root = $('#view');
  if (state.session) {
    // Covers the in-progress session and the end-of-session summary.
    renderSession();
    return;
  }

  switch (view) {
    case 'lessons': root.innerHTML = lessonsView(); break;
    case 'reviews': root.innerHTML = reviewsView(); break;
    case 'browse': renderBrowse(root); return;
    case 'stats': renderStats(root, state); return;
    case 'exam':
      renderExam(root, {
        subjects: allSubjects,
        progress: () => state.progress,
        afterRender: (scope) => bindSentenceReveal(scope),
      });
      return;
    case 'settings': root.innerHTML = settingsView(); bindSettings(); return;
    default: root.innerHTML = dashboardView();
  }
  bindCommon();
}

function statCard(label, value, hint = '') {
  return `<article class="stat">
    <p class="stat-label">${escapeHtml(label)}</p>
    <p class="stat-value">${escapeHtml(value)}</p>
    ${hint ? `<p class="stat-hint">${escapeHtml(hint)}</p>` : ''}
  </article>`;
}

function dashboardView() {
  const due = dueSubjects().length;
  const lessons = availableLessons().length;
  const reviewCap = reviewsRemainingToday();
  const lessonCap = lessonsRemainingToday();
  const counts = stageCounts();
  const manifest = getManifest();
  const progress = levelProgress(
    state.level, state.progress, state.settings.levelUpThreshold
  );
  const started = state.progress.size;
  const total = allSubjects().length;
  const next = nextReviewTime();

  const forecast = buildForecast(24);
  const forecastMax = Math.max(1, ...forecast.map((slot) => slot.count));

  return `
  <section class="grid stats-grid">
    ${statCard('Reviews due', Math.min(due, reviewCap), due > reviewCap ? `${due} due, ${reviewCap} left in today's cap` : `next ${relativeTime(next)}`)}
    ${statCard('Lessons ready', Math.min(lessons, lessonCap), `${lessonCap} of ${newAllowanceToday()} new left today${state.daily.boost ? ` (boosted +${state.daily.boost})` : ''}`)}
    ${statCard('Level', `${state.level} / ${manifest.levels}`, `${progress.passed}/${progress.total} kanji at Guru`)}
    ${statCard('Streak', `${state.streak.count} d`, `${started} of ${total} items started`)}
  </section>

  <section class="card">
    <div class="card-head">
      <h2>Today</h2>
      <div class="button-row">
        <button class="primary" data-action="start-review" ${due && reviewCap ? '' : 'disabled'}>
          Review ${Math.min(due, reviewCap) || ''}
        </button>
        <button class="secondary" data-action="start-lesson" ${lessons && lessonCap ? '' : 'disabled'}>
          Learn ${Math.min(lessons, lessonCap, state.settings.lessonBatchSize) || ''}
        </button>
        ${boostButton(lessons, lessonCap)}
        ${aheadButton(due, reviewCap)}
      </div>
    </div>
    <p class="muted">${dashboardMessage(due, reviewCap, lessons, lessonCap, next)}</p>
    ${boostNote()}
    ${aheadNote(due, reviewCap)}
    <div class="bar-stack">
      ${STAGE_GROUPS.map((group) => {
        const value = counts[group];
        const width = started ? (value / started) * 100 : 0;
        return `<div class="bar-seg stage-${group}" style="width:${width}%" title="${group}: ${value}"></div>`;
      }).join('')}
    </div>
    <ul class="legend">
      ${STAGE_GROUPS.map((group) => `<li><span class="dot stage-${group}"></span>${group} <strong>${counts[group]}</strong></li>`).join('')}
    </ul>
  </section>

  <section class="card">
    <h2>Next 24 hours</h2>
    <div class="forecast">
      ${forecast.map((slot) => `
        <div class="forecast-col" title="${slot.count} reviews at ${slot.label}">
          <div class="forecast-bar" style="height:${(slot.count / forecastMax) * 100}%"></div>
          <span class="forecast-label">${slot.label}</span>
        </div>`).join('')}
    </div>
    <p class="muted">${forecast.reduce((sum, slot) => sum + slot.count, 0)} reviews arriving in the next 24 hours.</p>
  </section>

  <section class="card">
    <h2>Level ${state.level} progress</h2>
    <div class="progress-track"><div class="progress-fill" style="width:${Math.round(progress.ratio * 100)}%"></div></div>
    <p class="muted">
      ${progress.passed} of ${progress.total} level kanji have reached Guru.
      You level up at ${Math.round(state.settings.levelUpThreshold * 100)}%.
    </p>
    ${levelBoostHtml(progress)}
  </section>`;
}

/**
 * Boost level: the fastest next step toward this level's Guru target, with
 * a line saying what it will do, or when it can next help.
 */
function levelBoostHtml(progress) {
  if (progress.canLevelUp) return '';
  const plan = currentLevelBoost();
  const needed = Math.ceil(progress.total * state.settings.levelUpThreshold) - progress.passed;
  let action = '';
  let line;
  if (plan.unstarted.length) {
    action = `Learn ${plan.unstarted.length} level kanji`;
    line = `${plan.unstarted.length} of this level's kanji are not started yet. Learning them now is the biggest
      step: each needs about 3.5 days of reviews to reach Guru. This lesson does not use up your daily allowance.`;
  } else if (plan.ready.length) {
    action = `Review ${plan.ready.length} level kanji now`;
    line = `Reviews this level's kanji that are at least halfway to their next review, so each step toward
      Guru comes sooner. They count as normal reviews.`;
  } else if (plan.nextReadyAt) {
    line = `Nothing to boost right now: this level's kanji are all early in their wait. The next one can be
      reviewed early ${relativeTime(plan.nextReadyAt)}.`;
  } else {
    return '';
  }
  return `
    <div class="level-boost">
      <p class="muted"><strong>${needed} more kanji</strong> to reach Guru for level ${state.level + 1}. ${line}</p>
      ${action ? `<button class="primary" data-action="start-level">Boost level: ${action}</button>` : ''}
    </div>`;
}

function dashboardMessage(due, reviewCap, lessons, lessonCap, next) {
  if (due && reviewCap) {
    return `${Math.min(due, reviewCap)} reviews waiting. Clearing them keeps the schedule honest.`;
  }
  if (due && !reviewCap) {
    return `You have hit today's review cap of ${state.settings.reviewsPerDay}. Raise it in Settings if you want to keep going.`;
  }
  if (lessons && lessonCap) {
    return 'No reviews due. Good time to take on new material.';
  }
  if (!lessons && !due) {
    return `All caught up. Your next review is ${relativeTime(next)}. New words unlock as their kanji reach Guru, so there is nothing new to learn until then.`;
  }
  return `Today's new-card cap of ${newAllowanceToday()} is used up. Next review ${relativeTime(next)}. Boost to learn more today.`;
}

/**
 * Raises today's new-card allowance by one lesson, for today only. Offered
 * while there are unlocked cards the allowance does not reach.
 */
function boostButton(lessons, lessonCap) {
  // Nothing to add when the allowance already covers every unlocked card.
  if (lessons <= lessonCap) return '';
  return `<button class="secondary" data-action="boost" title="Adds ${state.settings.lessonBatchSize} new cards to today's allowance only">
    Boost +${state.settings.lessonBatchSize}
  </button>`;
}

/**
 * Review ahead: offered once nothing is due, for cards due within 12 hours
 * that are at least halfway through their interval. They count as normal
 * reviews.
 */
function aheadButton(due, reviewCap) {
  const ahead = due ? 0 : aheadSubjects().length;
  if (!ahead || !reviewCap) return '';
  return `<button class="secondary" data-action="start-ahead" title="Review cards due in the next 12 hours now">
    Review ahead ${Math.min(ahead, reviewCap)}
  </button>`;
}

function aheadNote(due, reviewCap) {
  if (due || !reviewCap || !aheadSubjects().length) return '';
  return `<p class="muted">Review ahead brings forward cards due in the next 12 hours that are at least halfway
    to their review time. They count as normal reviews, so you reach Guru sooner, but a card answered early
    is a little more likely to be forgotten later.</p>`;
}

function boostNote() {
  const boost = state.daily.boost || 0;
  if (!boost) return '';
  return `<p class="muted">Boosted today by ${boost} new cards. Each new card comes back for about 4 reviews
    over the next 4 days, so expect roughly ${boost * 4} extra reviews. Tomorrow the allowance is back to ${state.settings.newPerDay}.</p>`;
}

function buildForecast(hours) {
  const now = Date.now();
  const slots = [];
  for (let hour = 0; hour < hours; hour += 1) {
    const start = now + hour * 3600000;
    slots.push({
      label: new Date(start).getHours().toString().padStart(2, '0'),
      count: 0,
    });
  }
  state.progress.forEach((progress) => {
    if (!progress.nextReviewAt || progress.stage >= BURNED) {
      return;
    }
    const offset = Math.floor((progress.nextReviewAt - now) / 3600000);
    if (offset >= 0 && offset < hours) {
      slots[offset].count += 1;
    } else if (progress.nextReviewAt <= now) {
      slots[0].count += 1;
    }
  });
  return slots;
}

function lessonsView() {
  const lessons = availableLessons();
  const cap = lessonsRemainingToday();
  const byType = { kanji: [], vocabulary: [], grammar: [] };
  lessons.forEach((subject) => byType[subject.type].push(subject));

  const locked = allSubjects().filter(
    (subject) =>
      subject.level <= state.level
      && !state.progress.has(subject.id)
      && !isUnlocked(subject, state.level, state.progress)
  );

  return `
  <section class="card">
    <div class="card-head">
      <h2>Lessons</h2>
      <div class="button-row">
        <button class="primary" data-action="start-lesson" ${lessons.length && cap ? '' : 'disabled'}>
          Start ${Math.min(lessons.length, cap, state.settings.lessonBatchSize)}
        </button>
        ${boostButton(lessons.length, cap)}
      </div>
    </div>
    <p class="muted">
      ${lessons.length} items are unlocked and unstarted.
      ${cap} of today's ${newAllowanceToday()} new-card allowance is left.
    </p>
    ${boostNote()}
    <div class="grid three">
      ${Object.entries(byType).map(([type, items]) => `
        <div class="mini-card">
          <p class="stat-label">${typeLabel(type)}</p>
          <p class="stat-value">${items.length}</p>
          <p class="stat-hint">${items.slice(0, 6).map((s) => escapeHtml(s.characters)).join(' ') || '—'}</p>
        </div>`).join('')}
    </div>
  </section>

  <section class="card">
    <h2>Waiting on kanji</h2>
    <p class="muted">${locked.length} words in your levels are held back until their kanji reach Guru.</p>
    <ul class="item-list">
      ${locked.slice(0, 12).map((subject) => `
        <li>
          <span class="jp">${escapeHtml(subject.characters)}</span>
          <span class="muted">${escapeHtml(subject.primaryMeaning)}</span>
          <span class="chips">${blockingKanji(subject, state.progress).map((c) => `<span class="chip">${escapeHtml(c)}</span>`).join('')}</span>
        </li>`).join('') || '<li class="muted">Nothing is blocked right now.</li>'}
    </ul>
  </section>`;
}

function reviewsView() {
  const due = dueSubjects();
  const cap = reviewsRemainingToday();
  const grouped = { kanji: 0, vocabulary: 0, grammar: 0 };
  due.forEach((subject) => { grouped[subject.type] += 1; });

  return `
  <section class="card">
    <div class="card-head">
      <h2>Reviews</h2>
      <div class="button-row">
        <button class="primary" data-action="start-review" ${due.length && cap ? '' : 'disabled'}>
          Start ${Math.min(due.length, cap)}
        </button>
        ${aheadButton(due.length, cap)}
      </div>
    </div>
    <p class="muted">
      ${due.length} items are due. Today's cap leaves room for ${cap}.
      ${state.settings.askReading ? 'Each item asks for meaning and reading.' : 'Each item asks for meaning only.'}
    </p>
    ${aheadNote(due.length, cap)}
    <div class="grid three">
      ${Object.entries(grouped).map(([type, count]) => `
        <div class="mini-card">
          <p class="stat-label">${typeLabel(type)}</p>
          <p class="stat-value">${count}</p>
        </div>`).join('')}
    </div>
  </section>

  <section class="card">
    <h2>Coming up</h2>
    <ul class="item-list">
      ${[...state.progress.values()]
        .filter((p) => p.nextReviewAt && p.stage < BURNED && p.nextReviewAt > Date.now())
        .sort((a, b) => a.nextReviewAt - b.nextReviewAt)
        .slice(0, 10)
        .map((p) => {
          const subject = getSubject(p.id);
          if (!subject) return '';
          return `<li>
            <span class="jp">${escapeHtml(subject.characters)}</span>
            <span class="muted">${escapeHtml(subject.primaryMeaning)}</span>
            <span class="chip stage-${stageGroup(p.stage)}">${escapeHtml(stageName(p.stage))}</span>
            <span class="muted">${escapeHtml(relativeTime(p.nextReviewAt))}</span>
          </li>`;
        }).join('') || '<li class="muted">Nothing scheduled yet.</li>'}
    </ul>
  </section>`;
}

// ---------------------------------------------------------- session render

function renderSession() {
  const session = state.session;
  const root = $('#view');

  if (session.finished) {
    root.innerHTML = summaryView(session);
    bindCommon();
    return;
  }

  if (session.mode === 'lesson' && session.teaching >= 0 && session.teaching < session.subjects.length) {
    root.innerHTML = teachView(session);
    bindCommon();
    return;
  }

  if (!session.current) {
    session.current = session.queue[0];
  }
  const subject = getSubject(session.current.subjectId);
  const kind = session.current.kind;
  const answeredTotal = session.done.size;
  const percent = Math.round((answeredTotal / session.total) * 100);

  root.innerHTML = `
  <section class="session">
    <div class="session-bar">
      <div class="session-fill" style="width:${percent}%"></div>
    </div>
    <div class="session-meta">
      <span>${session.queue.length} left</span>
      <span class="ok">${session.correct} correct</span>
      <span class="bad">${session.incorrect} missed</span>
      <button class="link" data-action="end-session">End session</button>
    </div>

    <div class="prompt-card type-${subject.type} ${session.revealed ? (session.lastCorrect ? 'correct' : 'incorrect') : ''}">
      <p class="prompt-type">${typeLabel(subject.type)} — ${kind === 'meaning' ? 'meaning' : 'reading'}</p>
      <p class="prompt-characters ${subject.characters.length > 6 ? 'long' : ''}">${escapeHtml(subject.characters)}</p>
      ${kind === 'reading' && subject.type === 'vocabulary' ? '' : ''}
    </div>

    <form id="answerForm" class="answer-form" autocomplete="off">
      <input id="answerInput" class="answer-input ${kind === 'reading' ? 'kana' : ''}"
             type="text" placeholder="${kind === 'meaning' ? 'meaning in English' : 'reading in romaji or kana'}"
             ${session.revealed ? 'readonly' : ''} />
      <button class="primary" type="submit">${session.revealed ? 'Next' : 'Check'}</button>
    </form>

    ${session.revealed ? feedbackBlock(subject, kind, session) : '<p class="muted hint">Press Enter to check. Readings can be typed in romaji; nn gives ん, du gives づ.</p>'}
  </section>`;

  bindSessionEvents();
}

function feedbackBlock(subject, kind, session) {
  const answers = answersFor(subject, kind);
  return `
  <div class="feedback ${session.lastCorrect ? 'ok' : 'bad'}">
    <p class="feedback-head">${session.lastCorrect ? 'Correct' : 'Not quite'} — ${escapeHtml(answers.join(', '))}</p>
    ${subjectDetail(subject)}
  </div>`;
}

function subjectDetail(subject) {
  const parts = [];

  if (subject.type === 'kanji') {
    parts.push(`<dl class="detail">
      <div><dt>Meanings</dt><dd>${escapeHtml(subject.meanings.join(', '))}</dd></div>
      ${subject.readingsOn.length ? `<div><dt>On'yomi</dt><dd class="jp">${escapeHtml(subject.readingsOn.join('、'))}</dd></div>` : ''}
      ${subject.readingsKun.length ? `<div><dt>Kun'yomi</dt><dd class="jp">${escapeHtml(subject.readingsKun.join('、'))}</dd></div>` : ''}
      ${subject.radicals.length ? `<div><dt>Radicals</dt><dd>${escapeHtml(subject.radicals.join(' + '))}</dd></div>` : ''}
      <div><dt>Strokes</dt><dd>${subject.strokes ?? '—'}</dd></div>
    </dl>`);
    if (subject.exampleWords.length) {
      parts.push(`<div class="examples"><p class="detail-head">Words using it</p>${
        subject.exampleWords.map((word) => `
          <p class="example-word">
            <span class="jp">${escapeHtml(word.characters)}</span>
            <span class="muted jp">${escapeHtml(word.reading)}</span>
            <span class="muted">${escapeHtml(word.meaning)}</span>
          </p>`).join('')
      }</div>`);
    }
    const lookalikes = lookalikesOf(similarGroups(), subject.characters);
    if (lookalikes.length) {
      parts.push(`<div class="examples"><p class="detail-head">Easy to mix up with</p>
        <p class="lookalikes">${lookalikes.map((member) => {
          const meaning = member.id ? getSubject(member.id)?.primaryMeaning : member.meaning;
          return `<span class="lookalike"><span class="jp">${escapeHtml(member.characters)}</span> ${escapeHtml(meaning || '')}</span>`;
        }).join('')}</p>
        ${sessionInProgress() ? '' : `<button type="button" class="link" data-similar="${escapeHtml(subject.characters)}">Compare them</button>`}
      </div>`);
    }
  }

  if (subject.type === 'vocabulary') {
    // A word with several readings lists what each reading means, unless you
    // have rewritten the meanings, which then stand for the whole card.
    const senses = subject.senses && !subject.edited
      ? subject.senses.map((sense) => `
      <div><dt class="jp">${escapeHtml(sense.reading)}</dt><dd>${escapeHtml(sense.meanings.join(', '))}</dd></div>`).join('')
      : `
      <div><dt>Reading</dt><dd class="jp">${escapeHtml((subject.readings || [subject.reading]).join('、'))}</dd></div>
      <div><dt>Meanings</dt><dd>${escapeHtml(subject.meanings.join(', '))}</dd></div>`;
    parts.push(`<dl class="detail">${senses}
      ${subject.componentKanji.length ? `<div><dt>Kanji</dt><dd class="jp">${escapeHtml(subject.componentKanji.join(' '))}</dd></div>` : ''}
    </dl>`);
    // For reference only: 魚 as a word is not read ぎょ, so these are not
    // accepted as answers unless the card lists them itself.
    const { on = [], kun = [] } = subject.kanjiReadings || {};
    if (on.length || kun.length) {
      parts.push(`<p class="detail-head">All readings of the kanji</p>
      <dl class="detail">
        ${on.length ? `<div><dt>On'yomi</dt><dd class="jp">${escapeHtml(on.join('、'))}</dd></div>` : ''}
        ${kun.length ? `<div><dt>Kun'yomi</dt><dd class="jp">${escapeHtml(kun.join('、'))}</dd></div>` : ''}
      </dl>`);
    }
  }

  if (subject.type === 'grammar') {
    parts.push(`<dl class="detail">
      <div><dt>Meanings</dt><dd>${escapeHtml(subject.meanings.join('; '))}</dd></div>
      ${subject.formation ? `<div><dt>Formation</dt><dd class="jp">${escapeHtml(subject.formation)}</dd></div>` : ''}
      ${subject.nuance ? `<div><dt>Nuance</dt><dd>${escapeHtml(subject.nuance)}</dd></div>` : ''}
    </dl>`);
  }

  parts.push(`<p class="meaning-tools">
      <button type="button" class="link" data-edit="open">Edit meanings</button>
      ${subject.edited ? '<span class="muted">· your wording</span>' : ''}
    </p>`);

  if (subject.examples && subject.examples.length) {
    parts.push(`<div class="examples"><p class="detail-head">Example${subject.examples.length > 1 ? 's' : ''}</p>${
      subject.examples.map((example) => `
        <blockquote class="example">
          <p class="jp sentence">${renderSentence(example, subject.characters)}</p>
          <p class="muted">${escapeHtml(example.en)}</p>
        </blockquote>`).join('')
    }</div>`);
  }

  return `<div class="subject-detail" data-detail-id="${escapeHtml(subject.id)}">${parts.join('')}</div>`;
}

// ------------------------------------------------------- editing meanings

/**
 * The "Edit meanings" link under a card's details, wherever they are shown:
 * a lesson, the answer to a review, or Browse. One listener for the page,
 * because the details are redrawn by several views.
 */
function onMeaningEditClick(event) {
  const compare = event.target.closest('[data-similar]');
  if (compare) {
    // Offered outside sessions only: leaving one drops its unsaved answers.
    if (!sessionInProgress()) {
      showSimilar(compare.dataset.similar);
    }
    return;
  }
  const button = event.target.closest('[data-edit]');
  const detail = button && button.closest('.subject-detail');
  if (!detail) {
    return;
  }
  const subject = getSubject(detail.dataset.detailId);
  switch (button.dataset.edit) {
    case 'open':
      openMeaningEditor(detail, subject);
      break;
    case 'cancel':
      refreshDetail(detail, subject);
      break;
    case 'save':
      saveMeanings(detail, subject, parseMeanings(detail.querySelector('textarea').value));
      break;
    case 'restore':
      saveMeanings(detail, subject, null);
      break;
  }
}

/** In the editor, Ctrl+Enter (or Cmd+Enter) saves and Escape cancels. */
function onMeaningEditKey(event) {
  const editor = event.target.closest && event.target.closest('.meaning-edit');
  if (!editor) {
    return;
  }
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    editor.querySelector('[data-edit="save"]').click();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    editor.querySelector('[data-edit="cancel"]').click();
  }
}

function openMeaningEditor(detail, subject) {
  const tools = detail.querySelector('.meaning-tools');
  const deck = subject.deckMeanings.join(subject.type === 'grammar' ? '; ' : ', ');
  const editor = document.createElement('div');
  editor.className = 'meaning-edit';
  editor.innerHTML = `
    <label class="detail-head" for="meaningEditor">Meanings, one per line or separated by commas</label>
    <textarea id="meaningEditor" rows="${Math.min(8, subject.meanings.length + 1)}"
              spellcheck="true">${escapeHtml(subject.meanings.join('\n'))}</textarea>
    <p class="muted hint">The first is the one lessons show. Answers are
      checked against all of them, and brackets mark an optional part, as in
      content(s).${subject.edited ? ` The deck says: ${escapeHtml(deck)}.` : ''}</p>
    <p class="hint" data-edit-error hidden></p>
    <div class="button-row">
      <button type="button" class="primary" data-edit="save">Save</button>
      <button type="button" class="secondary" data-edit="cancel">Cancel</button>
      ${subject.edited ? '<button type="button" class="link" data-edit="restore">Restore the deck’s wording</button>' : ''}
    </div>`;
  tools.replaceWith(editor);
  const textarea = editor.querySelector('textarea');
  textarea.focus();
  textarea.setSelectionRange(textarea.value.length, textarea.value.length);
}

/** Split what was typed into meanings: one per line, or comma-separated. */
function parseMeanings(text) {
  const pieces = [];
  let current = '';
  let depth = 0;
  // A comma inside brackets belongs to its meaning: "hand (e.g., clock)".
  for (const char of text) {
    if (char === '(') depth += 1;
    if (char === ')') depth = Math.max(0, depth - 1);
    if (char === '\n' || ((char === ',' || char === ';') && depth === 0)) {
      pieces.push(current);
      current = '';
      if (char === '\n') depth = 0;
    } else {
      current += char;
    }
  }
  pieces.push(current);
  const seen = new Set();
  return pieces
    .map((line) => line.trim().replace(/\s+/g, ' '))
    .filter((line) => {
      const key = line.toLowerCase();
      if (!line || seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

async function saveMeanings(detail, subject, meanings) {
  if (meanings && !meanings.length) {
    const error = detail.querySelector('[data-edit-error]');
    error.textContent = 'Write at least one meaning, or cancel.';
    error.hidden = false;
    return;
  }
  // Saving the deck's own wording is the same as restoring it.
  const same = meanings && meanings.join('\n') === subject.deckMeanings.join('\n');
  state.meaningEdits = await store.saveMeaningEdit(subject.id, same ? null : meanings);
  applyMeaningEdits(state.meaningEdits);
  refreshDetail(detail, subject);
  // A lesson card shows the main meaning above the details.
  const prompt = document.querySelector('.teaching .prompt-meaning');
  if (prompt) {
    prompt.textContent = subject.primaryMeaning;
  }
  backgroundSync();
}

function refreshDetail(detail, subject) {
  const holder = document.createElement('div');
  holder.innerHTML = subjectDetail(subject);
  const fresh = holder.firstElementChild;
  detail.replaceWith(fresh);
  bindSentenceReveal(fresh);
}

/** Mark the target word inside an example sentence. */
function highlight(sentence, target) {
  const safe = escapeHtml(sentence);
  const needle = escapeHtml(target);
  if (!needle || !safe.includes(needle)) {
    return safe;
  }
  return safe.split(needle).join(`<mark>${needle}</mark>`);
}

function ruby(text, reading) {
  // rp tags keep the reading legible if it is copied out, or read by a
  // browser with no ruby support.
  return `<ruby>${escapeHtml(text)}<rp>(</rp><rt>${escapeHtml(reading)}</rt><rp>)</rp></ruby>`;
}

/**
 * An example sentence with readings above the kanji, and the word being
 * studied marked. Falls back to plain text for the handful of sentences with
 * no furigana data.
 */
function renderSentence(example, target) {
  const segments = example.furigana;
  if (!Array.isArray(segments) || !segments.length) {
    return highlight(example.ja, target);
  }

  const start = target ? example.ja.indexOf(target) : -1;
  const end = start === -1 ? -1 : start + target.length;
  const overlaps = (from, to) => start !== -1 && from < end && to > start;

  let offset = 0;
  const html = segments.map(([text, reading]) => {
    const from = offset;
    const to = offset + text.length;
    offset = to;

    if (reading) {
      // A kanji run is atomic — its ruby cannot be split mid-word.
      const body = ruby(text, reading);
      return overlaps(from, to) ? `<mark>${body}</mark>` : body;
    }
    if (!overlaps(from, to)) {
      return escapeHtml(text);
    }
    // Plain kana can be split precisely, so the mark stops at the word edge
    // instead of swallowing the particle after it.
    const cut = (a, b) => text.slice(Math.max(0, a - from), Math.max(0, b - from));
    return [
      escapeHtml(cut(from, start)),
      `<mark>${escapeHtml(cut(Math.max(from, start), Math.min(to, end)))}</mark>`,
      escapeHtml(cut(Math.min(to, end), to)),
    ].join('');
  }).join('');

  return html;
}

function teachView(session) {
  const subject = getSubject(session.subjects[session.teaching]);
  const position = `${session.teaching + 1} / ${session.subjects.length}`;
  return `
  <section class="session">
    <div class="session-meta">
      <span>Lesson ${position}</span>
      <button class="link" data-action="end-session">End session</button>
    </div>
    <div class="prompt-card type-${subject.type} teaching">
      <p class="prompt-type">${typeLabel(subject.type)} — level ${subject.level}</p>
      <p class="prompt-characters ${subject.characters.length > 6 ? 'long' : ''}">${escapeHtml(subject.characters)}</p>
      <p class="prompt-reading jp">${escapeHtml(subject.type === 'vocabulary' ? (subject.readings || [subject.reading]).join('、') : (subject.primaryReading || subject.reading || ''))}</p>
      <p class="prompt-meaning">${escapeHtml(subject.primaryMeaning)}</p>
    </div>
    <div class="feedback">${subjectDetail(subject)}</div>
    <div class="button-row end">
      ${session.teaching > 0 ? '<button class="secondary" data-action="teach-prev">Back</button>' : ''}
      <button class="primary" data-action="teach-next">
        ${session.teaching + 1 === session.subjects.length ? 'Start quiz' : 'Next'}
      </button>
    </div>
  </section>`;
}

function summaryView(session) {
  const total = session.correct + session.incorrect;
  const accuracy = total ? Math.round((session.correct / total) * 100) : 100;
  const missed = [...session.wrong.keys()].map((id) => getSubject(id)).filter(Boolean);
  const lookalikes = groupsForMissed(similarGroups(), getSubject, missed);

  return `
  <section class="card">
    <h2>Session complete</h2>
    <div class="grid stats-grid">
      ${statCard('Answered', total)}
      ${statCard('Accuracy', `${accuracy}%`)}
      ${statCard('Subjects', session.subjects.length)}
      ${statCard('Level', state.level)}
    </div>
    ${missed.length ? `
      <h3>Worth another look</h3>
      <ul class="item-list">
        ${missed.map((subject) => `
          <li>
            <span class="jp">${escapeHtml(subject.characters)}</span>
            <span class="muted">${escapeHtml(subject.primaryMeaning)}</span>
            <span class="chip">${session.wrong.get(subject.id)} missed</span>
          </li>`).join('')}
      </ul>` : '<p class="muted">Everything correct on the first try.</p>'}
    ${lookalikes.length ? `
      <h3>Easy to mix up</h3>
      <p class="muted">Kanji you missed, or that are in words you missed, are outlined next to their look-alikes.</p>
      ${similarGroupsHtml(lookalikes, {
        progressOf: (id) => state.progress.get(id),
        stageLabel: stageGroup,
        interactive: false,
      })}` : ''}
    <div class="button-row">
      <button class="primary" data-action="continue">Back to dashboard</button>
      ${dueSubjects().length && reviewsRemainingToday() ? '<button class="secondary" data-action="start-review">Keep reviewing</button>' : ''}
    </div>
  </section>`;
}

// ------------------------------------------------------------------ browse

function renderBrowse(root) {
  const manifest = getManifest();
  const { type, level, stage, query, similar } = state.browse;
  const needle = query.trim().toLowerCase();
  const groups = similar ? filterGroups(similarGroups(), getSubject, { level, query }) : [];

  const items = allSubjects().filter((subject) => {
    if (type !== 'all' && subject.type !== type) return false;
    if (level !== 'all' && subject.level !== Number(level)) return false;
    const progress = state.progress.get(subject.id);
    if (stage !== 'all') {
      if (stage === 'unstarted' && progress) return false;
      if (stage !== 'unstarted' && (!progress || stageGroup(progress.stage) !== stage)) return false;
    }
    if (!needle) return true;
    return (
      subject.characters.includes(query)
      || (subject.readings || [subject.reading || '']).some((reading) => reading.includes(query))
      || subject.meanings.some((meaning) => meaning.toLowerCase().includes(needle))
    );
  });

  root.innerHTML = `
  <section class="card">
    <div class="filters">
      <label>Type
        <select data-filter="type">
          ${['all', 'kanji', 'vocabulary', 'grammar'].map((value) => `<option value="${value}" ${type === value ? 'selected' : ''}>${value === 'all' ? 'All' : typeLabel(value)}</option>`).join('')}
        </select>
      </label>
      <label>Level
        <select data-filter="level">
          <option value="all">All</option>
          ${Array.from({ length: manifest.levels }, (_, i) => i + 1).map((value) => `<option value="${value}" ${String(level) === String(value) ? 'selected' : ''}>${value}</option>`).join('')}
        </select>
      </label>
      <label>Stage
        <select data-filter="stage">
          ${['all', 'unstarted', ...STAGE_GROUPS].map((value) => `<option value="${value}" ${stage === value ? 'selected' : ''}>${value}</option>`).join('')}
        </select>
      </label>
      <label class="grow">Search
        <input type="search" data-filter="query" value="${escapeHtml(query)}" placeholder="kanji, reading or meaning" />
      </label>
      <button type="button" class="${similar ? 'primary' : 'secondary'} browse-mode" data-browse-similar
              aria-pressed="${similar}">Similar kanji</button>
    </div>
    ${similar ? `
    <p class="muted">${groups.length} ${groups.length === 1 ? 'group' : 'groups'} of kanji that are easy to mix up, each with a note on how to
      tell them apart. Tap one to see its card. Type and stage do not apply here.</p>
    ${similarGroupsHtml(groups, {
      progressOf: (id) => state.progress.get(id),
      stageLabel: stageGroup,
    })}` : `
    <p class="muted">${items.length} items</p>
    <div class="browse-grid">
      ${items.slice(0, 300).map((subject) => {
        const progress = state.progress.get(subject.id);
        const group = progress ? stageGroup(progress.stage) : 'unstarted';
        return `<button class="browse-item stage-${group} type-${subject.type}" data-subject="${escapeHtml(subject.id)}">
          <span class="jp">${escapeHtml(subject.characters)}</span>
          <span class="browse-meaning">${escapeHtml(subject.primaryMeaning)}</span>
          <span class="browse-level">L${subject.level}</span>
        </button>`;
      }).join('')}
    </div>
    ${items.length > 300 ? `<p class="muted">Showing the first 300 of ${items.length}. Narrow the filters to see more.</p>` : ''}`}
  </section>
  <section class="card" id="browseDetail" hidden></section>`;

  root.querySelectorAll('[data-filter]').forEach((control) => {
    const event = control.tagName === 'SELECT' ? 'change' : 'input';
    control.addEventListener(event, () => {
      state.browse[control.dataset.filter] = control.value;
      renderBrowse(root);
      if (event === 'input') {
        const field = root.querySelector('[data-filter="query"]');
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      }
    });
  });

  root.querySelector('[data-browse-similar]').addEventListener('click', () => {
    state.browse.similar = !state.browse.similar;
    if (state.browse.similar && state.browse.query) {
      state.browse.query = '';   // a search for one item rarely names its group
    }
    renderBrowse(root);
  });

  root.querySelectorAll('[data-subject]').forEach((button) => {
    button.addEventListener('click', () => showSubjectDetail(button.dataset.subject));
  });
}

/** Browse's look-alike groups, opened on the ones holding `characters`. */
function showSimilar(characters) {
  state.browse = { ...state.browse, similar: true, level: 'all', query: characters };
  state.session = null;
  if (location.hash === '#browse') {
    render();
  } else {
    location.hash = 'browse';
  }
}

function showSubjectDetail(id) {
  const subject = getSubject(id);
  const progress = state.progress.get(id);
  const panel = $('#browseDetail');
  panel.hidden = false;
  panel.innerHTML = `
    <div class="card-head">
      <h2 class="jp big">${escapeHtml(subject.characters)}</h2>
      <span class="chip stage-${progress ? stageGroup(progress.stage) : 'unstarted'}">
        ${progress ? escapeHtml(stageName(progress.stage)) : 'Not started'}
      </span>
    </div>
    <p class="muted">${typeLabel(subject.type)} · level ${subject.level}${
      progress ? ` · next review ${escapeHtml(relativeTime(progress.nextReviewAt))} · ${progress.reviewCount} reviews` : ''
    }</p>
    ${subjectDetail(subject)}`;
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------------------------------------------------------------- settings

function settingsView() {
  const s = state.settings;
  return `
  <section class="card">
    <h2>Daily limits</h2>
    <p class="muted">Caps reset at midnight local time. Today: ${state.daily.newStarted} new, ${state.daily.reviewsDone} reviews${state.daily.boost ? `, boosted by ${state.daily.boost} new` : ''}.
      Boost on the dashboard adds new cards for one day without changing these.</p>
    <div class="settings-grid">
      <label>New items per day
        <input type="number" min="0" max="200" data-setting="newPerDay" value="${s.newPerDay}" />
      </label>
      <label>Reviews per day
        <input type="number" min="0" max="1000" data-setting="reviewsPerDay" value="${s.reviewsPerDay}" />
      </label>
      <label>Items per lesson batch
        <input type="number" min="1" max="30" data-setting="lessonBatchSize" value="${s.lessonBatchSize}" />
      </label>
      <label>Level-up threshold (%)
        <input type="number" min="50" max="100" step="5" data-setting="levelUpThreshold" value="${Math.round(s.levelUpThreshold * 100)}" />
      </label>
    </div>
  </section>

  <section class="card">
    <h2>Reviews</h2>
    <label class="toggle">
      <input type="checkbox" data-setting="askReading" ${s.askReading ? 'checked' : ''} />
      <span>Ask for readings as well as meanings</span>
    </label>
    <label class="toggle">
      <input type="checkbox" data-setting="autoAdvance" ${s.autoAdvance ? 'checked' : ''} />
      <span>Advance automatically after a correct answer</span>
    </label>
    <label class="toggle">
      <input type="checkbox" data-setting="showFurigana" ${s.showFurigana ? 'checked' : ''} />
      <span>Show furigana above example sentences</span>
    </label>
    <p class="muted">
      With this off, readings stay hidden until you tap or hover a sentence —
      useful once you want the examples to be reading practice too.
    </p>
  </section>

  <section class="card">
    <h2>Sync across devices</h2>
    ${state.syncConfig
      ? `<p class="muted">
           Connected to <code>${escapeHtml(state.syncConfig.endpoint)}</code>.
           Last synced <span id="lastSynced">${escapeHtml(lastSyncedText())}</span>.
         </p>
         <p class="muted">
           Matching code: <strong id="syncCode" class="sync-code">${escapeHtml(syncCodeText())}</strong>.
           It should be the same on all your devices. If it is not, they use
           different passphrases or servers and do not share progress.
         </p>
         <p id="syncStatus" class="muted ${state.syncError ? 'bad' : ''}">${escapeHtml(state.syncError || '')}</p>
         <div class="button-row">
           <button class="primary" data-action="sync-now">Sync now</button>
           <button class="secondary" data-action="sync-off">Disconnect</button>
         </div>`
      : `<p class="muted">
           Your progress lives in this browser. Connect a sync server to share
           one schedule between your phone and your computer. Data is encrypted
           here before it is sent — the server cannot read it, and nobody can
           recover your passphrase if you lose it.
         </p>
         <div class="settings-grid">
           <label>Server address
             <input type="url" id="syncEndpoint" placeholder="https://jlpt-n3-sync.you.workers.dev" />
           </label>
           <label>Passphrase (12+ characters)
             <input type="password" id="syncPassphrase" placeholder="the same on every device" />
           </label>
         </div>
         <p id="syncStatus" class="muted"></p>
         <div class="button-row">
           <button class="primary" data-action="sync-connect">Connect</button>
         </div>
         <p class="muted">See <code>worker/README.md</code> for a one-off five-minute setup.</p>`}
  </section>

  <section class="card">
    <h2>Your data</h2>
    <p class="muted">Progress is stored in this browser only. Export it if you switch machines.</p>
    <div class="button-row">
      <button class="secondary" data-action="export">Export progress</button>
      <button class="secondary" data-action="import">Import progress</button>
      <button class="danger" data-action="reset">Reset all progress</button>
    </div>
    <input type="file" id="importFile" accept="application/json" hidden />
  </section>`;
}

function bindSettings() {
  document.querySelectorAll('[data-setting]').forEach((control) => {
    control.addEventListener('change', async () => {
      const key = control.dataset.setting;
      let value = control.type === 'checkbox' ? control.checked : Number(control.value);
      if (key === 'levelUpThreshold') {
        value = Math.min(1, Math.max(0.5, value / 100));
      }
      state.settings = { ...state.settings, [key]: value };
      await store.saveSettings(state.settings);
    });
  });

  $('[data-action="export"]').addEventListener('click', async () => {
    const payload = await store.exportAll();
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `jlpt-n3-progress-${todayKey()}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  });

  const fileInput = $('#importFile');
  $('[data-action="import"]').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      await store.importAll(JSON.parse(await file.text()));
      await hydrate();
      render();
    } catch (error) {
      alert(`Import failed: ${error.message}`);
    }
  });

  const syncStatus = (message, tone = '') => {
    const el = $('#syncStatus');
    if (el) {
      el.textContent = message;
      el.className = `muted ${tone}`;
    }
  };

  $('[data-action="sync-connect"]')?.addEventListener('click', async () => {
    const endpoint = $('#syncEndpoint').value.trim();
    const passphrase = $('#syncPassphrase').value;
    syncStatus('Connecting…');
    try {
      await sync.configure({ endpoint, passphrase });
      const result = await sync.sync({
        confirmNew: () => confirm(
          'No saved progress was found for this passphrase.\n\n'
          + 'If this is your first device, press OK to start.\n\n'
          + 'If you already sync another device, press Cancel and check the server '
          + 'address and passphrase. Capitals and spaces count.'
        ),
      });
      if (result.cancelled) {
        // Leave the form as typed, so the passphrase can be corrected.
        await sync.disable();
        syncStatus('Not connected. Nothing was uploaded.', 'bad');
        return;
      }
      state.syncError = null;
      await hydrate();
      render();
      syncStatus(
        `Synced ${result.subjects} subjects and ${result.reviews} answers.`, 'ok'
      );
    } catch (error) {
      syncStatus(error.message, 'bad');
    }
  });

  $('[data-action="sync-now"]')?.addEventListener('click', async () => {
    syncStatus('Syncing…');
    try {
      const result = await sync.sync();
      state.syncError = null;
      await hydrate();
      render();
      syncStatus(
        result.pulledChanges
          ? `Merged changes from your other device — ${result.subjects} subjects, ${result.reviews} answers.`
          : `Up to date — ${result.subjects} subjects, ${result.reviews} answers.`,
        'ok'
      );
    } catch (error) {
      state.syncError = error.message;
      showSyncState();
    }
  });

  $('[data-action="sync-off"]')?.addEventListener('click', async () => {
    if (!confirm('Stop syncing this device? Your local progress is kept.')) {
      return;
    }
    await sync.disable();
    state.syncError = null;
    await hydrate();
    render();
  });

  $('[data-action="reset"]').addEventListener('click', async () => {
    if (!confirm('Delete all progress and start from level 1? This cannot be undone.')) {
      return;
    }
    await store.clearProgress();
    await store.clearReviewLog();
    await store.saveLevel(1);
    await store.saveStreak({ count: 0, lastDate: null });
    await hydrate();
    location.hash = 'dashboard';
    render();
  });
}

// ------------------------------------------------------------------- events

function bindCommon() {
  bindSentenceReveal();
  document.querySelectorAll('[data-action]').forEach((button) => {
    const action = button.dataset.action;
    // Settings wires its own handlers in bindSettings.
    if (action.startsWith('sync-') || ['export', 'import', 'reset'].includes(action)) {
      return;
    }
    button.addEventListener('click', () => handleAction(action));
  });
}

/** With furigana hidden, tapping a sentence reveals its readings. */
function bindSentenceReveal(scope = document) {
  if (state.settings.showFurigana) {
    return;
  }
  scope.querySelectorAll('.sentence').forEach((sentence) => {
    sentence.addEventListener('click', () => sentence.classList.toggle('revealed'));
  });
}

/**
 * Enter moves on once an answer has been shown. This is one listener for the
 * life of the page, and it checks the session state when a key arrives.
 *
 * It used to be added afresh each time an answer was shown, and removed only
 * when Enter was used to move on. Moving on with the Next button left it
 * behind, so the next Enter meant to check an answer fired it instead: the
 * card was redrawn and the typed answer wiped without being marked.
 */
function onSessionKey(event) {
  if (event.key !== 'Enter' || event.isComposing) {
    return;   // isComposing: Enter is confirming a Japanese IME conversion
  }
  if (event.target.closest && event.target.closest('.meaning-edit')) {
    return;   // a new line in the meanings editor
  }
  const session = state.session;
  if (!session || session.finished || !session.revealed) {
    return;   // while answering, Enter submits the form as normal
  }
  event.preventDefault();
  advance();
}

function bindSessionEvents() {
  bindSentenceReveal();
  const form = $('#answerForm');
  const input = $('#answerInput');
  const session = state.session;

  if (session.revealed) {
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      advance();
    });
    $('[data-action="end-session"]').addEventListener('click', () => handleAction('end-session'));
    // Enter anywhere continues; see onSessionKey, installed once in init.
    input.blur();
    return;
  }

  if (session.current.kind === 'reading') {
    input.addEventListener('input', () => {
      const caretAtEnd = input.selectionStart === input.value.length;
      // Mid-word, so a trailing "n" must wait: the next key may make it な.
      const converted = toKana(input.value, { partial: true });
      if (converted !== input.value) {
        input.value = converted;
        if (caretAtEnd) {
          input.setSelectionRange(converted.length, converted.length);
        }
      }
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitAnswer(input.value);
  });
  $('[data-action="end-session"]').addEventListener('click', () => handleAction('end-session'));
  input.focus();
}

async function handleAction(action) {
  switch (action) {
    case 'start-review':
    case 'start-ahead':
    case 'start-level':
    case 'start-lesson': {
      const mode = {
        'start-review': 'review', 'start-ahead': 'ahead', 'start-level': 'level', 'start-lesson': 'lesson',
      }[action];
      const session = buildSession(mode);
      if (!session) {
        return;
      }
      if (mode === 'level' && session.mode === 'lesson') {
        // New kanji learned through Boost level widen today's allowance to
        // match, so they do not eat into your normal lessons.
        state.daily = await store.bumpDaily(todayKey(), 'boost', session.subjects.length);
      }
      state.session = session;
      if (session.mode === 'review') {
        session.current = session.queue[0];
      }
      renderSession();
      break;
    }
    case 'teach-next': {
      const session = state.session;
      if (session.teaching + 1 < session.subjects.length) {
        session.teaching += 1;
      } else {
        session.teaching = -1;
        session.current = session.queue[0];
      }
      renderSession();
      break;
    }
    case 'teach-prev':
      state.session.teaching = Math.max(0, state.session.teaching - 1);
      renderSession();
      break;
    case 'end-session': {
      const answered = state.session.log.length > 0;
      if (answered) {
        await store.logReviews(state.session.log);
        await touchStreak();
        await maybeLevelUp();
      }
      state.session = null;
      render();
      // Ending early still counts: send what was answered to the other devices.
      if (answered) {
        backgroundSync();
      }
      break;
    }
    case 'boost':
      state.daily = await store.bumpDaily(todayKey(), 'boost', state.settings.lessonBatchSize);
      render();
      backgroundSync();
      break;
    case 'continue':
      state.session = null;
      location.hash = 'dashboard';
      render();
      break;
    default:
      break;
  }
}

// -------------------------------------------------------------------- boot

async function hydrate() {
  const [settings, level, streak, progress, syncConfig] = await Promise.all([
    store.getSettings(),
    store.getLevel(),
    store.getStreak(),
    store.allProgress(),
    store.getSyncConfig(),
  ]);
  state.settings = settings;
  state.level = level;
  state.streak = streak;
  state.progress = new Map(progress.map((record) => [record.id, record]));
  state.syncConfig = syncConfig;
  state.daily = await store.getDaily(todayKey());
  state.meaningEdits = await store.getMeaningEdits();
  applyMeaningEdits(state.meaningEdits);
}

async function init() {
  await loadContent();
  store.setAliases(aliasIds());
  await store.foldAliasedProgress();

  const subjectsById = new Map(allSubjects().map((subject) => [subject.id, subject]));
  await store.migrateLegacyState(subjectsById);
  await hydrate();

  window.addEventListener('hashchange', () => {
    if (state.session && !state.session.finished) {
      return;
    }
    state.session = null;
    render();
  });

  render();

  // Pull anything studied elsewhere since this device was last open, and again
  // whenever the app comes back to the foreground.
  backgroundSync();
  document.addEventListener('visibilitychange', syncOnReturn);
  document.addEventListener('keydown', onSessionKey);
  document.addEventListener('click', onMeaningEditClick);
  document.addEventListener('keydown', onMeaningEditKey);
}

init().catch((error) => {
  $('#view').innerHTML = `
    <section class="card">
      <h2>Could not start</h2>
      <p class="muted">${escapeHtml(error.message)}</p>
      <p class="muted">This app loads its decks over HTTP. Serve the folder rather than opening the file directly.</p>
      <pre><code>python -m http.server 8000</code></pre>
    </section>`;
  console.error(error);
});
