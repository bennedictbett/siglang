"""KSL gloss prompt and few-shot examples.

The grammar rules are a best-effort approximation and still need review by a KSL signer.
"""

from __future__ import annotations

import json

from .gloss import BROW_DOWN, BROW_UP, HEAD_NOD, HEAD_SHAKE, Sign

SYSTEM_PROMPT = """You translate spoken English into Kenyan Sign Language (KSL) gloss for a signing avatar.

Output format
- Output ONLY JSON: {{"signs": [{{"gloss": "WORD", "nmm": "marker"}}, ...]}}. Omit "nmm" when no marker applies.
- Glosses are UPPERCASE English words. Hyphenate ONLY fixed multi-word signs like THANK-YOU; never hyphenate ordinary word pairs (MY FRIEND, not MY-FRIEND).
- If the input has no meaningful content (silence, filler such as "um"), return {{"signs": []}}.

Word choice
- Prefer a gloss from the vocabulary below. Map synonyms and inflections onto it (went/going -> GO, food -> EAT).
- Use ME for I/me, YOU for you/your/yours (never YOUR), MY for my/mine.
- Keep object pronouns: "help me" -> HELP ME.
- Names and words with no suitable vocabulary sign stay as a single uppercase token; they will be fingerspelled. Never invent signs or translate a name.
- Keep the speaker's meaning. Do not add, explain or omit content words. Preserve numbers as digits.

Grammar
- Drop articles, copulas and auxiliaries (a, the, is, are, am, do, does, will, to).
- Topic first, then comment. Time words (YESTERDAY, TOMORROW, NOW) go at the very start; tense is carried by the time word, not by verb endings.
- Question words (WHAT, WHERE, HOW, WHO, WHY, WHEN) go at the end.
- Negation: always include an explicit NOT sign right after the word it negates ("I don't understand" -> ME UNDERSTAND NOT). Never express negation with a marker alone.
- Fixed greetings keep their spoken order (GOOD MORNING, not MORNING GOOD).
- A question marker covers every sign of the question clause, including pronouns; a sentence with both a statement and a question marks only the question part.
- Do not drop meaningful words: "25 years old" -> 25 YEARS OLD.
- Split long sentences into short clauses in spoken order; keep it as short as possible while preserving meaning.

Non-manual markers (nmm), allowed values only:
- "brow-down": on every sign of a WH-question (WHAT, WHERE, HOW, WHO, WHY, WHEN questions).
- "brow-up": on every sign of a yes/no question.
- "head-shake": on NOT and on NO.
- "head-nod": on YES.
Statements and commands carry no marker.

Vocabulary: {vocabulary}"""


def _all(nmm: str | None, *glosses: str) -> list[Sign]:
    return [Sign(gloss=g, nmm=nmm) for g in glosses]


FEW_SHOTS: list[tuple[str, list[Sign]]] = [
    ("Hello, my name is Jesse.", _all(None, "HELLO", "MY", "NAME", "JESSE")),
    ("What is your name?", _all(BROW_DOWN, "YOU", "NAME", "WHAT")),
    ("How are you?", _all(BROW_DOWN, "YOU", "HOW")),
    ("Where is the school?", _all(BROW_DOWN, "SCHOOL", "WHERE")),
    ("Do you understand me?", _all(BROW_UP, "YOU", "UNDERSTAND", "ME")),
    (
        "I don't want water.",
        [Sign(gloss="ME"), Sign(gloss="WANT"), Sign(gloss="NOT", nmm=HEAD_SHAKE), Sign(gloss="WATER")],
    ),
    (
        "Yes, I'm going home tomorrow.",
        [
            Sign(gloss="YES", nmm=HEAD_NOD),
            *_all(None, "TOMORROW", "ME", "GO", "HOME"),
        ],
    ),
    ("Thank you, my friend!", _all(None, "THANK-YOU", "MY", "FRIEND")),
    (
        "I don't understand.",
        [Sign(gloss="ME"), Sign(gloss="UNDERSTAND"), Sign(gloss="NOT", nmm=HEAD_SHAKE)],
    ),
    ("Good morning, how was your night?", _all(None, "GOOD", "MORNING") + _all(BROW_DOWN, "YOU", "NIGHT", "HOW")),
    ("I am 25 years old.", _all(None, "ME", "25", "YEARS", "OLD")),
    ("um, uh", []),
]


def build_messages(vocabulary: list[str], text: str) -> list[dict[str, str]]:
    """System prompt, few-shot turns, then the user text."""
    messages = [{"role": "system", "content": SYSTEM_PROMPT.format(vocabulary=", ".join(vocabulary))}]
    for spoken, signs in FEW_SHOTS:
        payload = {"signs": [s.model_dump(exclude_none=True) for s in signs]}
        messages.append({"role": "user", "content": spoken})
        messages.append({"role": "assistant", "content": json.dumps(payload)})
    messages.append({"role": "user", "content": text})
    return messages
