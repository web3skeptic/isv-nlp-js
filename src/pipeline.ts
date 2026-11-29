/**
 * Text -> tagged and parsed sentences: tokenize, analyze, disambiguate, parse.
 * Port of isv_nlp/pipeline.py.
 */

import { Analyzer, Token, featsStr } from './analyzer.ts';
import { applyConventions } from './conventions.ts';
import type { ParserData } from './data.ts';
import { Disambiguator } from './disambiguate.ts';
import { Parser } from './parser.ts';
import { tokenize } from './tokenizer.ts';
import type { RawToken } from './tokenizer.ts';

/** After one of these the next word counts as sentence-initial (capital letter says nothing). */
const RESTARTS = new Set(['-', '–', '—', '"', '„', '“', '«', '(', ':']);
/** Dictionary case numbers, as in the "(+2)" government notes. */
const CASE_BY_NUMBER: Record<string, string> = {
  '2': 'Gen', '3': 'Dat', '4': 'Acc', '5': 'Ins', '6': 'Loc',
};

export interface PipelineOptions {
  /** Build the dependency tree (default). Without it: tokens, lemmas, UPOS, FEATS only. */
  parse?: boolean;
}

export class Pipeline {
  readonly analyzer: Analyzer;
  private disambiguator: Disambiguator;
  private parser: Parser | null;

  constructor(data: ParserData, options: PipelineOptions = {}) {
    this.analyzer = new Analyzer(data);
    this.disambiguator = new Disambiguator(this.analyzer);
    this.parser = options.parse === false ? null : new Parser(data.valency);
  }

  /** Plain text in any spelling -> sentences of analysed tokens. */
  process(text: string): Token[][] {
    return this.processSentences(tokenize(text));
  }

  /** Pre-tokenized input: sentences of [form, spaceAfter] pairs. */
  processSentences(sentences: RawToken[][]): Token[][] {
    return sentences.map((s) => this.processSentence(s));
  }

  processSentence(pairs: RawToken[]): Token[] {
    const toks = this.tag(pairs);
    if (this.parser) {
      this.parser.parse(toks);
      applyConventions(toks);
    }
    return toks;
  }

  private tag(pairs: RawToken[]): Token[] {
    const toks = pairs.map(([form, spaceAfter], i) => {
      const start = i === 0 || RESTARTS.has(pairs[i - 1][0]);
      const t = new Token(i + 1, form, spaceAfter);
      t.cands = this.analyzer.analyze(form, start);
      return t;
    });
    this.markMultiword(toks);
    for (const t of toks) {
      if (t.gov.length === 0 && t.has('ADP')) t.gov = this.analyzer.prepGov.get(t.key) ?? [];
    }
    this.disambiguator.run(toks);
    return toks;
  }

  private markMultiword(toks: Token[]): void {
    for (let i = 0; i < toks.length; i++) {
      for (const m of this.analyzer.mwe.get(toks[i].key) ?? []) {
        const w = m.words;
        if (i + w.length > toks.length || !w.every((word, k) => toks[i + k].key === word)) continue;
        const head = toks[i];
        head.misc.MWE = m.lemma.replaceAll(' ', '_');
        head.misc.MWEPOS = m.pos;
        if (m.pos === 'prep.' && m.gov.length > 0) {
          head.gov = m.gov.map((g) => CASE_BY_NUMBER[g]);
          // the last word carries the government for the following noun phrase
          toks[i + w.length - 1].gov = head.gov;
        }
        for (const t of toks.slice(i + 1, i + w.length)) t.fixedTo = head.id;
        i += w.length - 1;
        break;
      }
    }
  }
}

/** A sentence as plain data: what a UI or a JSON API wants. */
export interface ParsedSentence {
  text: string;
  tokens: ParsedToken[];
}

export interface ParsedToken {
  id: number;
  form: string;
  lemma: string;
  upos: string;
  feats: Record<string, string>;
  head: number;
  deprel: string;
  misc: Record<string, string>;
  /** The word is not in the dictionary: lemma and features come from its ending. */
  guess: boolean;
  /** The word was found only through a looser spelling (ě/e, flavourisation, ASCII). */
  spelling: boolean;
}

export function sentenceText(toks: Token[]): string {
  return toks.map((t) => t.form + (t.spaceAfter ? ' ' : '')).join('').trim();
}

function miscOf(t: Token): Record<string, string> {
  const misc = { ...t.misc };
  if (!t.spaceAfter) misc.SpaceAfter = 'No';
  if (t.best?.source.startsWith('guess')) misc.Guess = 'Yes';
  return misc;
}

/**
 * Tokens in the shape of `Token` from `@interslavic/conllu` (id, form, lemma,
 * upos, feats, head, deprel, misc), plus two flags a UI can show.
 */
export function toSentences(sentences: Token[][]): ParsedSentence[] {
  return sentences.map((toks) => ({
    text: sentenceText(toks),
    tokens: toks.map((t) => ({
      id: t.id,
      form: t.form,
      lemma: t.best ? t.best.lemma : t.form,
      upos: t.upos,
      feats: t.best ? { ...t.best.feats } : {},
      head: t.head,
      deprel: t.deprel,
      misc: miscOf(t),
      guess: t.best?.source === 'guess',
      spelling: ['lex1', 'lex2', 'lex3'].includes(t.best?.source ?? ''),
    })),
  }));
}

export function toConllu(sentences: Token[][], startId = 1): string {
  const out: string[] = [];
  sentences.forEach((toks, n) => {
    out.push(`# sent_id = ${startId + n}`);
    out.push(`# text = ${sentenceText(toks)}`);
    for (const t of toks) {
      const b = t.best;
      const misc = Object.entries(miscOf(t))
        .map(([k, v]) => `${k}=${v}`)
        .join('|');
      out.push(
        [
          t.id,
          t.form,
          b ? b.lemma : t.form,
          b ? b.upos : 'X',
          '_',
          b ? featsStr(b.feats) : '_',
          t.head,
          t.deprel,
          '_',
          misc || '_',
        ].join('\t'),
      );
    }
    out.push('');
  });
  return out.join('\n') + '\n';
}
