"""Build content/similar.json: groups of kanji that are easy to mix up.

The groups and their notes are picked by hand in sources/similar_kanji.json,
from candidates suggested by Lars Yencken's kanji similarity data (stroke edit
distance and radical overlap, CC BY 3.0) and the White Rabbit JLPT 3 flashcard
distractors in the same release. A metric alone pairs too many kanji that
only share a stroke count, so nothing is taken from it unchecked.

Look-alikes outside the N3 deck (大 for 太, 弓 for 引) are kept: they are often
the very ones that cause the mix-up. Their meaning and reading come from
KANJIDIC via sources/kanji_wk.json.

Run on its own or as the last step of build_content.py.
"""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE / 'sources'


def first_reading(entry):
    for reading in (entry.get('readings_on') or []) + (entry.get('readings_kun') or []):
        reading = reading.replace('-', '').split('.')[0]
        if reading:
            return reading
    return ''


def build():
    groups = json.loads((SRC / 'similar_kanji.json').read_text(encoding='utf-8'))
    deck = {item['characters'] for item in json.loads((HERE / 'kanji.json').read_text(encoding='utf-8'))}
    kanjidic = json.loads((SRC / 'kanji_wk.json').read_text(encoding='utf-8'))

    problems = []
    seen = set()
    out = []
    for group in groups:
        chars = list(group['kanji'])
        where = group['kanji']
        if len(chars) < 2 or len(set(chars)) != len(chars):
            problems.append(f'{where}: needs two or more different kanji')
        if where in seen:
            problems.append(f'{where}: listed twice')
        seen.add(where)
        if not any(char in deck for char in chars):
            problems.append(f'{where}: none of these is in the N3 deck')
        if not group.get('note', '').strip():
            problems.append(f'{where}: no note on how to tell them apart')
        members = []
        for char in chars:
            entry = kanjidic.get(char)
            if char not in deck and not entry:
                problems.append(f'{where}: {char} is not a known kanji')
                continue
            member = {'characters': char}
            if char in deck:
                member['id'] = f'k-{char}'
            else:
                meanings = entry.get('wk_meanings') or entry.get('meanings') or ['']
                member['meaning'] = meanings[0].lower()
                member['reading'] = first_reading(entry)
                if not member['meaning'] or not member['reading']:
                    problems.append(f'{where}: {char} has no meaning or reading of its own')
                if entry.get('jlpt_new'):
                    member['jlpt'] = f"N{entry['jlpt_new']}"
            members.append(member)
        out.append({'kanji': members, 'note': group['note'].strip()})

    if problems:
        print('\n'.join(problems))
        return 1

    covered = {member['characters'] for group in out for member in group['kanji']} & deck
    (HERE / 'similar.json').write_text(
        json.dumps(out, ensure_ascii=False, indent=1) + '\n', encoding='utf-8'
    )
    print(f'similar.json: {len(out)} groups covering {len(covered)} of {len(deck)} N3 kanji')
    return 0


if __name__ == '__main__':
    sys.exit(build())
