"""Build the N3 study decks from the sourced datasets.

Inputs (content/sources/):
    kanji_wk.json       kanji-data: KANJIDIC + updated JLPT levels + WaniKani info
    oajd_n3.csv         open-anki-jlpt-decks: the N3 vocabulary list
    dump_examples.json  Tatoeba sentences parsed out of jlpt-N3-tiered
    dump_wordmeta.json  frequency tier per word, from the same dump
    vocab_frequency.json  how common each word is, written by word_frequency.py
    grammar_n3.json     hand-authored N3 grammar points
    grammar_exam.json   hand-written fill-in-the-blank choices for each grammar sentence
    vocab_synonyms.json hand-picked same-meaning word pairs, for the paraphrase question

Outputs (content/):
    kanji.json  vocabulary.json  grammar.json  manifest.json

Levels are WaniKani-style: kanji are ordered by WaniKani level then frequency
and dealt into levels of KANJI_PER_LEVEL. A word belongs to the level of its
last-learned kanji, so you never meet a word before its characters.
"""

import csv
import json
import re
import sys
import unicodedata
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import furigana  # noqa: E402  (needs the path set above)
import exam  # noqa: E402

BASE = Path(__file__).resolve().parent.parent
SRC = BASE / 'content' / 'sources'
OUT = BASE / 'content'

KANJI_PER_LEVEL = 10
KANJI_RE = re.compile(r'[一-鿿]')
KANA_RE = re.compile(r'[぀-ヿ]')
ANNOTATION_RE = re.compile(r'\s*[（(][^）)]*[）)]\s*')

# Sentences are scored against these bounds; outside them they are rejected.
MIN_SENTENCE = 8
MAX_SENTENCE = 45

# Latin runs of three or more letters are English leaking into the sentence,
# except for these abbreviations, which are ordinary written Japanese.
LATIN_RUN = re.compile(r'[A-Za-z]{3,}')
LATIN_OK = {'cd', 'dvd', 'atm', 'ldk', 'mail', 'ok', 'tv', 'pc'}


def load_sources():
    kanji_all = json.loads((SRC / 'kanji_wk.json').read_text(encoding='utf-8'))
    with (SRC / 'oajd_n3.csv').open(encoding='utf-8') as handle:
        vocab_rows = list(csv.DictReader(handle))
    examples = json.loads((SRC / 'dump_examples.json').read_text(encoding='utf-8'))
    wordmeta = json.loads((SRC / 'dump_wordmeta.json').read_text(encoding='utf-8'))
    grammar_path = SRC / 'grammar_n3.json'
    grammar = (
        json.loads(grammar_path.read_text(encoding='utf-8'))
        if grammar_path.exists()
        else []
    )
    # N5/N4/N2 lists are not taught here; they only supply example words for
    # the handful of N3 kanji that appear in no N3 vocabulary entry.
    neighbour_rows = []
    for level in ('n5', 'n4', 'n2'):
        path = SRC / f'oajd_{level}.csv'
        if path.exists():
            with path.open(encoding='utf-8') as handle:
                neighbour_rows.extend(csv.DictReader(handle))

    authored_path = SRC / 'authored_examples.json'
    authored = (
        json.loads(authored_path.read_text(encoding='utf-8'))
        if authored_path.exists()
        else {}
    )
    return (
        kanji_all, vocab_rows, examples, wordmeta, grammar, authored, neighbour_rows
    )


def dedupe(values):
    """Preserve order, drop blanks and repeats."""
    seen = []
    for value in values:
        if value and value not in seen:
            seen.append(value)
    return seen


def split_meanings(text):
    """Split "a, b, c" into senses without breaking inside brackets.

    The vocabulary list writes glosses like "produce (e.g. rice, vegetables)",
    where a naive comma split would leave a dangling "produce (e.g.".
    """
    parts = []
    current = []
    depth = 0
    for ch in text or '':
        if ch in '([{（「':
            depth += 1
        elif ch in ')]}）」':
            depth = max(0, depth - 1)
        if ch in ',;' and depth == 0:
            parts.append(''.join(current))
            current = []
        else:
            current.append(ch)
    parts.append(''.join(current))

    cleaned = []
    for part in parts:
        part = part.rstrip('(').strip()
        # A few upstream glosses are truncated mid-bracket ("ridge (of roof").
        missing = part.count('(') - part.count(')')
        if missing > 0:
            part += ')' * missing
        if part:
            cleaned.append(part)
    return cleaned or ['(no meaning)']


# WaniKani flags its primary answer with "^" on meanings and "!" on readings.
# We use the flag to pick the primary, then drop the marker.
PRIMARY_MARKS = '^!'


def is_primary(value):
    return value.startswith(tuple(PRIMARY_MARKS))


def unmark(value):
    return value.lstrip(PRIMARY_MARKS).strip()


def title_meanings(values):
    """kanji-data title-cases meanings ("come To An End"); fold to lowercase.

    The vocabulary list is already lowercase, so this keeps both decks reading
    the same way. Acronyms are left alone.
    """
    out = []
    for value in values:
        value = unmark(value)
        if not value:
            continue
        words = [word if word.isupper() else word.lower() for word in value.split(' ')]
        out.append(' '.join(words))
    return out


def assign_kanji_levels(kanji_all):
    """Order the 367 N3 kanji and deal them into levels."""
    n3 = {char: data for char, data in kanji_all.items() if data.get('jlpt_new') == 3}
    ordered = sorted(
        n3.items(),
        key=lambda kv: (kv[1].get('wk_level') or 99, kv[1].get('freq') or 9999, kv[0]),
    )
    levels = {}
    for index, (char, _) in enumerate(ordered):
        levels[char] = index // KANJI_PER_LEVEL + 1
    return n3, ordered, levels


def in_level_charset(kanji_all):
    """Kanji a learner at N3 can be expected to read: N5, N4 and N3."""
    return {
        char
        for char, data in kanji_all.items()
        if data.get('jlpt_new') in (3, 4, 5)
    }


def score_sentence(sentence, word, readable):
    """Higher is better; None means reject."""
    text = sentence['ja']
    if word not in text:
        return None
    length = len(text)
    if not MIN_SENTENCE <= length <= MAX_SENTENCE:
        return None
    if not sentence.get('en'):
        return None

    # Some Tatoeba sentences are English grammar notes written in Japanese
    # ("thatには、主格..."), which teach nothing about the word.
    if any(run.lower() not in LATIN_OK for run in LATIN_RUN.findall(text)):
        return None

    out_of_level = [ch for ch in text if KANJI_RE.match(ch) and ch not in readable]
    score = 100.0
    score -= 6.0 * len(set(out_of_level))       # unknown kanji hurt most
    score -= abs(length - 20) * 0.8             # ~20 chars reads best at N3
    score -= 4.0 * text.count('、')              # multi-clause sentences are harder
    if sentence.get('common'):
        score += 5.0
    score += (5 - sentence.get('tier', 4)) * 2.0
    return score


FURIGANA_STATS = {'aligned': 0, 'tokenised': 0, 'failed': 0}


def attach_furigana(example):
    """Add ruby segments so the sentence can be shown with readings on top."""
    if not example:
        return example
    segments = furigana.build(example['ja'], example.get('reading'))
    if segments is None:
        FURIGANA_STATS['failed'] += 1
    else:
        example['furigana'] = segments
        if example.get('reading'):
            FURIGANA_STATS['aligned'] += 1
        else:
            FURIGANA_STATS['tokenised'] += 1
    return example


def build_sentence_pool(examples):
    """Flatten every sentence in the dump, de-duplicated by Japanese text.

    Sentences are filed in the dump under one headword, but a sentence written
    for one word very often contains several others. Pooling them lets a word
    borrow a sentence that was filed elsewhere.
    """
    pool = {}
    for sentences in examples.values():
        for sentence in sentences:
            existing = pool.get(sentence['ja'])
            if existing is None or sentence.get('tier', 4) < existing.get('tier', 4):
                pool[sentence['ja']] = sentence
    return list(pool.values())


def index_pool(pool):
    """Bucket sentences by the characters they contain for a fast lookup."""
    index = defaultdict(list)
    for sentence in pool:
        for ch in set(sentence['ja']):
            index[ch].append(sentence)
    return index


def standalone(text, word):
    """True when `word` is not glued into a longer compound.

    Without a tokeniser this is a heuristic: a kanji directly adjacent to the
    match usually means we matched part of a bigger word (上 inside 上手).
    """
    start = text.find(word)
    while start != -1:
        before = text[start - 1] if start > 0 else ''
        after_index = start + len(word)
        after = text[after_index] if after_index < len(text) else ''
        if not KANJI_RE.match(before or ' ') and not KANJI_RE.match(after or ' '):
            return True
        start = text.find(word, start + 1)
    return False


def pick_example(word, examples, readable, index=None, authored=None, reading=None):
    # A hand-written sentence always wins: it is pitched at N3 on purpose.
    # Homographs are keyed "word|reading" so 不 (ふ) and 不 (ぶ) can differ.
    if authored:
        entry = authored.get(f'{word}|{reading}') or authored.get(word)
        if entry:
            return attach_furigana({
                'ja': entry['ja'],
                'reading': entry.get('reading', ''),
                'en': entry['en'],
                'source': 'authored',
            })

    candidates = []
    wanted = furigana.to_hiragana(reading) if reading else None

    def consider(sentence, bonus):
        score = score_sentence(sentence, word, readable)
        if score is not None and standalone(sentence['ja'], word):
            candidates.append((score + bonus, sentence))

    # Sentences filed under this exact word are the most trustworthy — but the
    # dump files 市場 (しじょう) and 市場 (いちば) separately, and a sentence
    # written for one must not be shown on the other's card.
    for sentence in examples.get(word, []):
        filed_as = furigana.to_hiragana(sentence.get('kana') or '')
        if wanted and filed_as and filed_as != wanted:
            continue
        consider(sentence, 15.0)

    if index is not None:
        # Otherwise scan sentences that contain the word's rarest character.
        rarest = min(word, key=lambda ch: len(index.get(ch, ())), default=None)
        for sentence in index.get(rarest, ()):
            if word in sentence['ja']:
                consider(sentence, 0.0)

    candidates.sort(key=lambda item: -item[0])
    for _score, best in candidates:
        example = attach_furigana(
            {'ja': best['ja'], 'en': best['en'], 'source': 'tatoeba'}
        )
        # The sentence must read the word the way the card does. A word with
        # two readings (下す: おろす / くだす) otherwise gets a sentence that
        # teaches the wrong one, with furigana contradicting the card.
        if wanted and furigana.reads_as(
            example.get('furigana'), example['ja'], word, wanted
        ) is not True:
            continue
        # うがい is also in ほうがいい, and the noun 借り in the verb 借りた.
        if exam.word_position(word.strip('～〜'), [example]) is None:
            continue
        return example
    return None


def normalise_reading(value):
    """Fold KANJIDIC readings to plain hiragana.

    KANJIDIC marks okurigana with a dot (おこ.る) and prefix/suffix positions
    with a hyphen (-のう); neither belongs on a flashcard.
    """
    out = []
    for ch in unmark(value):
        code = ord(ch)
        if 0x30A1 <= code <= 0x30F6:
            out.append(chr(code - 0x60))
        else:
            out.append(ch)
    return ''.join(out).split('.')[0].strip('-').strip()


def kanji_readings(data):
    """A kanji's on'yomi and kun'yomi, without okurigana."""
    on = dedupe(normalise_reading(r) for r in data.get('readings_on') or [])
    kun = dedupe(normalise_reading(r) for r in data.get('readings_kun') or [])
    # Whatever WaniKani teaches must be gradeable, even if KANJIDIC leaves it
    # out. A kanji with no kun'yomi keeps it with the on'yomi: 察 has さっ only
    # as a short form of さつ.
    for reading in data.get('wk_readings_on') or []:
        reading = normalise_reading(reading)
        if reading not in on and reading not in kun:
            on.append(reading)
    for reading in data.get('wk_readings_kun') or []:
        reading = normalise_reading(reading)
        if reading not in on and reading not in kun:
            (kun if kun else on).append(reading)
    return on, kun


def add_kanji_readings(vocab_items, kanji_all):
    """Give each single-kanji word every reading of its kanji, for reference.

    夜 is a card read よ, and most such kanji have no kanji card to say it is
    also や and よる. These are shown with the card, never accepted as answers:
    魚 on its own is not read ぎょ.
    """
    for item in vocab_items:
        data = kanji_all.get(item['characters'])
        if not data:
            continue
        on, kun = kanji_readings(data)
        endings = {}
        for reading in data.get('readings_kun') or []:
            _, _, ending = reading.strip('-').partition('.')
            if ending:
                endings.setdefault(normalise_reading(reading), ending)
            elif not reading.startswith('-'):
                endings[normalise_reading(reading)] = ''
        item['kanjiReadings'] = {
            'on': on,
            'kun': [f'{r}({endings[r]})' if endings.get(r) else r for r in kun],
        }


def build_kanji(n3, ordered, levels, vocab_by_kanji, examples, readable,
                index=None, authored=None):
    items = []
    for char, data in ordered:
        raw_wk_meanings = data.get('wk_meanings') or []
        wk_meanings = title_meanings(raw_wk_meanings)
        meanings = wk_meanings or title_meanings(data.get('meanings') or [])
        # A "^"-marked meaning is the one WaniKani quizzes on; lead with it.
        primary_meaning = next(
            (title_meanings([m])[0] for m in raw_wk_meanings if is_primary(m)),
            meanings[0] if meanings else '?',
        )
        if primary_meaning in meanings:
            meanings.remove(primary_meaning)
        meanings.insert(0, primary_meaning)

        readings_on, readings_kun = kanji_readings(data)
        # The "!"-marked reading is the one WaniKani teaches for this kanji.
        raw_wk = (data.get('wk_readings_on') or []) + (data.get('wk_readings_kun') or [])
        wk_all = dedupe(normalise_reading(r) for r in raw_wk)
        primary = next(
            (normalise_reading(r) for r in raw_wk if is_primary(r)),
            (wk_all or readings_on or readings_kun or [''])[0],
        )

        words = vocab_by_kanji.get(char, [])[:3]

        # Show the kanji in a real sentence, preferring one built around a word
        # that actually uses it.
        example = None
        for word in words:
            example = pick_example(
                word['characters'], examples, readable, index, authored, word['reading']
            )
            if example:
                break
        if not example:
            # A few kanji only appear in words outside the N3 list, written in
            # orthography Tatoeba never uses (浮ぶ, 御飯). Those get a sentence
            # authored against the character itself.
            example = pick_example(char, examples, readable, index, authored)
        items.append({
            'id': f'k-{char}',
            'type': 'kanji',
            'level': levels[char],
            'characters': char,
            'meanings': meanings,
            'primaryMeaning': primary_meaning,
            'readingsOn': readings_on,
            'readingsKun': readings_kun,
            'primaryReading': primary,
            'strokes': data.get('strokes'),
            'grade': data.get('grade'),
            'frequency': data.get('freq'),
            'wkLevel': data.get('wk_level'),
            'radicals': data.get('wk_radicals') or [],
            'exampleWords': [
                {'characters': w['characters'], 'reading': w['reading'],
                 'meaning': w['meanings'][0]}
                for w in words
            ],
            'examples': [example] if example else [],
        })
    return items


def card_text(row, corrections):
    """The word and reading a row of the N3 list puts on its card."""
    fix = corrections.get(source_key(row), {})
    # A handful of entries carry a part-of-speech note in the headword
    # itself ("しまった (かん)"); that does not belong on a card front.
    word = ANNOTATION_RE.sub('', fix.get('expression', row['expression']) or '').strip()
    reading = ANNOTATION_RE.sub('', fix.get('reading', row['reading']) or '').strip() or word
    # "在る; 有る" lists two spellings of one word; teach the first.
    return word.split(';')[0].strip(), reading.split(';')[0].strip()


def source_key(row):
    """How vocab_corrections.json names a row."""
    return f"{(row['expression'] or '').strip()}|{(row['reading'] or '').strip()}"


def difficulty(word, reading, kanji_all):
    """How hard a word is to learn, whatever its frequency: 0 is easiest.

    Judged on form alone: how late WaniKani teaches its hardest kanji (0 to
    60, and 0 for a word in kana), then more for each further kanji and for a
    long reading.
    """
    kanji = [ch for ch in word if KANJI_RE.match(ch)]
    hardest = max(
        ((kanji_all.get(ch) or {}).get('wk_level') or 60 for ch in kanji), default=0
    )
    return hardest + 5 * max(0, len(kanji) - 1) + 3 * max(0, len(reading) - 3)


def build_vocab(vocab_rows, kanji_levels, wordmeta, examples, readable, index, authored,
                kanji_all):
    seen = set()
    entries = []
    frequency = json.loads((SRC / 'vocab_frequency.json').read_text(encoding='utf-8'))
    corrections_path = SRC / 'vocab_corrections.json'
    corrections = (
        json.loads(corrections_path.read_text(encoding='utf-8'))
        if corrections_path.exists() else {}
    )
    applied = set()

    for row in vocab_rows:
        # The upstream list has a few entries whose reading and meaning do not
        # belong together; vocab_corrections.json records each fix and why.
        fix = corrections.get(source_key(row), {})
        if fix:
            applied.add(source_key(row))
        word, reading = card_text(row, corrections)
        if not word:
            continue
        key = (word, reading)
        if key in seen:
            continue
        seen.add(key)
        if word not in frequency:
            raise SystemExit(f'{word} is not in vocab_frequency.json: run word_frequency.py')

        chars = [ch for ch in word if KANJI_RE.match(ch)]
        n3_chars = [ch for ch in chars if ch in kanji_levels]
        meta = wordmeta.get(word, {})
        entries.append({
            'word': word,
            'reading': reading,
            'meanings': split_meanings(fix.get('meaning', row['meaning'])),
            'kanji': chars,
            'n3Kanji': n3_chars,
            'tier': meta.get('tier', 5),
            'common': bool(meta.get('common')),
            'zipf': frequency[word],
            'difficulty': difficulty(word, reading, kanji_all),
            'alsoRead': fix.get('also_read', []),
            'alsoAWord': fix.get('also_a_word'),
        })

    unused = [key for key in corrections if not key.startswith('_') and key not in applied]
    if unused:
        raise SystemExit(f'vocab_corrections.json has keys matching no entry: {unused}')

    max_level = max(kanji_levels.values()) if kanji_levels else 1

    # Words built from N3 kanji land on the level of their last kanji. Words
    # with no N3 kanji (kana words, N4/N5 compounds) are spread over the levels,
    # the most used first, instead of piling them all into level 1.
    free = [e for e in entries if not e['n3Kanji']]
    free.sort(key=lambda e: (-e['zipf'], e['word']))
    per_level = max(1, -(-len(free) // max_level))
    for position, entry in enumerate(free):
        entry['level'] = min(max_level, position // per_level + 1)
    for entry in entries:
        if entry['n3Kanji']:
            entry['level'] = max(kanji_levels[ch] for ch in entry['n3Kanji'])

    items = []
    for entry in sorted(entries, key=lambda e: (e['level'], -e['zipf'], e['word'])):
        example = pick_example(
            entry['word'], examples, readable, index, authored, entry['reading']
        )
        items.append({
            'id': f"v-{entry['word']}-{entry['reading']}",
            'type': 'vocabulary',
            'level': entry['level'],
            'characters': entry['word'],
            'reading': entry['reading'],
            'meanings': entry['meanings'],
            'primaryMeaning': entry['meanings'][0],
            'componentKanji': entry['n3Kanji'],
            'frequencyTier': entry['tier'],
            'common': entry['common'],
            'zipf': entry['zipf'],
            'difficulty': entry['difficulty'],
            'examples': [example] if example else [],
            'alsoRead': entry['alsoRead'],
        })
        # Another reading that is a word of its own (空: から, そら). It follows
        # the listed word, so merging keeps that card's id.
        other = entry['alsoAWord']
        if other:
            reading, meanings = other['reading'], split_meanings(other['meaning'])
            example = pick_example(
                entry['word'], examples, readable, index, authored, reading
            )
            items.append({
                **items[-1],
                'id': f"v-{entry['word']}-{reading}",
                'reading': reading,
                'meanings': meanings,
                'primaryMeaning': meanings[0],
                'examples': [example] if example else [],
                'alsoRead': [],
            })
    return merge_homographs(items)


def merge_homographs(items):
    """One card per written form, accepting every reading of it.

    品 is read both しな and ひん. As two cards, the reading question shows 品
    with nothing to say which reading it wants, so one of the two right answers
    is always marked wrong. The merged card keeps the first card's id (the
    others are listed in `aliases` so progress on them can be carried over),
    accepts all readings, and keeps each reading's meanings and sentence.
    """
    groups = defaultdict(list)
    for item in items:
        groups[item['characters']].append(item)

    merged = []
    for item in items:
        group = groups[item['characters']]
        if group[0] is not item:
            continue
        # A correction's "also_read" adds readings the word list leaves out.
        item['readings'] = dedupe(
            [card['reading'] for card in group]
            + [r for card in group for r in card['alsoRead']]
        )
        for card in group:
            card.pop('alsoRead')
        if len(group) > 1:
            item['senses'] = [
                {'reading': card['reading'], 'meanings': card['meanings']}
                for card in group
            ]
            item['meanings'] = dedupe(m for card in group for m in card['meanings'])
            item['componentKanji'] = dedupe(
                ch for card in group for ch in card['componentKanji']
            )
            item['frequencyTier'] = min(card['frequencyTier'] for card in group)
            item['common'] = any(card['common'] for card in group)
            examples = []
            for card in group:
                for example in card['examples']:
                    if all(example['ja'] != kept['ja'] for kept in examples):
                        examples.append(example)
            item['examples'] = examples
            item['aliases'] = [card['id'] for card in group[1:]]
        merged.append(item)
    return merged


# Single-kanji words taught on the kanji card instead of a card of their own.
# 市 was a kanji card answered "city" and a word card answered "market": two
# cards with the same front wanting different answers. 礼 likewise: a kanji
# card answered "thanks" and a word card answered "bow".
WORDS_ON_KANJI_CARD = {'市', '礼'}


def take_words_for_kanji_cards(vocab_items):
    """Split off the word cards that WORDS_ON_KANJI_CARD folds into kanji."""
    kept, taken = [], {}
    for item in vocab_items:
        if item['characters'] in WORDS_ON_KANJI_CARD:
            taken[item['characters']] = item
        else:
            kept.append(item)
    return kept, taken


def fold_words_into_kanji(kanji_items, words):
    """Give each kanji card its word's meanings, sentence and old id."""
    for item in kanji_items:
        word = words.get(item['characters'])
        if not word:
            continue
        item['meanings'] = dedupe(item['meanings'] + word['meanings'])
        for example in word['examples']:
            if all(example['ja'] != kept['ja'] for kept in item['examples']):
                item['examples'].append(example)
        item['aliases'] = [word['id'], *word.get('aliases', [])]


def build_grammar(grammar, max_level):
    blanks = exam.load_blanks()
    unknown = [key for key in blanks if key not in {e.get('id') for e in grammar}]
    if unknown:
        raise SystemExit(f'grammar_exam.json has ids matching no grammar point: {unknown}')
    items = []
    total = len(grammar) or 1
    per_level = max(1, -(-total // max_level))
    for index, entry in enumerate(grammar):
        level = entry.get('level') or min(max_level, index // per_level + 1)
        items.append({
            'id': entry.get('id') or f'g-{index + 1:03d}',
            'type': 'grammar',
            'level': level,
            'characters': entry['pattern'],
            'reading': entry.get('reading', ''),
            'meanings': entry['meanings'],
            'primaryMeaning': entry['meanings'][0],
            'formation': entry.get('formation', ''),
            'nuance': entry.get('nuance', ''),
            'examples': [
                attach_furigana(dict(example))
                for example in entry.get('examples', [])
            ],
        })
        add_exam_questions(items[-1], blanks.get(items[-1]['id']))
    return items


def add_exam_questions(item, entries):
    """Put the fill-in-the-blank and ★ questions on each grammar sentence."""
    examples = item['examples']
    if entries is None:
        raise SystemExit(f"grammar_exam.json has no entry for {item['id']}")
    if len(entries) != len(examples):
        raise SystemExit(
            f"grammar_exam.json {item['id']}: {len(entries)} entries for "
            f"{len(examples)} sentences"
        )
    for number, (example, entry) in enumerate(zip(examples, entries)):
        blank = exam.blank_question(example, entry, f"{item['id']}[{number}]")
        if blank:
            example['blank'] = blank
            order = exam.order_question(example['ja'], blank['answer'])
            if order:
                example['order'] = order


def main():
    (kanji_all, vocab_rows, examples, wordmeta, grammar, authored,
     neighbour_rows) = load_sources()
    n3, ordered, kanji_levels = assign_kanji_levels(kanji_all)
    readable = in_level_charset(kanji_all)

    index = index_pool(build_sentence_pool(examples))
    vocab_items = build_vocab(
        vocab_rows, kanji_levels, wordmeta, examples, readable, index, authored,
        kanji_all,
    )
    vocab_items, words_on_kanji = take_words_for_kanji_cards(vocab_items)

    vocab_by_kanji = defaultdict(list)
    for item in sorted(vocab_items, key=lambda v: (v['frequencyTier'], v['level'], v['characters'])):
        for ch in item['componentKanji']:
            vocab_by_kanji[ch].append({
                'characters': item['characters'],
                'reading': item['reading'],
                # A merged homograph lists the meanings of its first reading,
                # the one shown beside it.
                'meanings': (item.get('senses') or [item])[0]['meanings'],
            })

    # Fall back to neighbouring JLPT levels for kanji that no N3 word uses.
    uncovered = {char for char, _ in ordered if not vocab_by_kanji.get(char)}
    if uncovered:
        for row in neighbour_rows:
            word = ANNOTATION_RE.sub('', row['expression'] or '').strip()
            for ch in uncovered:
                if ch in word and len(vocab_by_kanji[ch]) < 3:
                    vocab_by_kanji[ch].append({
                        'characters': word,
                        'reading': ANNOTATION_RE.sub('', row['reading'] or '').strip(),
                        'meanings': split_meanings(row['meaning']),
                    })

    kanji_items = build_kanji(
        n3, ordered, kanji_levels, vocab_by_kanji, examples, readable, index,
        authored,
    )
    fold_words_into_kanji(kanji_items, words_on_kanji)
    max_level = max(kanji_levels.values())
    grammar_items = build_grammar(grammar, max_level)
    missing = [
        item['characters'] for item in kanji_items + vocab_items
        if len(item['examples']) < len(item.get('senses') or [item])
    ]
    if missing:
        raise SystemExit(
            'No sentence uses these as a word of their own; write one in '
            f'authored_examples.json: {" ".join(missing)}'
        )
    unused = furigana.unused_corrections()
    if unused:
        raise SystemExit(f'furigana_corrections.json has unused entries: {unused}')

    add_kanji_readings(vocab_items, kanji_all)
    exam.add_vocab_exam_data(vocab_items, kanji_all)

    for name, items in (
        ('kanji', kanji_items),
        ('vocabulary', vocab_items),
        ('grammar', grammar_items),
    ):
        path = OUT / f'{name}.json'
        path.write_text(
            json.dumps(items, ensure_ascii=False, indent=1), encoding='utf-8'
        )
        with_example = sum(1 for item in items if item['examples'])
        print(
            f'{name:11} {len(items):5} items  '
            f'{with_example:5} with an example '
            f'({with_example * 100 // max(1, len(items))}%)'
        )

    manifest = {
        'levels': max_level,
        'kanjiPerLevel': KANJI_PER_LEVEL,
        'counts': {
            'kanji': len(kanji_items),
            'vocabulary': len(vocab_items),
            'grammar': len(grammar_items),
        },
        'sources': {
            'kanji': 'davidluzgouveia/kanji-data (KANJIDIC + WaniKani)',
            'vocabulary': 'jamsinclair/open-anki-jlpt-decks n3',
            'sentences': 'Tatoeba, via jlpt-N3-tiered dump',
            'grammar': 'authored for this app',
        },
    }
    (OUT / 'manifest.json').write_text(
        json.dumps(manifest, ensure_ascii=False, indent=1), encoding='utf-8'
    )
    print(f'\n{max_level} levels, {KANJI_PER_LEVEL} kanji each')

    import similar
    if similar.build():
        raise SystemExit('similar_kanji.json needs fixing; see above.')


if __name__ == '__main__':
    main()
