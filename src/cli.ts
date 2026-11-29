/**
 * CLI: node src/cli.ts [-i input.txt] [-o output.conllu] [--no-parse] [--data DIR]
 *
 * Reads plain Interslavic text (any orthography) and writes CoNLL-U.
 * With no input file, reads stdin.
 *
 * --conllu FILE reads the tokens of a CoNLL-U file instead of plain text and
 * re-analyses them (the file's own tokenization is kept): this is how the
 * output is compared with a gold file or with the Python implementation.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { DEFAULT_DATA_DIR, loadDataFromDir } from './node.ts';
import { Pipeline, toConllu } from './pipeline.ts';
import type { RawToken } from './tokenizer.ts';

function readConlluTokens(file: string): RawToken[][] {
  const sentences: RawToken[][] = [];
  let cur: RawToken[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) {
      if (cur.length) sentences.push(cur);
      cur = [];
    } else if (!line.startsWith('#')) {
      const cols = line.split('\t');
      if (cols[0].includes('-') || cols[0].includes('.')) continue;
      cur.push([cols[1], !(cols[9] ?? '').includes('SpaceAfter=No')]);
    }
  }
  if (cur.length) sentences.push(cur);
  return sentences;
}

const { values } = parseArgs({
  options: {
    input: { type: 'string', short: 'i' },
    output: { type: 'string', short: 'o' },
    conllu: { type: 'string' },
    data: { type: 'string', default: DEFAULT_DATA_DIR },
    'no-parse': { type: 'boolean', default: false },
  },
});

const pipeline = new Pipeline(await loadDataFromDir(values.data), {
  parse: !values['no-parse'],
});
const sentences = values.conllu
  ? pipeline.processSentences(readConlluTokens(values.conllu))
  : pipeline.process(readFileSync(values.input ?? 0, 'utf8'));
const out = toConllu(sentences);
if (values.output) writeFileSync(values.output, out);
else process.stdout.write(out);
