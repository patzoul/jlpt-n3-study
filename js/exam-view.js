// The Exam tab: rounds of questions in the JLPT N3 paper's own formats.
// Practice only: answers here never touch the SRS schedule.

import { KINDS, ROUND, buildRound, available } from './exam.js';

const exam = {
  phase: 'menu',          // menu | question | done
  source: 'studied',      // studied | all
  kind: 'blank',
  questions: [],
  index: 0,
  picked: null,           // index of the choice picked for the current question
  results: [],            // { question, picked, correct }
};

let context = null;
let keysBound = false;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function ruby(text, reading) {
  return `<ruby>${escapeHtml(text)}<rp>(</rp><rt>${escapeHtml(reading)}</rt><rp>)</rp></ruby>`;
}

/**
 * A sentence with furigana, and the characters from `start` to `end`
 * replaced by `middle` (raw HTML). A kanji run cut by the region loses its
 * reading, since the reading cannot be split, and shows as plain text.
 */
function renderAround(example, start, end, middle) {
  const segments = Array.isArray(example.furigana) && example.furigana.length
    ? example.furigana
    : [[example.ja, null]];
  let offset = 0;
  let placed = false;
  const out = [];
  segments.forEach(([text, reading]) => {
    const from = offset;
    const to = offset + text.length;
    offset = to;
    if (to <= start || from >= end) {
      out.push(reading ? ruby(text, reading) : escapeHtml(text));
      return;
    }
    if (from < start) out.push(escapeHtml(text.slice(0, start - from)));
    if (!placed) {
      out.push(middle);
      placed = true;
    }
    if (to > end) out.push(escapeHtml(text.slice(end - from)));
  });
  return out.join('');
}

/** The sentence with furigana throughout, characters start..end marked. */
function renderMarked(example, start, end) {
  const segments = Array.isArray(example.furigana) && example.furigana.length
    ? example.furigana
    : [[example.ja, null]];
  let offset = 0;
  return segments.map(([text, reading]) => {
    const from = offset;
    const to = offset + text.length;
    offset = to;
    const overlaps = from < end && to > start;
    if (reading) {
      // A kanji run keeps its reading whole, so it is marked whole.
      const body = ruby(text, reading);
      return overlaps ? `<mark>${body}</mark>` : body;
    }
    if (!overlaps) return escapeHtml(text);
    const lo = Math.max(from, start) - from;
    const hi = Math.min(to, end) - from;
    return escapeHtml(text.slice(0, lo)) + `<mark>${escapeHtml(text.slice(lo, hi))}</mark>`
      + escapeHtml(text.slice(hi));
  }).join('');
}

function regionOf(question) {
  const { ja } = question.example;
  if (question.kind === 'order') {
    const start = question.before.length;
    return [start, ja.length - question.after.length];
  }
  if (question.start !== undefined) {
    return [question.start, question.end];
  }
  if (question.kind === 'usage') {
    const start = ja.indexOf(question.word);
    return [start, start + question.word.length];
  }
  const start = ja.indexOf(question.gap);
  return [start, start + question.gap.length];
}

/** The question as the paper shows it. */
function promptSentence(question) {
  const [start, end] = regionOf(question);
  let middle;
  if (question.kind === 'blank') {
    middle = '<span class="exam-gap">（　　　　）</span>';
  } else if (question.kind === 'order') {
    middle = Array.from({ length: question.slots }, (_, i) => (
      `<span class="exam-slot ${i === question.star ? 'star' : ''}">${i === question.star ? '★' : ''}</span>`
    )).join('');
  } else if (question.kind === 'context') {
    middle = '<span class="exam-gap">（　　　　）</span>';
  } else if (question.kind === 'spelling') {
    // The word in kana: which kanji is it?
    middle = `<u class="exam-word">${escapeHtml(question.reading)}</u>`;
  } else {
    // No reading over the word being asked about: that would be the answer
    // to the reading question, and a large hint for the others.
    middle = `<u class="exam-word">${escapeHtml(question.word)}</u>`;
  }
  return renderAround(question.example, start, end, middle);
}

/** The full sentence once answered, with readings, the tested part marked. */
function answerSentence(question) {
  let [start, end] = regionOf(question);
  if (question.kind === 'order') {
    // Mark the ★ piece: it starts after the pieces before it.
    start += question.pieces.slice(0, question.star).join('').length;
    end = start + question.pieces[question.star].length;
  }
  return renderMarked(question.example, start, end);
}

function pool(source) {
  const subjects = context.subjects();
  if (source === 'all') return subjects;
  const progress = context.progress();
  return subjects.filter((subject) => progress.has(subject.id));
}

// ------------------------------------------------------------------ views

function menuView() {
  const studied = pool('studied');
  const everything = pool('all');
  const kindButton = ([kind, info]) => {
    const mine = available(studied, kind);
    const total = available(everything, kind);
    const count = exam.source === 'studied' ? mine : total;
    return `
      <button class="exam-kind ${exam.kind === kind ? 'selected' : ''}" data-exam-kind="${kind}">
        <span class="exam-kind-name">${escapeHtml(info.label)}</span>
        <span class="jp muted">${escapeHtml(info.exam)}</span>
        <span class="muted">${count} question${count === 1 ? '' : 's'}${exam.source === 'studied' ? ` from what you've studied (of ${total})` : ''}</span>
      </button>`;
  };
  const section = (name, title) => `
      <h3 class="exam-section">${title}</h3>
      ${Object.entries(KINDS).filter(([, info]) => info.section === name).map(kindButton).join('')}`;
  const kinds = section('vocabulary', 'Vocabulary') + section('grammar', 'Grammar');
  const ready = available(pool(exam.source), exam.kind) > 0;
  return `
  <section class="card">
    <h2>Exam practice</h2>
    <p class="muted">
      Questions in the formats of the N3 paper, ${ROUND} to a round. This is
      practice only: answers here do not change your reviews.
    </p>
    <div class="exam-kinds">${kinds}</div>
    <div class="segmented" role="group" aria-label="Questions from">
      <button class="${exam.source === 'studied' ? 'active' : ''}" data-exam-source="studied">What I've studied</button>
      <button class="${exam.source === 'all' ? 'active' : ''}" data-exam-source="all">Whole syllabus</button>
    </div>
    <div class="button-row end">
      <button class="primary" data-exam="start" ${ready ? '' : 'disabled'}>Start</button>
    </div>
    ${ready ? '' : `<p class="muted">Nothing studied yet makes this kind of question. Choose <b>Whole syllabus</b>, or do some lessons first.</p>`}
  </section>`;
}

function questionView() {
  const question = exam.questions[exam.index];
  const answered = exam.picked !== null;
  const correctIndex = question.choices.indexOf(question.answer);
  const right = exam.results.filter((r) => r.correct).length;
  const ask = {
    blank: 'Which fits in the gap?',
    order: 'Put the four pieces in order. Which goes in ★?',
    reading: 'How is the underlined word read?',
    spelling: 'How is the underlined word written?',
    context: 'Which word fits in the gap?',
    paraphrase: 'Which is closest in meaning to the underlined word?',
    usage: 'Which sentence uses this word correctly?',
  }[question.kind];
  // The grammar sentences are short enough that two forms can fit without
  // the translation; for the vocabulary questions it would give the answer.
  const showEnglish = KINDS[question.kind].section === 'grammar' || answered;
  const usage = question.kind === 'usage';

  const choices = question.choices.map((choice, i) => {
    let state = '';
    if (answered && i === correctIndex) state = 'right';
    else if (answered && i === exam.picked) state = 'wrong';
    return `
      <button class="exam-choice ${state}" data-exam-choice="${i}" ${answered ? 'disabled' : ''}>
        <span class="exam-number">${i + 1}</span>
        <span class="jp">${escapeHtml(choice)}</span>
      </button>`;
  }).join('');

  const percent = Math.round((exam.index / exam.questions.length) * 100);
  return `
  <section class="session">
    <div class="session-bar"><div class="session-fill" style="width:${percent}%"></div></div>
    <div class="session-meta">
      <span>${exam.index + 1} / ${exam.questions.length}</span>
      <span class="ok">${right} right</span>
      <button class="link" data-exam="quit">End round</button>
    </div>
    <div class="prompt-card type-${KINDS[question.kind].section} exam-card ${answered ? (exam.picked === correctIndex ? 'correct' : 'incorrect') : ''}">
      <p class="prompt-type">${escapeHtml(KINDS[question.kind].exam)} · ${escapeHtml(ask)}</p>
      ${usage && !answered
        ? `<p class="prompt-characters exam-usage-word">${escapeHtml(question.word)}</p>`
        : `<p class="jp sentence exam-sentence">${answered ? answerSentence(question) : promptSentence(question)}</p>`}
      ${showEnglish && question.example.en ? `<p class="muted exam-english">${escapeHtml(question.example.en)}</p>` : ''}
    </div>
    <div class="exam-choices ${usage ? 'sentences' : ''}">${choices}</div>
    ${usage && !answered ? '<p class="muted hint">The wrong sentences are made by putting this word in place of another, so now and then one may still read naturally.</p>' : ''}
    ${answered ? `
      <div class="button-row end">
        <button class="primary" data-exam="next">${exam.index + 1 < exam.questions.length ? 'Next' : 'See results'}</button>
      </div>` : '<p class="muted hint">Tap a choice, or press 1–4.</p>'}
  </section>`;
}

function doneView() {
  const right = exam.results.filter((r) => r.correct).length;
  const missed = exam.results.filter((r) => !r.correct);
  const total = exam.results.length;
  return `
  <section class="card">
    <h2>${right} / ${total}</h2>
    <p class="muted">${escapeHtml(KINDS[exam.kind].label)} · ${total ? Math.round((right / total) * 100) : 0}% right.</p>
    ${missed.length ? `
      <h3>Missed</h3>
      <ul class="exam-missed">
        ${missed.map(({ question, picked }) => `
          <li>
            <p class="jp sentence">${answerSentence(question)}</p>
            <p class="muted">You chose <span class="jp">${escapeHtml(question.choices[picked])}</span>; the answer is <span class="jp">${escapeHtml(question.answer)}</span>.${question.example.en ? ` ${escapeHtml(question.example.en)}` : ''}</p>
          </li>`).join('')}
      </ul>` : '<p>No mistakes.</p>'}
    <div class="button-row end">
      <button class="secondary" data-exam="menu">Change question type</button>
      <button class="primary" data-exam="start">Another round</button>
    </div>
  </section>`;
}

// ----------------------------------------------------------------- actions

function start() {
  exam.questions = buildRound(pool(exam.source), exam.kind, { all: context.subjects() });
  exam.index = 0;
  exam.picked = null;
  exam.results = [];
  exam.phase = exam.questions.length ? 'question' : 'menu';
}

function pick(index) {
  if (exam.phase !== 'question' || exam.picked !== null) return;
  const question = exam.questions[exam.index];
  if (index < 0 || index >= question.choices.length) return;
  exam.picked = index;
  exam.results.push({ question, picked: index, correct: question.choices[index] === question.answer });
}

function next() {
  if (exam.picked === null) return;
  if (exam.index + 1 < exam.questions.length) {
    exam.index += 1;
    exam.picked = null;
  } else {
    exam.phase = 'done';
  }
}

function onClick(event) {
  const target = event.target.closest('[data-exam], [data-exam-kind], [data-exam-source], [data-exam-choice]');
  if (!target) return;
  if (target.dataset.examKind) exam.kind = target.dataset.examKind;
  if (target.dataset.examSource) exam.source = target.dataset.examSource;
  if (target.dataset.examChoice !== undefined) pick(Number(target.dataset.examChoice));
  switch (target.dataset.exam) {
    case 'start': start(); break;
    case 'next': next(); break;
    case 'quit': exam.phase = exam.results.length ? 'done' : 'menu'; break;
    case 'menu': exam.phase = 'menu'; break;
    default: break;
  }
  draw();
}

function onKey(event) {
  if (location.hash !== '#exam' || exam.phase !== 'question' || event.isComposing) return;
  if (event.target.closest && event.target.closest('input, textarea')) return;
  if (/^[1-4]$/.test(event.key)) {
    pick(Number(event.key) - 1);
    draw();
  } else if (event.key === 'Enter' && exam.picked !== null) {
    event.preventDefault();
    next();
    draw();
  }
}

function draw() {
  const root = context.root;
  root.innerHTML = { menu: menuView, question: questionView, done: doneView }[exam.phase]();
  context.afterRender(root);
}

/**
 * Show the Exam tab.
 *
 * @param {HTMLElement} root where to draw
 * @param {object} ctx subjects() and progress() accessors, and afterRender
 *   (called with the root after each redraw, for furigana tap-to-reveal)
 */
export function renderExam(root, ctx) {
  context = { ...ctx, root };
  if (!root.dataset.examBound) {
    root.addEventListener('click', (event) => {
      if (location.hash === '#exam') onClick(event);
    });
    root.dataset.examBound = '1';
  }
  if (!keysBound) {
    document.addEventListener('keydown', onKey);
    keysBound = true;
  }
  draw();
}
