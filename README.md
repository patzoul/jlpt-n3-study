# JLPT N3 Study

A WaniKani-style spaced-repetition app for the JLPT N3 syllabus — kanji,
vocabulary and grammar — with per-day control over new items and reviews, and a
progress view that shows where the time is actually going.

No build step, no dependencies. Plain ES modules, IndexedDB for storage.
Installs as an offline app on a phone, and can sync your schedule between
devices through a small self-hosted endpoint.

## Running it

The decks are fetched over HTTP, so the folder has to be served — opening
`index.html` from disk will not work.

```bash
python -m http.server 8123
```

Then open <http://localhost:8123>.

## Using it on your phone

The app is a PWA: open it over HTTPS and your browser will offer to install it
to the home screen. Once installed the whole thing — shell and all three decks,
about 1.6 MB — is cached, so it opens and reviews work with no connection. The
decks refresh in the background whenever you next have one.

## Syncing between devices

By default your progress is local to one browser. That is a real problem for an
SRS: study on a phone and a laptop and you end up with two unrelated schedules,
each with a wrong idea of what is due.

`worker/` holds a small Cloudflare Worker that fixes this. Deploy it once (see
`worker/README.md`, about five minutes), then in **Settings → Sync across
devices** give every device the same server address and passphrase.

Two things worth knowing about how it works:

**The server cannot read your data.** Your passphrase derives an encryption key
and a storage id via PBKDF2; the payload is encrypted with AES-GCM in the
browser and only the ciphertext is uploaded. The passphrase never leaves the
device, so nobody — including whoever runs the Worker — can recover it or read
what you are studying. Lose it and the synced copy is unrecoverable.

**Syncing merges, it never overwrites.** If both devices studied offline, each
holds answers the other has not seen. A last-write-wins sync would throw one
side away and quietly corrupt your schedule. Instead the review logs are
unioned, the more recently reviewed record wins per subject, daily counters take
the maximum so spent allowance is not refunded, and level and streak take
whichever is further along. `test/sync.test.mjs` pins all of that down.

A device only uploads when it has something the server lacks. The server can
hand out a copy up to a minute old, and writing that back would undo what
another device had just uploaded. If a background sync fails, a notice above the
tabs says why and when the last one worked.

A mistyped passphrase is not an error, it just names a different record. So the
app asks before starting a new one, and Settings shows a short matching code that
is the same on every device sharing a record.

## What is in the decks

| | Count | Examples |
| --- | --- | --- |
| Kanji | 367 | every card has a sentence and example words |
| Vocabulary | 2,103 | every card has a sentence; words written alike but read differently (品: しな / ひん) are one card |
| Grammar | 150 | every card has two sentences |

Content is split across 37 levels of 10 kanji, with vocabulary attached to the
level of its last-learned kanji.

Of the 2,823 example sentences, 1,238 are hand-written for this app and the rest
are Tatoeba sentences filtered to N3 level.

Every sentence carries furigana, rendered as ruby above the kanji. Readings sit
over the kanji alone rather than the whole word — 下[くだ]る, not 下る[くだる] —
which is what makes them readable at a glance. Settings can hide them until you
tap a sentence, for when you want the examples to be reading practice too.

## How study works

**Levels.** Kanji are ordered by WaniKani level then frequency and dealt into
levels of ten. You level up when 90% of the current level's kanji reach Guru
(configurable in Settings).

**Unlocking.** Kanji and grammar unlock with their level. A vocabulary word
unlocks once every N3 kanji it is written with has reached Guru, so you never
meet a word before its characters. The Lessons view lists what is currently
blocked and on which kanji.

**Lesson order.** Lessons teach any unstarted kanji first. A level-up unlocks the next ten kanji, and they reach Guru, and so
unlock the level after, in about 3.5 days at the earliest. Starting them ahead
of the words still waiting from earlier levels means a level can take that
long, rather than as long as all its words take to get through the daily
allowance.

Words follow, the most used first, whichever level they are from. Easy, medium
and hard words take turns, so a lesson is not all of one kind. Frequency has
the upper hand: a turn only skips ahead to a word among the next 15 by
frequency, and otherwise goes to the most used word waiting. A rare word from
an early level can therefore wait a long time while more useful ones pass it.
Grammar points are slipped in at the rate they have in the deck, about one
every 14 words.

How hard a word is, is judged on its form: how late WaniKani teaches its
hardest kanji, how many kanji it has, and how long its reading is. Kana words
count as easy, even abstract ones such as すなわち, since nothing in the data
says how hard a meaning is. Easy, medium and hard are thirds of the words
waiting at the time, not fixed labels.

**SRS.** Nine stages, WaniKani intervals: Apprentice I–IV (4h, 8h, 1d, 2d),
Guru I–II (1w, 2w), Master (1mo), Enlightened (4mo), Burned. A correct answer
moves up one stage. A wrong answer drops one stage below Guru, two at Guru and
above, scaled by how many times you missed it in the session.

**Reviews.** Each kanji and vocabulary item is asked for both meaning and
reading; the item only advances when both are answered correctly in the same
session. Readings are typed in romaji and converted to kana as you type
(`gakkou` → `がっこう`), or you can type kana directly. Grammar is asked for
meaning only.

A word written with one kanji also shows all the on'yomi and kun'yomi of that
kanji, since most of those kanji have no kanji card. They are for reference:
only the readings of the word itself are accepted, as 魚 alone is not read ぎょ.

**Your own wording.** If a card's meanings read oddly, use *Edit meanings*
under its details (in a lesson, after answering a review, or in Browse). Your
wording replaces the deck's on screen and when answers are checked, syncs to
your other devices, and can be restored to the deck's at any time. The deck
files, and so the Obsidian journal, keep the original wording.

**Daily caps.** `New items per day` and `Reviews per day` in Settings are
enforced against per-day counters that reset at local midnight. This is the main
lever for controlling workload; the review forecast on the Progress page shows
what a given pace will cost you two weeks out.

## Exam practice

The Exam tab asks questions in the formats of the N3 paper, ten to a round,
drawn either from what you have studied or from the whole syllabus. It is
practice only: answers there never move a card's SRS stage.

| Question | On the paper | Where it comes from |
| --- | --- | --- |
| Grammar: fill the gap | 文法形式の判断 | Each grammar sentence with its grammar form blanked out, and three wrong forms written for that sentence (`sources/grammar_exam.json`) |
| Grammar: sentence order ★ | 文の組み立て | Four consecutive pieces of a grammar sentence, shuffled; which one goes in the ★ (third) slot |
| Vocabulary: kanji reading | 漢字読み | A word underlined in its sentence; the wrong readings are the slips the paper tests — a long vowel, a small っ or a dakuten added or dropped |
| Vocabulary: kanji spelling | 表記 | The word written in kana; the wrong spellings swap one kanji for another that reads the same there (提出 → 低出, 定出), or for a look-alike (貧しい → 貝しい). Never a real N3 word |
| Vocabulary: word in context | 文脈規定 | The word blanked out of its sentence; the wrong words are N3 words of the same part of speech that share no English meaning with it |
| Vocabulary: closest meaning | 言い換え類義 | A word underlined; the answer is a word that means the same, from a hand-checked list of pairs (`sources/vocab_synonyms.json`) |
| Vocabulary: correct usage | 用法 | The word alone and four sentences: its own, and three written for other words of the same kind with this word put in their place. Nouns, verbs and adjectives only |

The grammar questions show the English translation, because a short sentence
alone can leave two forms grammatical; the vocabulary questions show it only
after you answer, since it would give the answer away and the paper gives none.
Words with two readings are never asked to be read, as both would be right.

The machine-made questions have known soft spots. A wrong word in the context
question can occasionally also fit the sentence, and a swapped-in sentence in
the usage question can occasionally still read naturally, which is why adverbs
and conjunctions (たしか, つまり), which fit almost anywhere, are left out of
usage. Gloss overlap alone also makes poor synonym pairs (伸ばす / 伸びる share
"to extend"), so the paraphrase pairs were picked by hand from those
candidates.

## Progress view

Syllabus coverage by type, 60 days of answer history with accuracy, accuracy
split by item type and by question kind, a 14-day review forecast, per-level
completion, the time each level took, and a list of items you have missed
three or more times.

**Time per level** runs from one level-up to the next, worked out from when each
kanji first reached Guru. The estimate for all the levels uses the average of
your last five finished ones, or your daily new-card allowance before any is
finished.

## Boost

On a day with more time, **Boost +5** on the dashboard or the Lessons tab
adds one lesson (the lesson size in Settings) to today's new-card allowance.
Press it again for more. The setting itself is untouched, so tomorrow the
allowance is back to normal. The boost syncs between devices.

Once nothing is due, **Review ahead** brings forward cards due in the next 12
hours that are at least halfway through their interval (so a card learned
minutes ago is not asked again). They count as normal reviews: cards reach
Guru, and levels pass, sooner, at the cost of slightly weaker retention.

**Boost level**, on the dashboard's level card, works only on what decides a
level-up: the current level's kanji. It first teaches any you have not
started (outside the daily allowance), then reviews early the ones at least
halfway to their next review, with no 12-hour limit. When neither applies it
says when the next early review opens. The general Boost is hidden when
nothing new is unlocked: words wait for their kanji to reach Guru.

## Similar kanji

Browse has a **Similar kanji** button that lists groups of kanji that are easy
to mix up (大 太 犬, 未 末, 今 令 合 命), side by side, each with a note on the
part that tells them apart. Look-alikes outside the N3 deck are included,
since they are often the ones that cause the mix-up. A kanji's details also
list what it is easily confused with. Level and search filter the groups.

At the end of a review or lesson quiz, **Easy to mix up** shows the groups
of every kanji you missed, and of every kanji in the words you missed, with
those kanji outlined.

The 186 groups are picked by hand in `content/sources/similar_kanji.json`,
from candidates suggested by Lars Yencken's kanji similarity data. A metric
alone pairs too many kanji that merely share a stroke count, so nothing is
taken from it unchecked. `content/similar.py` builds `content/similar.json`
and runs as the last step of `build_content.py`.

## Rebuilding the content

```bash
pip install janome && python content/build_content.py && python content/validate.py
```

(`python content/parse_dump.py` re-extracts the sentence pool, and is only
needed if you still have the raw `jlpt-N3-tiered/` dump.)

**If you change any file in the app shell** — HTML, CSS, or anything in `js/` —
bump `SHELL_VERSION` in `sw.js`. Installed devices serve the shell from cache,
so without a bump they keep running the old code indefinitely. The decks need no
bump; they are revalidated on every load.

- `parse_dump.py` pulls Tatoeba example sentences out of the Anki-export CSVs in
  `jlpt-N3-tiered/` (they arrive as styled HTML blobs) into
  `content/sources/dump_examples.json`.
- `build_content.py` joins the syllabus lists with that sentence pool and the
  hand-authored sources, and writes `content/{kanji,vocabulary,grammar,manifest}.json`.
- `word_frequency.py` looks up how often each word is used, in
  [wordfreq](https://github.com/rspeer/wordfreq), and writes
  `sources/vocab_frequency.json`. It needs `pip install wordfreq janome`, and
  only needs running again if the word list changes. Verb inflections are
  counted with the verb, and words the list spells unusually (付合う) are looked
  up by the usual spelling in `sources/vocab_usual_spellings.json`. The tiers
  from the seed deck were too thin for this: they are missing for 1,263 of the
  2,101 words, そして and 地方 among them.
- Words with no N3 kanji are spread over the levels, the most used first.
- `sources/vocab_corrections.json` fixes the few entries in the upstream word
  list whose reading and meaning do not belong together (下す listed as おろす,
  盛り/さかり glossed as "a serving"). Each entry records what was changed and
  why, and the build fails if a correction no longer matches any entry.
- A sentence is only used on a card if it reads the word the way the card
  does. Words with two readings (市場: いちば / しじょう) are otherwise given
  a sentence that teaches the other one. The word also has to stand on its own
  there, as the same kind of word: うがい is not taken from ほうがいい, nor the
  noun 借り from the verb 借りた. The build stops and lists any card left with
  no sentence, so that one can be written for it.
- `furigana.py` produces the ruby segments, using
  [janome](https://mocobeta.github.io/janome/en/) to split each sentence into
  words. Tatoeba sentences have no transcription, so janome also supplies the
  reading of each word; one it does not know is left bare rather than guessed.
  Where janome picks the wrong reading (一人 as いちにん, money 金 as きん),
  `sources/furigana_corrections.json` gives the right one. The build stops if a
  correction is no longer used.
  Hand-written sentences carry their own kana transcription, which is the
  authority: it is fitted over the words, so the readings shown are exactly the
  ones written. Each reading is then split against the word's okurigana.
- `exam.py` also gives each vocabulary card an `exam` field: its part of
  speech (from janome), where it sits in its sentence (only where janome reads
  it there as the same kind of word, so the noun 眺め is not found inside the
  verb 眺めた), its wrong spellings, and its paraphrase partners. A word
  written with one kanji gets only look-alikes that read differently, since a
  same-reading kanji is often just another way to write it (肌 / 膚).
- `exam.py` puts the exam questions on each grammar sentence: the fill-in
  choices from `sources/grammar_exam.json`, and the ★ pieces, cut with janome
  so that each content word starts a piece and the grammar form is always a
  piece of its own. The build stops if a gap is missing from its sentence or
  appears twice, or a wrong choice repeats the answer.
- `validate.py` checks the result: duplicate ids and duplicate card fronts,
  missing fields, unbalanced brackets, sentences that do not contain the word
  they teach, English words left inside Japanese text, and stray characters
  from other scripts (a Hangul or Cyrillic lookalike typed into a Japanese
  sentence is easy to miss by eye and impossible to miss here).

Entries in `authored_examples.json` are keyed by the vocabulary word. Homographs
that need different sentences per reading are keyed `word|reading` — for example
`"為る|する"` and `"為る|なる"`. A kanji that appears in no N3 vocabulary entry
can be keyed by the character itself.

Example sentences are chosen by a scorer that rejects anything with kanji above
N3, prefers roughly 20 characters, and penalises multi-clause sentences.
Hand-written sentences in `content/sources/authored_examples.json` always win
over a Tatoeba one.

### Sources

| Source | Used for |
| --- | --- |
| [davidluzgouveia/kanji-data](https://github.com/davidluzgouveia/kanji-data) | The 367 N3 kanji, readings, stroke counts, WaniKani levels and radicals |
| [jamsinclair/open-anki-jlpt-decks](https://github.com/jamsinclair/open-anki-jlpt-decks) | The 2,140-word N3 vocabulary list (N5/N4/N2 lists supply example words only) |
| `jlpt-N3-tiered/` (local) | Tatoeba example sentences and frequency tiers |
| [rspeer/wordfreq](https://github.com/rspeer/wordfreq) | How often each word is used |
| `content/sources/grammar_n3.json` | Grammar points, written for this app |
| `content/sources/grammar_exam.json` | Fill-in-the-blank choices for every grammar sentence, written for this app |
| `content/sources/vocab_synonyms.json` | Same-meaning word pairs for the paraphrase question, picked by hand |

Note that `jlpt-N3-tiered/` is a frequency-tiered JMdict dump, not an N3 deck —
it tags all 69,000 of its entries `N3`. It is used only as a sentence and
frequency source; the syllabus scoping comes from the lists above.

## Tests

```bash
npm test
```

108 tests, no dependencies beyond Node:

- `answer.test.mjs` — romaji-to-kana conversion, answer grading (including an
  exhaustive check that junk input is rejected by every subject in the deck),
  SRS stage transitions and interval growth.
- `sync.test.mjs` — merge semantics, the part where a bug would silently delete
  answers: staleness, unioning, idempotence and symmetry.
- `crypto.test.mjs` — id derivation is deterministic across devices, payloads
  round-trip, ciphertext leaks nothing, a wrong passphrase or a tampered blob is
  rejected.
- `worker.test.mjs` — the sync endpoint's HTTP contract against a KV stub.
- `readings.test.mjs` — every kanji has its on'yomi and kun'yomi, each in the
  right place, and reference readings are not accepted as answers.
- `sentences.test.mjs` — a sentence uses its word as a word of its own, and
  common words carry the right furigana.
- `lesson-order.test.mjs` — kanji are taught before waiting words, common words
  before rare ones, with easy and hard ones mixed and grammar spread among them.
- `similar.test.mjs` — every look-alike group is real and named in its note,
  and Browse filters them by level and search.
- `level-time.test.mjs` — when each level started and finished, and the
  estimate for the rest.
- `exam.test.mjs` — every exam question has four different choices with the
  answer among them once, ★ pieces rebuild their sentence, no wrong reading
  is a real reading of the word or an impossible spelling, no wrong spelling
  is a real word, and no wrong word shares a meaning with the answer.

## Your data

Progress lives in IndexedDB. Settings has export and import for moving machines
by hand, and sync (above) if you want it automatic. Progress from the first
version of this app is migrated from localStorage automatically on first load.
