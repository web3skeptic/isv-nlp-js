/**
 * The JavaScript pipeline must give the same CoNLL-U as the Python one, line
 * for line. The expected files in __fixtures__ are written by
 * scripts/make-fixtures.py from the Python implementation.
 */

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { before, describe, it } from 'node:test';

import { DEFAULT_DATA_DIR, loadDataFromDir } from './node.ts';
import { Pipeline, toConllu } from './pipeline.ts';
import type { RawToken } from './tokenizer.ts';

const FIXTURES = path.join(import.meta.dirname, '__fixtures__');
const DATA_DIR = process.env.ISV_NLP_DATA ?? DEFAULT_DATA_DIR;
const fixture = (name: string) => readFileSync(path.join(FIXTURES, name), 'utf8');

function tokensOf(conllu: string): RawToken[][] {
  const sentences: RawToken[][] = [];
  let cur: RawToken[] = [];
  for (const line of conllu.split('\n')) {
    if (!line) {
      if (cur.length) sentences.push(cur);
      cur = [];
    } else if (!line.startsWith('#')) {
      const cols = line.split('\t');
      cur.push([cols[1], !cols[9].includes('SpaceAfter=No')]);
    }
  }
  return sentences;
}

/** Reports the first differing line with its sentence, instead of a 100 KB diff. */
function assertSameConllu(actual: string, expected: string): void {
  const a = actual.split('\n');
  const e = expected.split('\n');
  let text = '';
  for (let i = 0; i < Math.max(a.length, e.length); i++) {
    if (e[i]?.startsWith('# text')) text = e[i];
    if (a[i] !== e[i]) {
      assert.fail(`line ${i + 1} differs\n${text}\n  python: ${e[i]}\n  js:     ${a[i]}`);
    }
  }
}

describe(
  'parity with the Python implementation',
  { skip: existsSync(DATA_DIR) ? false : `no data files in ${DATA_DIR}` },
  () => {
    let pipeline: Pipeline;

    before(async () => {
      pipeline = new Pipeline(await loadDataFromDir(DATA_DIR));
    });

    it('analyses pre-tokenized sentences the same way', () => {
      const expected = fixture('pretokenized.conllu');
      const sentences = pipeline.processSentences(tokensOf(expected));
      assert.equal(sentences.length, 140);
      assertSameConllu(toConllu(sentences), expected);
    });

    it('tokenizes and analyses plain text the same way', () => {
      const sentences = pipeline.process(fixture('raw.txt'));
      assertSameConllu(toConllu(sentences), fixture('raw.conllu'));
    });

    it('tags without parsing', async () => {
      const tagger = new Pipeline(await loadDataFromDir(DATA_DIR), { parse: false });
      const [toks] = tagger.process('Oslo jest glavny grad Norvegije.');
      assert.deepEqual(
        toks.map((t) => [t.form, t.best?.lemma, t.upos, t.head]),
        [
          ['Oslo', 'Oslo', 'PROPN', 0],
          ['jest', 'byti', 'AUX', 0],
          ['glavny', 'glavny', 'ADJ', 0],
          ['grad', 'grad', 'NOUN', 0],
          ['Norvegije', 'Norvegija', 'PROPN', 0],
          ['.', '.', 'PUNCT', 0],
        ],
      );
    });

    it('finds the subject by agreement and shares a preposition across conjuncts', () => {
      const byForm = (text: string) => {
        const [toks] = pipeline.process(text);
        return new Map(toks.map((t) => [t.form, t]));
      };
      let t = byForm('Tutoj sposob ja imenuju lěpšim.');
      assert.equal(t.get('ja')!.deprel, 'nsubj');
      assert.equal(t.get('sposob')!.deprel, 'obj');
      assert.equal(t.get('sposob')!.best!.feats.Case, 'Acc');
      t = byForm('On govoril s bratom, sestroju i drugom.');
      for (const w of ['sestroju', 'drugom']) {
        assert.equal(t.get(w)!.deprel, 'conj');
        assert.equal(t.get(w)!.head, t.get('bratom')!.id);
      }
      assert.equal(t.get('i')!.head, t.get('drugom')!.id);
    });
  },
);
