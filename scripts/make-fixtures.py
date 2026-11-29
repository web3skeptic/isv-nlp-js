"""Refreshes data/ and src/__fixtures__ from the Python implementation (the reference).

    python3 scripts/make-fixtures.py

Needs the Python package checked out next to this folder (../isv_nlp). Run it
after changing the rules there or rebuilding the lexicon, then port the change
and run `npm test` here: the JavaScript output must match the Python output
line for line.
"""

from __future__ import annotations

import random
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from isv_nlp.evaluate import read_conllu  # noqa: E402
from isv_nlp.pipeline import Pipeline, to_conllu  # noqa: E402

OUT = Path(__file__).resolve().parents[1] / "src" / "__fixtures__"
DATA_SRC = ROOT / "isv_nlp" / "data"
DATA_OUT = Path(__file__).resolve().parents[1] / "data"
DATA_FILES = ("lexicon.tsv.gz", "guesser.json.gz", "mwe.json", "prep_gov.json", "valency.json")
GOLD = ROOT / "isv_nlp" / "tests" / "gold"
SETS = ("sample30", "test30", "test40b", "test40c")

# Input chosen to hit the tokenizer and the spelling keys where Python and
# JavaScript differ by default: Unicode classes, case mapping, normalisation.
AWKWARD = [
    "Prof. Novak živel v Pragě. Imaje 1 019 513 žitelja (2020.) i t.d. Ide domov!",
    "Grad imaje 426 km² i 3,14 % vody; cěna jest 1 200,50 € ili $5. Čto?! Ne... Da!!",
    "Piši na info@example.org ili gledaj https://example.org/a?b=c, www.test.sk. „Dobro“, rekl on. «Da», odgovorila ona — i odšla.",
    "J. R. R. Tolkien napisal \"Gospodar prstenov\". Sv. Kiril i sv. Metodij; XIX stolětje, XX. stolětje, tzv. zlato doba.",
    "Kȯgda bųdųći učeny člověk pisal dozvoljeńje, t́ma běše vsųdy. Čto-nebųď, kto-koli, iz-pod stola, d'Artagnan, O’Brien, rock’n’roll.",
    "ONA GOVORI GLASNO! on_line test_1 a_b 123abc abc123 ½ litra, 5³ = 125, 10°C, №5, §12.",
    "Żółć gęślą jaźń. Ñandú çà et là. Ελληνικά. 日本語 текст. İstanbul i Ǆungla.",
    "Medzuslovjansky jezyk jest razumlivy. Meždunarodny, međunarodny, mežunarodny! Ja ljublju cztati szkolne zsurnaly.",
    "Vy vidite, že to ne jest lehko: trěba učiti se, pisati i čitati. Možno jest tvoriti nove slova.",
    "- Kde jesi byl? - pytala ona.\n\n\n– V gradu, – odgovoril on.\r\nA potom?   \t Ničto.",
    "V Polsku, Čehiji i Slovakiji ljudi govoret slovjanskymi jezykami, a v Rumuniji ne.",
    "Jego dom jest veliky, a jej dom jest maly; jih dom stoji pri rěkě.",
]

LAT2CYR = {
    "lj": "љ", "nj": "њ", "dž": "џ", "šč": "щ", "ja": "я", "ju": "ю", "a": "а", "b": "б", "v": "в",
    "g": "г", "d": "д", "e": "е", "ě": "є", "ž": "ж", "z": "з", "i": "и", "j": "ј", "k": "к",
    "l": "л", "m": "м", "n": "н", "o": "о", "p": "п", "r": "р", "s": "с", "t": "т", "u": "у",
    "f": "ф", "h": "х", "c": "ц", "č": "ч", "š": "ш", "y": "ы",
}


def cyrillic(text: str) -> str:
    out, i = "", 0
    while i < len(text):
        two = text[i:i + 2].lower()
        if two in LAT2CYR:
            rep = LAT2CYR[two]
            out += rep.upper() if text[i].isupper() else rep
            i += 2
            continue
        rep = LAT2CYR.get(text[i].lower())
        out += (rep.upper() if text[i].isupper() else rep) if rep else text[i]
        i += 1
    return out


def main():
    pipe = Pipeline()
    OUT.mkdir(parents=True, exist_ok=True)

    # 0. the data files the JavaScript side reads: keep them the ones Python used
    DATA_OUT.mkdir(exist_ok=True)
    for name in DATA_FILES:
        shutil.copyfile(DATA_SRC / name, DATA_OUT / name)

    # 1. the gold sets, with their own tokenization
    sentences, texts = [], []
    for name in SETS:
        for meta, gold in read_conllu(str(GOLD / f"{name}.conllu")):
            sentences.append([(g[1], "SpaceAfter=No" not in g[9]) for g in gold])
            texts.append(meta["text"])
    (OUT / "pretokenized.conllu").write_text(to_conllu(pipe.process_sentences(sentences)), encoding="utf-8")

    # 2. plain text through the tokenizer: the same sentences, some in Cyrillic, plus the awkward ones
    random.seed(7)
    raw = AWKWARD + texts + [cyrillic(t) for t in random.sample(texts, 40)]
    (OUT / "raw.txt").write_text("\n".join(raw) + "\n", encoding="utf-8")
    (OUT / "raw.conllu").write_text(to_conllu(pipe.process("\n".join(raw) + "\n")), encoding="utf-8")
    print(f"{len(sentences)} pre-tokenized sentences, {len(raw)} lines of plain text -> {OUT}")


if __name__ == "__main__":
    main()
