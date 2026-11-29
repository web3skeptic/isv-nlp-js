# isv-nlp-js — the Interslavic rule-based parser in TypeScript

A port of the Python `isv_nlp` parser that runs in Node and in a browser
tab. Plain text in any spelling (standard Latin, etymological, Cyrillic) goes
in; tokens, lemmas, UPOS, UD features and a dependency tree come out, as
objects or as CoNLL-U. No trained model and no server: a dictionary-generated
lexicon plus hand-written grammar rules.

```ts
import { Pipeline, toConllu, toSentences } from '@interslavic/parser';
import { loadDataFromDir } from '@interslavic/parser/node';

const pipeline = new Pipeline(await loadDataFromDir());
const sentences = pipeline.process('Ja sedel tam, kogda lepy maly pes vbegl v vestibulj.');

toConllu(sentences);    // CoNLL-U text
toSentences(sentences); // [{ text, tokens: [{ id, form, lemma, upos, feats, head, deprel, misc, guess, spelling }] }]
```

In a browser the data comes over HTTP instead:

```ts
import { Pipeline, loadDataFromUrl } from '@interslavic/parser';

const pipeline = new Pipeline(await loadDataFromUrl('/data/'));
```

`new Pipeline(data, { parse: false })` stops after tagging and lemmatizing.

## Same output as Python

The port is checked against the Python implementation line by line.
`npm test` compares 140 pre-tokenized sentences and 192 lines of plain text
(with Cyrillic, URLs, numbers and other awkward input) to CoNLL-U files written
by Python. Before that, a one-off run over the 4,000-sentence silver treebank,
the validation set and the gold sets gave 0 differing lines out of about
145,000.

| | Python | this port (Node 24) |
|---|---|---|
| Load | 9.6 s, ~1 GB | 2.7 s, ~150 MB kept after loading |
| 4,000 sentences | 4.5 s | 0.8 s |

Accuracy is therefore the Python parser's. On its last blind test (35
sentences): UPOS 92.5%, lemma 90.0%, UFeats 81.1%, UAS 72.8%, LAS 67.2%.

The Python package is not in this repository. With both checked out side by
side (`isv_nlp/` next to this folder), after a change to the Python rules or a
lexicon rebuild:

```bash
python3 scripts/make-fixtures.py   # copies the data files to data/ and rewrites src/__fixtures__
```

then port the change and run `npm test` until the two agree again.

## Running it

Node 22.18+ runs the TypeScript sources directly; the build is only needed for
the browser.

```bash
npm install
npm test
echo "Oslo jest glavny grad Norvegije." | node src/cli.ts
node src/cli.ts -i text.txt -o text.conllu
node src/cli.ts --no-parse -i text.txt
node src/cli.ts --conllu gold.conllu          # keep the file's tokenization
```

Browser demo, with the parser in a Web Worker:

```bash
npm run build
npm run demo            # http://127.0.0.1:8791/
```

The demo has no server-side code. To host it statically, copy `demo/`, `dist/`
and `data/` to any web server.

## Data

The pipeline reads the five files in `data/` (5.6 MB in all):
`lexicon.tsv.gz`, `guesser.json.gz`, `mwe.json`, `prep_gov.json`,
`valency.json`. The Python package generates them from the Interslavic
dictionary (`python -m isv_nlp.build_lexicon`); the lexicon builder itself is
not ported.

To read them from somewhere else, pass a directory to `loadDataFromDir(dir)`,
to the CLI as `--data DIR`, or to the tests as `ISV_NLP_DATA=DIR`.

## Layout

| File | Python original | What it does |
|---|---|---|
| `src/normalize.ts` | `normalize.py` | spelling keys: strict, loose, ASCII |
| `src/chars.ts` | — | Python's character classes (`\w`, `\d`, `\s`, `isupper`) spelled out for JavaScript |
| `src/tokenizer.ts` | `tokenizer.py` | sentence splitting and tokenization |
| `src/closed-class.ts` | `closed_class.py` | hand-written function words |
| `src/analyzer.ts` | `analyzer.py` | lexicon lookup by spelling tier, suffix guesser |
| `src/disambiguate.ts` | `disambiguate.py` | Viterbi over the candidates with grammar rules |
| `src/parser.ts` | `parser.py` | clauses, phrases, predicate, arguments, clause linking |
| `src/conventions.ts` | `conventions.py` | final feature clean-up |
| `src/pipeline.ts` | `pipeline.py` | the pipeline, CoNLL-U and plain-object output |
| `src/data.ts`, `src/node.ts` | — | loading the data files (any runtime / Node) |

The package follows the conventions of
[medzuslovjansky/js-utils](https://github.com/medzuslovjansky/js-utils) (ESM
only, strip-only TypeScript, `node --test`, the same compiler options), so it
can move there as `packages/parser`.

## Known limits

- Words outside the dictionary (names, neologisms, foreign words, typos) fall
  back to the suffix guesser: about 15% of word tokens in the validation set.
- Multi-word dictionary entries are only used for fixed expressions
  (`bez obzira na`, `a takože` …) and reflexive verbs; idioms are not.
- The parser's attachment choices are heuristic: PP attachment (nmod vs obl),
  long coordinations and nested clauses are the weakest parts.
- Output follows UD Czech/Slovak conventions; there is no official Interslavic
  UD guideline yet.
- A clause with a future auxiliary and an infinitive ("My budemo govoriti")
  gets its subject attached as `obj`. The Python parser does the same; it is
  kept here so the two stay comparable, and should be fixed in both.
- The lexicon takes about 150 MB once loaded. Fine on a desktop browser,
  heavy on a phone.
