/**
 * Morphological analysis: every token gets a list of candidate analyses.
 * Port of isv_nlp/analyzer.py.
 *
 * Sources, in order of trust:
 *   closed-class table  >  generated lexicon (strict > loose > ascii key)  >  suffix guesser
 * Each candidate carries a prior score; the disambiguator adds context scores
 * and picks one.
 */

import { hasNoAlnum, isUpper, startsUpper } from './chars.ts';
import { CLOSED, PREP_GOV_EXTRA } from './closed-class.ts';
import type { ClosedEntry } from './closed-class.ts';
import type { GuessRule, MweEntry, ParserData } from './data.ts';
import { keyAscii, keyLoose, keyStrict, standard } from './normalize.ts';

/** Penalty by spelling tier: strict, loose, ascii, flavour. */
const TIER_PENALTY = [0.0, -0.35, -0.7, -0.6];
const ETYM_LETTERS = /[ęėųȯåě]/;
/**
 * Flavourised spellings: what a writer may put for a standard letter whose
 * etymological source varies (ę -> a/ja, ų -> o, ė/ȯ -> o/a, å -> o,
 * ě -> i/ie/je/e). [input substring, standard substring]
 */
const FLAVOUR_SUBS: Array<[string, string]> = [
  ['ja', 'e'], ['ie', 'ě'], ['je', 'ě'], ['a', 'e'], ['o', 'u'], ['o', 'e'],
  ['o', 'a'], ['a', 'o'], ['i', 'ě'], ['e', 'ě'],
];
const CLOSED_PRIOR = 2.0;
const SYM_CHARS = new Set('%‰€$£¥°²³+=<>×÷§#&@~^|±µ№');
const CACHE_LIMIT = 200_000;

const NUMBER = /^\p{Nd}[\p{Nd}\xa0  ]*([.,]\p{Nd}+)?$/u;
const ROMAN = /^[IVXLCDM]+$/;
const URL_OR_EMAIL = /^(?:https?:\/\/|www\.|[\p{L}\p{N}_.+-]+@)/u;
const ENDS_IN_VOWEL = /[aeiouy]$/;

export type Feats = Record<string, string>;

export interface Analysis {
  lemma: string;
  upos: string;
  feats: Feats;
  score: number;
  /** closed | lex0..lex3 (spelling tier) | guess | num | url | punct */
  source: string;
}

export function parseFeats(text: string): Feats {
  const feats: Feats = {};
  if (!text || text === '_') return feats;
  for (const pair of text.split('|')) {
    const eq = pair.indexOf('=');
    feats[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return feats;
}

/** FEATS column: `Key=Value` pairs sorted by key, case-insensitively. */
export function featsStr(feats: Feats): string {
  const keys = Object.keys(feats);
  if (keys.length === 0) return '_';
  const lower = new Map(keys.map((k) => [k, k.toLowerCase()]));
  keys.sort((a, b) => {
    const la = lower.get(a)!;
    const lb = lower.get(b)!;
    return la < lb ? -1 : la > lb ? 1 : 0;
  });
  return keys.map((k) => `${k}=${feats[k]}`).join('|');
}

/** The values of a feature as a set: `Gender=Masc,Neut` -> {Masc, Neut}. */
export function featValues(a: Analysis, name: string): Set<string> {
  const v = a.feats[name];
  return new Set(v ? v.split(',') : []);
}

export class Token {
  id: number;
  form: string;
  spaceAfter: boolean;
  cands: Analysis[] = [];
  best: Analysis | null = null;
  head = 0;
  deprel = 'dep';
  misc: Record<string, string> = {};
  /** Cases governed, for prepositions. */
  gov: string[] = [];
  /** >0: part of a multiword expression headed by the token with that id. */
  fixedTo = 0;
  #key: string | undefined;

  constructor(id: number, form: string, spaceAfter = true) {
    this.id = id;
    this.form = form;
    this.spaceAfter = spaceAfter;
  }

  get upos(): string {
    return this.best ? this.best.upos : 'X';
  }

  /** Strict lookup key of the form, computed once. */
  get key(): string {
    return (this.#key ??= keyStrict(this.form));
  }

  has(...upos: string[]): boolean {
    return this.cands.some((c) => upos.includes(c.upos));
  }
}

function copy(a: Analysis): Analysis {
  return { ...a, feats: { ...a.feats } };
}

/** Python-style slice end: a negative end counts from the end of the array. */
function cut(chars: string[], n: number): string {
  return (n ? chars.slice(0, chars.length - n) : chars).join('');
}

function lowerFirst(text: string): string {
  const [first = '', ...rest] = text;
  return first.toLowerCase() + rest.join('');
}

function upperFirst(text: string): string {
  const [first = '', ...rest] = text;
  return first.toUpperCase() + rest.join('');
}

function addTo(index: Map<string, string | string[]>, key: string, value: string): void {
  const cur = index.get(key);
  if (cur === undefined) index.set(key, value);
  else if (typeof cur === 'string') {
    if (cur !== value) index.set(key, [cur, value]);
  } else if (!cur.includes(value)) cur.push(value);
}

function sortedFrom(index: Map<string, string | string[]>, key: string): string[] {
  const cur = index.get(key);
  if (cur === undefined) return [];
  return typeof cur === 'string' ? [cur] : [...cur].sort();
}

/**
 * The generated lexicon, kept in typed arrays rather than as one object per
 * row: 850k rows as objects would cost several times the memory, which matters
 * in a browser tab.
 */
class Lexicon {
  /** strict key -> index of its first row; rows of one key are chained by `next`. */
  readonly first = new Map<string, number>();
  private next: Int32Array;
  private lemma: Int32Array;
  private upos: Uint8Array;
  private feats: Uint16Array;
  private prior: Float64Array;
  private size = 0;
  private lemmas: string[] = [];
  private uposes: string[] = [];
  private featses: string[] = [];
  /** Strict keys whose dictionary spelling has a letter that writers vary. */
  readonly etymKeys = new Set<string>();
  /** Strict keys of adjective lemmas. */
  readonly adjLemmas = new Set<string>();

  constructor(rows: number) {
    this.next = new Int32Array(rows).fill(-1);
    this.lemma = new Int32Array(rows);
    this.upos = new Uint8Array(rows);
    this.feats = new Uint16Array(rows);
    this.prior = new Float64Array(rows);
  }

  static parse(source: Uint8Array | string): Lexicon {
    const lemmaIds = new Map<string, number>();
    const uposIds = new Map<string, number>();
    const featsIds = new Map<string, number>();
    const intern = (ids: Map<string, number>, list: string[], value: string) => {
      let id = ids.get(value);
      if (id === undefined) {
        ids.set(value, (id = list.length));
        list.push(value);
      }
      return id;
    };

    const lines = typeof source === 'string' ? splitLines(source) : decodeLines(source);
    const lex = new Lexicon(lines.count);
    for (const line of lines.each()) {
      if (!line) continue;
      const [form, lemma, upos, feats, freq] = line.split('\t');
      const key = keyStrict(form);
      if (ETYM_LETTERS.test(form)) lex.etymKeys.add(key);
      const prior = Math.log1p(parseInt(freq, 10)) / 10.0;
      const lemmaId = intern(lemmaIds, lex.lemmas, lemma);
      const uposId = intern(uposIds, lex.uposes, upos);
      const featsId = intern(featsIds, lex.featses, feats);
      if (upos === 'ADJ') lex.adjLemmas.add(keyStrict(lemma));
      lex.add(key, lemmaId, uposId, featsId, prior);
    }
    return lex;
  }

  /** A row repeated under the same key keeps its place and the higher prior. */
  private add(key: string, lemma: number, upos: number, feats: number, prior: number): void {
    let row = this.first.get(key);
    let last = -1;
    while (row !== undefined && row !== -1) {
      if (this.lemma[row] === lemma && this.upos[row] === upos && this.feats[row] === feats) {
        if (prior > this.prior[row]) this.prior[row] = prior;
        return;
      }
      last = row;
      row = this.next[row];
    }
    const at = this.size++;
    this.lemma[at] = lemma;
    this.upos[at] = upos;
    this.feats[at] = feats;
    this.prior[at] = prior;
    if (last === -1) this.first.set(key, at);
    else this.next[last] = at;
  }

  has(key: string): boolean {
    return this.first.has(key);
  }

  *rows(key: string): Generator<[lemma: string, upos: string, feats: string, prior: number]> {
    let row = this.first.get(key) ?? -1;
    while (row !== -1) {
      yield [
        this.lemmas[this.lemma[row]],
        this.uposes[this.upos[row]],
        this.featses[this.feats[row]],
        this.prior[row],
      ];
      row = this.next[row];
    }
  }
}

interface Lines {
  count: number;
  each(): Iterable<string>;
}

function splitLines(text: string): Lines {
  const lines = text.split('\n');
  return { count: lines.length, each: () => lines };
}

/**
 * Decodes line by line, so the 80 MB of lexicon text never exist as one
 * string that every stored substring would keep alive.
 */
function decodeLines(bytes: Uint8Array): Lines {
  let count = 1;
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) count++;
  return {
    count,
    *each() {
      const decoder = new TextDecoder();
      let start = 0;
      while (start < bytes.length) {
        let end = bytes.indexOf(10, start);
        if (end === -1) end = bytes.length;
        yield decoder.decode(bytes.subarray(start, end));
        start = end + 1;
      }
    },
  };
}

export class Analyzer {
  private lex: Lexicon;
  private closed = new Map<string, ClosedEntry[]>();
  private loose = new Map<string, string | string[]>();
  private ascii = new Map<string, string | string[]>();
  private guesser: Map<string, GuessRule[]>;
  private cache = new Map<string, Analysis[]>();
  /** preposition (strict key) -> cases it governs */
  readonly prepGov: Map<string, string[]>;
  /** first word (strict key) -> multiword expressions starting with it, longest first */
  readonly mwe: Map<string, MweEntry[]>;

  constructor(data: ParserData) {
    this.lex = Lexicon.parse(data.lexicon);
    for (const [form, items] of CLOSED) {
      const key = keyStrict(form);
      let list = this.closed.get(key);
      if (!list) this.closed.set(key, (list = []));
      for (const item of items) {
        if (!list.some((it) => it[0] === item[0] && it[1] === item[1] && it[2] === item[2])) {
          list.push(item);
        }
      }
    }
    for (const keys of [this.lex.first.keys(), this.closed.keys()]) {
      for (const key of keys) {
        addTo(this.loose, keyLoose(key), key);
        addTo(this.ascii, keyAscii(key), key);
      }
    }
    this.prepGov = new Map(Object.entries(data.prepGov));
    for (const [prep, cases] of PREP_GOV_EXTRA) {
      const key = keyStrict(prep);
      if (!this.prepGov.has(key)) this.prepGov.set(key, cases);
    }
    this.guesser = new Map(Object.entries(data.guesser));
    this.mwe = loadMwe(data.mwe);
  }

  analyze(form: string, sentStart: boolean): Analysis[] {
    if (NUMBER.test(form)) {
      return [{ lemma: form, upos: 'NUM', feats: { NumForm: 'Digit', NumType: 'Card' }, score: 1.0, source: 'num' }];
    }
    if (ROMAN.test(form) && form.length > 1 && /[IVX]/.test(form)) {
      return [{ lemma: form, upos: 'NUM', feats: { NumForm: 'Roman', NumType: 'Ord' }, score: 0.5, source: 'num' }];
    }
    if (URL_OR_EMAIL.test(form)) {
      return [{ lemma: form, upos: 'X', feats: {}, score: 1.0, source: 'url' }];
    }
    if (hasNoAlnum(form)) {
      const upos = [...form].every((ch) => SYM_CHARS.has(ch)) ? 'SYM' : 'PUNCT';
      return [{ lemma: form, upos, feats: {}, score: 1.0, source: 'punct' }];
    }
    const cacheKey = `${sentStart ? 1 : 0}${form}`;
    let cached = this.cache.get(cacheKey);
    if (!cached) {
      if (this.cache.size >= CACHE_LIMIT) this.cache.clear();
      this.cache.set(cacheKey, (cached = this.analyzeWord(form, sentStart)));
    }
    return cached.map(copy);
  }

  private analyzeWord(form: string, sentStart: boolean): Analysis[] {
    const cands: Analysis[] = [];
    const k = keyStrict(form);
    for (const [lemma, upos, feats] of this.closed.get(k) ?? []) {
      cands.push({ lemma, upos, feats: parseFeats(feats), score: CLOSED_PRIOR, source: 'closed' });
    }
    const tiers: Array<[tier: number, keys: () => string[]]> = [
      [0, () => (this.lex.has(k) ? [k] : [])],
      [1, () => sortedFrom(this.loose, keyLoose(form))],
      [3, () => this.flavourKeys(k)],
      [2, () => sortedFrom(this.ascii, keyAscii(form))],
    ];
    const kLength = [...k].length;
    for (const [tier, keys] of tiers) {
      const hits = keys().filter((kk) => this.lex.has(kk));
      if (hits.length === 0) continue;
      for (const kk of hits) {
        const pen = TIER_PENALTY[tier] - (tier && [...kk].length !== kLength ? 0.35 : 0.0);
        for (const [lemma, upos, fts, prior] of this.lex.rows(kk)) {
          const feats = parseFeats(fts);
          if (upos === 'ADV' && Object.keys(feats).length === 0 && this.isAdjAdverb(lemma)) {
            feats.Degree = 'Pos';
          }
          cands.push({ lemma, upos, feats, score: prior + pen, source: `lex${tier}` });
        }
      }
      break;
    }
    const capital = startsUpper(form);
    if (capital && !sentStart) {
      // proper names: prefer PROPN readings; nouns from the lexicon can be names too
      for (const c of cands) if (c.upos === 'PROPN') c.score += 0.5;
    }
    const closed = cands.some((c) => c.source === 'closed');
    const exact = cands.some((c) => c.source === 'closed' || c.source === 'lex0');
    if (capital && cands.length > 0 && cands.every((c) => c.source === 'lex3')) {
      // a capitalised word matched only through flavour spelling ("Oslo" ~ osle) is more likely a name
      for (const c of cands) c.score -= 0.4;
      cands.push(...this.guess(form, true));
    }
    if (cands.length === 0) {
      // unknown word: a capitalised one mid-sentence is most likely a name
      if (capital && sentStart) {
        cands.push(...this.guess(form, true));
        cands.push(...this.guess(form, false, true));
      } else {
        cands.push(...this.guess(form, capital));
      }
    } else if (capital && !sentStart && !closed && !cands.some((c) => c.upos === 'PROPN')) {
      cands.push(...this.guess(form, true, true));
    } else if (!exact) {
      // only a loose-spelling match: let the suffix guesser compete with it
      cands.push(...this.guess(form, false, true));
    }
    // collapse exact duplicates, keeping the better score in the first one's place
    const uniq = new Map<string, Analysis>();
    for (const c of cands) {
      const key = `${c.lemma}\u0001${c.upos}\u0001${featsStr(c.feats)}`;
      const seen = uniq.get(key);
      if (!seen || seen.score < c.score) uniq.set(key, c);
    }
    return [...uniq.values()].sort((a, b) => b.score - a.score);
  }

  /** 'čast' -> 'čest' (čęsť), 'rokami' -> 'rukami' (rųkami): up to two substitutions. */
  private flavourKeys(k: string): string[] {
    if ([...k].length < 3) return [];
    const found = new Set<string>();
    let frontier = new Set([k]);
    for (let round = 0; round < 2; round++) {
      const next = new Set<string>();
      for (const w of frontier) {
        for (const [src, dst] of FLAVOUR_SUBS) {
          let start = w.indexOf(src);
          while (start >= 0) {
            const cand = w.slice(0, start) + dst + w.slice(start + src.length);
            if (this.lex.etymKeys.has(cand)) found.add(cand);
            next.add(cand);
            start = w.indexOf(src, start + 1);
          }
        }
      }
      if (found.size > 0) break;
      frontier = next;
    }
    return [...found].sort();
  }

  /** 'ohotno' <- ohotny, 'bystro' <- bystry: adverbs derived from adjectives get Degree=Pos. */
  private isAdjAdverb(lemma: string): boolean {
    const k = keyStrict(lemma);
    if (!(k.endsWith('o') || k.endsWith('e')) || k.includes(' ')) return false;
    const stem = k.slice(0, -1);
    return ['y', 'i', 'ny'].some((end) => this.lex.adjLemmas.has(stem + end));
  }

  guess(form: string, propn = false, weak = false): Analysis[] {
    const k = [...keyStrict(form)];
    const std = [...standard(form)];
    const out: Analysis[] = [];
    const lowerLemma = !propn && startsUpper(form) && !isUpper(form);
    for (let n = Math.min(5, k.length - 2); n > 0; n--) {
      const entries = this.guesser.get(k.slice(-n).join(''));
      if (!entries || entries.length === 0) continue;
      for (const [ruleUpos, fts, rule, prob] of entries) {
        const colon = rule.indexOf(':');
        let lemma = cut(std, parseInt(rule.slice(0, colon), 10)) + rule.slice(colon + 1);
        let upos = ruleUpos;
        if (lowerLemma) lemma = lowerFirst(lemma);
        if (propn) {
          if (upos !== 'NOUN' && upos !== 'ADJ') continue;
          if (upos === 'NOUN') {
            upos = 'PROPN';
            lemma = upperFirst(lemma);
          } else {
            // "Češske Avialinije": adjective in a name, lemma stays lower-case
            lemma = lowerFirst(lemma);
          }
        }
        const score = 0.6 * prob * (weak ? 0.5 : 1.0) - 0.4 + 0.05 * n;
        out.push({ lemma, upos, feats: parseFeats(fts), score, source: 'guess' });
      }
      break;
    }
    if (propn) {
      // foreign / unadapted names are mostly nominative or indeclinable
      const key = k.join('');
      const feats: Feats = !ENDS_IN_VOWEL.test(key) || key.endsWith('o') ? { Case: 'Nom' } : {};
      out.push({ lemma: std.join(''), upos: 'PROPN', feats, score: 0.15, source: 'guess' });
    }
    if (out.length === 0) {
      out.push({ lemma: std.join(''), upos: 'X', feats: {}, score: -1.0, source: 'guess' });
    }
    return out;
  }
}

function loadMwe(entries: MweEntry[]): Map<string, MweEntry[]> {
  const out = new Map<string, MweEntry[]>();
  const seen = new Set<string>();
  for (const m of entries) {
    const words = m.words.filter((w) => w !== '...');
    const id = words.join('\u0001');
    if (words.length < 2 || m.words.includes('...') || seen.has(id)) continue;
    seen.add(id);
    let list = out.get(words[0]);
    if (!list) out.set(words[0], (list = []));
    list.push({ ...m, words });
  }
  for (const list of out.values()) list.sort((a, b) => b.words.length - a.words.length);
  return out;
}
