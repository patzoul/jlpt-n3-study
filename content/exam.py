"""Exam-style questions for the grammar cards, in the two JLPT N3 formats.

Fill in the blank (文法形式の判断): the sentence with the grammar form taken
out and four forms to choose from. The gaps and wrong choices are written by
hand in sources/grammar_exam.json, since a wrong choice has to be wrong in that
particular sentence.

Sentence order (文の組み立て, the ★ question): four consecutive pieces of the
sentence, shuffled, to be put back in order; the answer is the piece that goes
in the third slot, marked ★. The pieces are cut automatically: janome splits
the sentence into words and each content word starts a new piece, taking the
particles and endings that follow it.
"""

import json
import re
from pathlib import Path

import furigana

SRC = Path(__file__).resolve().parent / 'sources'

# Parts of speech that start a new piece. Everything else (particles,
# auxiliaries, suffixes, dependent verbs such as the いる of している) is
# glued onto the piece before it.
STARTS = {'名詞', '動詞', '形容詞', '副詞', '連体詞', '接続詞', '感動詞', '接頭詞'}
# Dependent forms that stay attached even though their main class starts one.
ATTACHED = {('名詞', '接尾'), ('動詞', '非自立'), ('動詞', '接尾'),
            ('形容詞', '非自立'), ('形容詞', '接尾'), ('名詞', '特殊')}
PIECES = 4
STAR = 2  # zero-based: the third slot, as on the exam
END = '。！？!?」'


def load_blanks():
    path = SRC / 'grammar_exam.json'
    if not path.exists():
        return {}
    data = json.loads(path.read_text(encoding='utf-8'))
    return {key: value for key, value in data.items() if not key.startswith('_')}


def blank_question(example, entry, where):
    """{'answer', 'wrong'} for one sentence, or None when it has no entry.

    Stops the build on an entry that cannot work: a gap missing from the
    sentence or found twice, or wrong choices that repeat or include the
    answer.
    """
    if not entry:
        return None
    gap, *wrong = entry
    count = example['ja'].count(gap)
    if count != 1:
        raise SystemExit(f'grammar_exam.json {where}: {gap!r} occurs {count} times in {example["ja"]}')
    if len(wrong) != 3 or len(set(wrong)) != 3 or gap in wrong:
        raise SystemExit(f'grammar_exam.json {where}: need three different wrong choices, got {wrong}')
    return {'answer': gap, 'wrong': wrong}


def _units(sentence, gap):
    """(text, starts_piece) per token, split where the grammar gap begins.

    The gap always opens a piece of its own, so the puzzle is about where the
    grammar goes. Its last token runs on into the particles after it, which
    the exam also keeps together (〜っぱなしで, not 〜っぱなし + で).
    """
    gap_at = sentence.find(gap) if gap else -1
    gap_end = gap_at + len(gap) if gap_at != -1 else -1
    units = []
    offset = 0
    previous_prefix = False
    for token in furigana.get_tokenizer().tokenize(sentence):
        surface = token.surface
        begin, end = offset, offset + len(surface)
        offset = end
        pos = token.part_of_speech.split(',')
        major, minor = pos[0], pos[1]
        starts = (
            major in STARTS
            and (major, minor) not in ATTACHED
            and not previous_prefix
        )
        previous_prefix = major == '接頭詞'
        if gap_at != -1 and begin < gap_at < end:
            # The gap starts inside this token: cut the token there.
            cut = gap_at - begin
            units.append((surface[:cut], starts))
            units.append((surface[cut:], True))
            continue
        if begin == gap_at:
            starts = True
        elif gap_at < begin < gap_end:
            starts = False  # inside the gap: one piece
        units.append((surface, starts))
    return units


def chunks(sentence, gap=None):
    """The sentence cut into pieces, each a content word plus what follows."""
    pieces = []
    for text, starts in _units(sentence, gap):
        if starts or not pieces:
            pieces.append(text)
        else:
            pieces[-1] += text
    return pieces


def order_question(sentence, gap):
    """A ★ question built around the grammar gap, or None if too short.

    Returns the text before and after the four pieces, the pieces in their
    right order, and which of them is the ★ answer.
    """
    pieces = chunks(sentence, gap)
    # Final punctuation stays outside the puzzle.
    tail = ''
    while pieces and all(ch in END for ch in pieces[-1]):
        tail = pieces.pop() + tail
    if pieces:
        last = pieces[-1].rstrip(END)
        tail = pieces[-1][len(last):] + tail
        pieces[-1] = last
    if len(pieces) < PIECES:
        return None

    # Centre the window on the piece holding the start of the grammar gap so
    # the question is about the grammar, not word order elsewhere.
    position = sentence.find(gap) if gap else -1
    target, offset = 0, 0
    for index, piece in enumerate(pieces):
        if position != -1 and offset <= position < offset + len(piece):
            target = index
            break
        offset += len(piece)
    start = max(0, min(target - 1, len(pieces) - PIECES))
    window = pieces[start:start + PIECES]
    if len(set(window)) < PIECES:
        return None
    # A piece that is only punctuation is not a fair piece.
    if any(not piece.strip('、。') for piece in window):
        return None
    return {
        'before': ''.join(pieces[:start]),
        'pieces': window,
        'after': ''.join(pieces[start + PIECES:]) + tail,
        'star': STAR,
    }


# ------------------------------------------------------------ vocabulary
#
# The vocabulary questions need three things the deck does not carry: where
# the word sits in its sentence, its part of speech (so a wrong choice is the
# same kind of word), and, for the spelling question (表記), wrong ways of
# writing it. The app builds the questions themselves from these.

DAKUTEN = dict(zip('かきくけこさしすせそたちつてとはひふへほ',
                   'がぎぐげござじずぜぞだぢづでどばびぶべぼ'))
HANDAKUTEN = dict(zip('はひふへほ', 'ぱぴぷぺぽ'))
KANJI_CHAR = re.compile(r'[㐀-鿿]')


def part_of_speech(word):
    """noun, suru-noun, na-adj, i-adj, verb, adverb, conjunction or other."""
    tokens = list(furigana.get_tokenizer().tokenize(word))
    if not tokens:
        return 'other'
    pos = tokens[0].part_of_speech.split(',')
    major, minor = pos[0], pos[1]
    last = tokens[-1].part_of_speech.split(',')[0]
    if major == '動詞' or last == '動詞':
        return 'verb'
    if major == '形容詞':
        return 'i-adj'
    if major == '副詞':
        return 'adverb'
    if major == '接続詞':
        return 'conjunction'
    if major in ('感動詞', '連体詞', '助詞', '助動詞'):
        return 'other'
    if major == '名詞' and minor == '形容動詞語幹':
        return 'na-adj'
    if major == '名詞' and minor == 'サ変接続':
        return 'suru-noun'
    if major == '名詞' and minor == '副詞可能':
        return 'adverb' if not KANJI_CHAR.search(word) else 'noun'
    if major == '名詞':
        return 'noun'
    return 'other'


def word_position(word, examples):
    """(example index, offset) where the word appears whole in a sentence.

    Whole means janome starts and ends a word there, and reads it as the same
    part of speech as the word on its own. Otherwise と would be found inside
    とても, the noun 眺め inside the verb 眺めた, and だが inside のだが.
    """
    alone = [t.part_of_speech.split(',')[0] for t in furigana.get_tokenizer().tokenize(word)]
    for index, example in enumerate(examples):
        sentence = example.get('ja', '')
        tokens = []
        offset = 0
        for token in furigana.get_tokenizer().tokenize(sentence):
            tokens.append((offset, token.part_of_speech.split(',')[0]))
            offset += len(token.surface)
        starts = {begin: pos for begin, pos in tokens}
        bounds = set(starts) | {offset}
        start = sentence.find(word)
        while start != -1:
            end = start + len(word)
            if start in bounds and end in bounds and starts.get(start) == alone[0]:
                return index, start
            start = sentence.find(word, start + 1)
    return None


def plain_readings(record):
    """A kanji's readings in hiragana, okurigana and affix marks removed."""
    out = set()
    for reading in (record.get('readings_on') or []) + (record.get('readings_kun') or []):
        reading = reading.replace('-', '').split('.')[0]
        if reading:
            out.add(furigana.to_hiragana(reading))
    return out


def sound_variants(readings):
    """Readings plus the sound changes inside compounds: 日付 is ひ+づけ
    (rendaku) and 学校 is がっ+こう (a small っ for the last kana)."""
    out = set(readings)
    for reading in readings:
        first = reading[0]
        if first in DAKUTEN:
            out.add(DAKUTEN[first] + reading[1:])
        if first in HANDAKUTEN:
            out.add(HANDAKUTEN[first] + reading[1:])
        if len(reading) > 1 and reading[-1] in 'つくちき':
            out.add(reading[:-1] + 'っ')
    return out


def split_by_kanji(word, reading, kanji_data):
    """[(character, reading part), ...] for each character of the word, or
    None when the reading cannot be shared out among the kanji."""
    segments = furigana.align(word, reading)
    if not segments:
        return None
    out = []
    for text, part in segments:
        if part is None:
            out.extend((ch, None) for ch in text)
            continue
        chars = list(text)

        def share(i, rest):
            if i == len(chars):
                return [] if not rest else None
            record = kanji_data.get(chars[i])
            if not record:
                return None
            variants = sound_variants(plain_readings(record))
            for cut in range(len(rest) - (len(chars) - i - 1), 0, -1):
                if rest[:cut] in variants:
                    tail = share(i + 1, rest[cut:])
                    if tail is not None:
                        return [(chars[i], rest[:cut])] + tail
            return None

        shared = share(0, part)
        if shared is None:
            return None
        out.extend(shared)
    return out


def kanji_pool(kanji_data):
    """Kanji common enough to be a believable wrong spelling (N5 to N2)."""
    return {
        ch: record for ch, record in kanji_data.items()
        if record.get('jlpt_new') in (2, 3, 4, 5)
    }


def wrong_spellings(word, reading, kanji_data, pool, real_words, limit=3):
    """Ways the word could be miswritten, as the 表記 question tests.

    First choice is a kanji that reads the same in that place (提出 → 低出,
    定出), since that is the mistake a learner who knows the sound makes.
    Failing that, a kanji that looks alike (shares a WaniKani component).
    Never a real word, and never the word itself.
    """
    parts = split_by_kanji(word, reading, kanji_data)
    if not parts:
        return []
    by_position = []
    # A word written with one kanji (肌, 届く) is a different case: another
    # kanji with the same reading there is usually another way of writing the
    # same word (肌 / 膚, 早い / 速い), so only look-alikes that read
    # differently are wrong.
    single = sum(1 for _, part in parts if part is not None) == 1
    for position, (char, part) in enumerate(parts):
        if part is None:
            continue
        original = kanji_data.get(char, {})
        same_sound = [] if single else sorted(
            (c for c, record in pool.items()
             if c != char and part in sound_variants(plain_readings(record))),
            key=lambda c: pool[c].get('freq') or 9999,
        )
        reads_alike = {
            c for c, record in pool.items()
            if part in sound_variants(plain_readings(record))
        }
        components = set(original.get('wk_radicals') or [])
        strokes = original.get('strokes') or 0
        look_alike = sorted(
            (c for c, record in pool.items()
             if c != char and c not in same_sound
             and (not single or c not in reads_alike)
             and components & set(record.get('wk_radicals') or [])
             and abs((record.get('strokes') or 0) - strokes) <= 3),
            key=lambda c: (-len(components & set(pool[c].get('wk_radicals') or [])),
                           pool[c].get('freq') or 9999),
        )
        by_position.append((position, same_sound + look_alike))

    chars = [char for char, _ in parts]
    picked = []
    # Take one candidate per position in turn, so the wrong spellings do not
    # all change the same kanji.
    depth = 0
    while len(picked) < limit and any(depth < len(c) for _, c in by_position):
        for position, candidates in by_position:
            if depth < len(candidates) and len(picked) < limit:
                fake = chars[:]
                fake[position] = candidates[depth]
                fake = ''.join(fake)
                if fake != word and fake not in real_words and fake not in picked:
                    picked.append(fake)
        depth += 1
    return picked if len(picked) == limit else []


def load_synonyms():
    path = SRC / 'vocab_synonyms.json'
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding='utf-8'))
    return data['pairs']


def add_vocab_exam_data(items, kanji_data):
    """Put each vocabulary card's exam data on it, under 'exam'."""
    pool = kanji_pool(kanji_data)
    real_words = {item['characters'] for item in items}
    by_word = {item['characters']: item for item in items}

    synonyms = {}
    for pair in load_synonyms():
        missing = [w for w in pair if w not in by_word]
        if missing:
            raise SystemExit(f'vocab_synonyms.json: {missing} not in the vocabulary deck')
        a, b = pair
        synonyms.setdefault(a, []).append(b)
        synonyms.setdefault(b, []).append(a)

    for item in items:
        word = item['characters']
        data = {'pos': part_of_speech(word)}
        place = word_position(word, item.get('examples', []))
        if place:
            data['at'] = list(place)
        readings = item.get('readings') or [item['reading']]
        if place and KANJI_CHAR.search(word) and len(readings) == 1:
            spellings = wrong_spellings(word, item['reading'], kanji_data, pool, real_words)
            if spellings:
                data['spelling'] = spellings
        if word in synonyms:
            data['synonyms'] = synonyms[word]
        item['exam'] = data
