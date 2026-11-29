/**
 * Rule-based disambiguation of candidate analyses.
 * Port of isv_nlp/disambiguate.py.
 *
 * The sentence is decoded with Viterbi over the candidate lists. Scores are
 * hand-written grammar rules, no training data:
 *
 *   unary    priors (frequency, source) + positional rules (vocative needs a
 *            comma, locative needs a preposition, Nom before the verb, ...)
 *   binary   rules between adjacent words: preposition -> case government,
 *            attribute <-> noun agreement, aux + l-participle, numeral + noun,
 *            noun + genitive attribute, subject <-> verb agreement, ...
 *
 * Two passes: the first finds the finite verbs, the second adds clause
 * position rules (subject before the verb, object after it).
 */

import type { Analysis, Analyzer, Token } from './analyzer.ts';
import { featValues } from './analyzer.ts';
import { startsUpper } from './chars.ts';
import { keyStrict } from './normalize.ts';

const NOMINAL = ['NOUN', 'PROPN', 'PRON', 'ADJ', 'DET', 'NUM'];
const ATTRIB = ['ADJ', 'DET'];
const HEADLIKE = ['NOUN', 'PROPN'];
const ATTRIB_OR_HEAD = [...ATTRIB, ...HEADLIKE, 'NUM'];
const SMALL_NUMS = new Set(['dva', 'tri', 'četyri', 'oba', 'obadva', 'obydva']);
const QUANT_ADV = new Set([
  'mnogo', 'malo', 'veliko', 'dosta', 'dovolno', 'koliko', 'toliko', 'nekoliko', 'několiko',
]);
const CASE_PRIOR: Record<string, number> = { Nom: 0.2, Acc: 0.1, Gen: 0.05 };

/** Attribute a agrees with nominal b in case, number, gender, animacy. */
export function agree(a: Analysis, b: Analysis): boolean {
  const ca = a.feats.Case;
  const cb = b.feats.Case;
  if (!ca || !cb || ca !== cb) return false;
  const na = a.feats.Number;
  const nb = b.feats.Number;
  if (na && nb && na !== nb) return false;
  const ga = featValues(a, 'Gender');
  const gb = featValues(b, 'Gender');
  if (ga.size && gb.size && ![...ga].some((g) => gb.has(g))) return false;
  const aa = a.feats.Animacy;
  const ab = b.feats.Animacy;
  if (aa && ab && aa !== ab) return false;
  if (aa === 'Anim' && gb.size && !gb.has('Masc')) return false;
  return true;
}

export function isFinite(a: Analysis): boolean {
  return (a.upos === 'VERB' || a.upos === 'AUX') && a.feats.VerbForm === 'Fin';
}

export function isLPart(a: Analysis): boolean {
  return (
    (a.upos === 'VERB' || a.upos === 'AUX') &&
    a.feats.VerbForm === 'Part' &&
    a.feats.Tense === 'Past'
  );
}

export class Disambiguator {
  private an: Analyzer;

  constructor(analyzer: Analyzer) {
    this.an = analyzer;
  }

  private unary(toks: Token[], i: number, c: Analysis, verbs: number[] | null): number {
    let s = c.score;
    const t = toks[i];
    const prev = i > 0 ? toks[i - 1] : null;
    const next = i + 1 < toks.length ? toks[i + 1] : null;
    const f = c.feats;
    const cas = f.Case;
    const last = toks.length ? toks[toks.length - 1].form : '';
    const pronType = f.PronType ?? '';

    if (cas === 'Voc') {
      const nearComma =
        (prev !== null && ',!'.includes(prev.form)) ||
        (next !== null && ',!'.includes(next.form)) ||
        i === 0;
      s += nearComma ? -0.3 : -1.2;
    }
    if (cas === 'Loc' && c.upos !== 'ADP') {
      if (!this.prepBefore(toks, i)) s -= 1.0;
    }
    if (cas === 'Nom' || cas === 'Acc' || cas === 'Gen') s += CASE_PRIOR[cas];
    if (cas === 'Dat' || cas === 'Ins') s -= 0.05;
    const lk = keyStrict(c.lemma);
    const fk = t.key;
    if (c.upos === 'ADJ' && (lk.endsWith('y') || lk.endsWith('i')) && fk === lk.slice(0, -1)) {
      s -= 0.3; // short adjective form: rare outside predicates
    }
    if (c.source !== 'closed' && t.cands.some((x) => x.source === 'closed')) {
      s -= 0.9; // function words: trust the hand-written table
    }
    if (c.upos === 'INTJ' && !(i === 0 || (next !== null && ',!?.'.includes(next.form)))) {
      s -= 0.8;
    }
    if (
      c.upos === 'ADJ' &&
      f.Gender === 'Neut' &&
      f.Number === 'Sing' &&
      (cas === 'Nom' || cas === 'Acc') &&
      t.has('ADV') &&
      !neuterNounNear(toks, i, cas)
    ) {
      s -= 1.0; // "tiho izbegl", "lučše pasivno razuměti": neuter adjective with no noun to agree with = adverb
    }
    if (
      c.upos === 'ADV' &&
      t.cands.some((x) => x.upos === 'VERB' && isFinite(x)) &&
      toks
        .slice(i + 1, i + 4)
        .some((tt) => tt.has('VERB') && tt.cands.some((x) => x.feats.VerbForm === 'Inf'))
    ) {
      s -= 0.6; // "može ... razuměti": modal verb, not the adverb "maybe"
    }
    if (
      c.upos === 'ADV' &&
      pronType.includes('Int') &&
      last === '?' &&
      (i === 0 || (prev !== null && prev.form === ','))
    ) {
      s += 0.4;
    }
    if (
      verbs !== null &&
      (c.upos === 'ADJ' || c.upos === 'DET') &&
      cas === 'Gen' &&
      prev !== null &&
      prev.best &&
      (prev.best.upos === 'NOUN' || prev.best.upos === 'PROPN')
    ) {
      s += 0.25; // genitive attribute after a noun: "odlomkam razbitogo člověka"
    }
    if (fk === 'da' && c.upos === 'SCONJ' && !(i === 0 && next !== null && next.form === ',')) {
      s += 0.4;
    }
    if (verbs !== null && i >= 2 && cas && [',', 'i', 'ili', 'a'].includes(toks[i - 1].form)) {
      const b2 = toks[i - 2].best;
      if (
        b2 &&
        (b2.upos === 'NOUN' || b2.upos === 'PROPN') &&
        b2.feats.Case === cas &&
        (c.upos === 'NOUN' || c.upos === 'PROPN')
      ) {
        s += 0.5; // coordinated nouns share their case
      }
    }
    if (c.upos === 'ADJ' && f.VerbForm === 'Part') s -= 0.15;
    if (f.Tense === 'Imp' && c.upos === 'VERB') s -= 0.4;
    if (f.Mood === 'Imp' && c.upos === 'VERB') s += last === '!' || i === 0 ? 0.1 : -0.5;
    if (c.upos === 'PROPN' && i === 0 && startsUpper(t.form) && c.source.startsWith('guess')) {
      s -= 0.3;
    }
    if (c.upos === 'ADP' && (next === null || '.,;:!?'.includes(next.form))) {
      s -= 1.0; // stranded preposition is almost always a misreading
    }
    if (
      c.upos === 'SCONJ' &&
      i > 0 &&
      prev !== null &&
      !',;:-–—("„“'.includes(prev.form) &&
      fk === 'da'
    ) {
      s -= 0.2;
    }
    if (c.upos === 'SCONJ' && prev !== null && [',', ';', '(', '-', '–', '—'].includes(prev.form)) {
      s += 0.3;
    }
    if (
      fk === 'čto' &&
      c.upos === 'SCONJ' &&
      (prev === null || prev.upos === 'ADP' || prev.has('ADP'))
    ) {
      s -= 1.0; // "za čto", "o čem": pronoun after a preposition
    }
    if (c.upos === 'ADV' && pronType.includes('Int') && i === 0 && last === '?') s += 0.3;
    if (t.form.toLowerCase() === 'je' && c.upos === 'PRON') s -= 0.5;
    if (
      c.upos === 'ADJ' &&
      cas &&
      next !== null &&
      !next.has(...NOMINAL) &&
      ![',', 'i', 'a', 'ili'].includes(next.form) &&
      !(prev !== null && prev.has('AUX'))
    ) {
      s -= 0.4; // an attributive adjective needs something to agree with
    }
    if (c.upos === 'ADV' && next !== null && next.has('VERB', 'AUX')) s += 0.2;

    if (verbs !== null && cas && NOMINAL.includes(c.upos)) {
      // clause position: nearest finite verb in the same comma-delimited stretch
      const v = clauseVerb(toks, i, verbs);
      if (v !== null) {
        const vb = toks[v].best;
        const isCop = vb !== null && vb.lemma === 'byti' && vb.upos === 'AUX';
        if (i < v && cas === 'Nom') s += 0.35;
        if (i > v) {
          if (isCop && cas === 'Ins' && (c.upos === 'ADJ' || c.upos === 'NOUN')) s += 0.2;
          if (isCop && cas === 'Nom') s += 0.35;
          else if (!isCop && cas === 'Acc') s += 0.3;
          else if (isCop && cas === 'Acc') s -= 0.3;
        }
      }
    }
    return s;
  }

  /** Score for analysis a at i-1 followed by analysis b at i. */
  private binary(toks: Token[], i: number, a: Analysis, b: Analysis): number {
    let s = 0.0;
    const pa = a.upos;
    const pb = b.upos;
    const ca = a.feats.Case;
    const cb = b.feats.Case;
    const prevTok = toks[i - 1];

    if (pa === 'ADP') {
      const gov = prevTok.gov.length ? prevTok.gov : (this.an.prepGov.get(prevTok.key) ?? []);
      if (cb && NOMINAL.includes(pb)) {
        if (gov.length) s += gov.includes(cb) ? 0.9 : -1.3;
        else s += cb !== 'Nom' && cb !== 'Voc' ? 0.3 : -0.6;
      } else if (
        (pb === 'VERB' || pb === 'AUX') &&
        (b.feats.VerbForm === 'Fin' || b.feats.VerbForm === 'Part')
      ) {
        s -= 1.0;
      } else if (pb === 'PUNCT' || pb === 'CCONJ' || pb === 'SCONJ') {
        s -= 0.6;
      } else if (pb === 'ADP') {
        s -= 0.4;
      }
    }

    if (ATTRIB.includes(pa) && ca && ATTRIB_OR_HEAD.includes(pb) && cb) {
      s += agree(a, b) ? 0.8 : -0.5;
    } else if (ATTRIB.includes(pa) && ca && pb === 'PRON' && b.feats.PronType === 'Prs') {
      s -= 0.2;
    }

    if (pa === 'NUM' && HEADLIKE.includes(pb) && cb) {
      const lemma = keyStrict(a.lemma);
      if (a.feats.NumForm === 'Digit') {
        s += b.feats.Number === 'Plur' || a.lemma === '1' ? 0.2 : 0.0;
        if (cb === 'Gen' && b.feats.Number === 'Plur') s += 0.2;
      } else if (SMALL_NUMS.has(lemma)) {
        s += b.feats.Number === 'Plur' && (ca === undefined || ca === cb) ? 0.5 : -0.3;
      } else if (a.feats.NumType === 'Card' && lemma !== 'jedin' && lemma !== 'jeden') {
        s += cb === 'Gen' && b.feats.Number === 'Plur' ? 0.5 : -0.1;
      }
    }
    if (pa === 'ADV' && QUANT_ADV.has(keyStrict(a.lemma)) && HEADLIKE.includes(pb)) {
      s += cb === 'Gen' ? 0.4 : -0.1;
    }

    if (HEADLIKE.includes(pa) && HEADLIKE.includes(pb) && cb === 'Gen' && ca) s += 0.25;
    if (pa === 'PROPN' && pb === 'PROPN' && cb && cb === ca) s += 0.4;

    if (pa === 'VERB' && isFinite(a) && pb === 'VERB' && b.feats.VerbForm === 'Inf') {
      s += 0.5; // modal / phase verb + infinitive
    }
    if (
      pa === 'DET' &&
      a.feats.Poss === 'Yes' &&
      !ca &&
      (pb === 'NOUN' || pb === 'ADJ' || pb === 'PROPN')
    ) {
      s += 0.6; // jego dom
    }
    if (
      pa === 'PRON' &&
      a.feats.Person === '3' &&
      ca !== 'Nom' &&
      (pb === 'NOUN' || pb === 'ADJ') &&
      cb
    ) {
      s -= 0.3;
    }
    if (pa === 'PART' && a.feats.Polarity === 'Neg' && (pb === 'VERB' || pb === 'AUX')) s += 0.5;
    if (pa === 'AUX' && a.lemma === 'byti') {
      if (isLPart(b)) {
        const ok = a.feats.Mood === 'Cnd' || a.feats.Tense === 'Pres';
        const na = a.feats.Number;
        const nb = b.feats.Number;
        s += ok ? (!na || !nb || na === nb ? 0.7 : 0.2) : 0.1;
      }
      if (a.feats.Tense === 'Fut' && b.feats.VerbForm === 'Inf') s += 0.7;
    }
    if (isLPart(a) && pb === 'AUX' && b.lemma === 'byti' && b.feats.Tense === 'Pres') s += 0.4;
    if (
      pb === 'VERB' &&
      isFinite(b) &&
      (pa === 'PRON' || pa === 'NOUN' || pa === 'PROPN') &&
      ca === 'Nom'
    ) {
      if (b.feats.Number && a.feats.Number) {
        const sameNum = b.feats.Number === a.feats.Number;
        const samePer = b.feats.Person === (a.feats.Person ?? '3');
        s += sameNum && samePer ? 0.35 : -0.3;
      }
    }
    if (
      pa === 'VERB' &&
      isFinite(a) &&
      (pb === 'PRON' || pb === 'NOUN' || pb === 'PROPN') &&
      cb === 'Nom'
    ) {
      if (a.feats.Number && b.feats.Number && a.feats.Number !== b.feats.Number) s -= 0.15;
    }
    return s;
  }

  /**
   * A preposition governs this word: directly, across attributes, or across
   * coordinated nouns sharing it ("v Polsku, Čehiji i Slovakiji").
   */
  private prepBefore(toks: Token[], i: number): boolean {
    let crossedConj = false;
    for (let j = i - 1; j >= 0 && j >= i - 12; j--) {
      const t = toks[j];
      if (t.has('ADP') && (!t.best || t.best.upos === 'ADP')) return true;
      if ([',', 'i', 'ili', 'a', 'abo'].includes(t.form)) crossedConj = true;
      else if (t.has('ADJ', 'DET', 'NUM', 'ADV')) continue;
      else if (crossedConj && t.has('NOUN', 'PROPN')) continue; // an earlier conjunct
      else return false;
    }
    return false;
  }

  private viterbi(toks: Token[], verbs: number[] | null): void {
    const n = toks.length;
    if (n === 0) return;
    const un = toks.map((t, i) => t.cands.map((c) => this.unary(toks, i, c, verbs)));
    const score: number[][] = [[...un[0]]];
    const back: number[][] = [toks[0].cands.map(() => -1)];
    for (let i = 1; i < n; i++) {
      const row: number[] = [];
      const brow: number[] = [];
      const prevCands = toks[i - 1].cands;
      const cands = toks[i].cands;
      for (let bIdx = 0; bIdx < cands.length; bIdx++) {
        let best = -1e9;
        let arg = 0;
        for (let aIdx = 0; aIdx < prevCands.length; aIdx++) {
          const v = score[i - 1][aIdx] + this.binary(toks, i, prevCands[aIdx], cands[bIdx]);
          if (v > best) {
            best = v;
            arg = aIdx;
          }
        }
        row.push(best + un[i][bIdx]);
        brow.push(arg);
      }
      score.push(row);
      back.push(brow);
    }
    const lastRow = score[n - 1];
    let idx = 0;
    for (let k = 1; k < lastRow.length; k++) if (lastRow[k] > lastRow[idx]) idx = k;
    for (let i = n - 1; i >= 0; i--) {
      toks[i].best = toks[i].cands[idx];
      idx = back[i][idx];
    }
  }

  run(toks: Token[]): void {
    this.viterbi(toks, null);
    const verbs: number[] = [];
    toks.forEach((t, i) => {
      const b = t.best;
      if (b && (isFinite(b) || isLPart(b) || b.feats.VerbForm === 'Inf')) verbs.push(i);
    });
    this.viterbi(toks, verbs);
  }
}

/**
 * A neuter singular noun within the next three words (before punctuation)
 * that this adjective could modify.
 */
function neuterNounNear(toks: Token[], i: number, cas: string): boolean {
  for (const tt of toks.slice(i + 1, i + 4)) {
    if (',.;:!?'.includes(tt.form)) return false;
    if (
      tt.cands.some(
        (x) =>
          (x.upos === 'NOUN' || x.upos === 'PROPN') &&
          x.feats.Gender === 'Neut' &&
          x.feats.Number === 'Sing' &&
          x.feats.Case === cas,
      )
    ) {
      return true;
    }
    if (!tt.has('ADJ', 'DET', 'ADV')) return false;
  }
  return false;
}

function clauseVerb(toks: Token[], i: number, verbs: number[]): number | null {
  const blocked = (lo: number, hi: number) => {
    for (let k = lo; k < hi; k++) {
      const t = toks[k];
      if (',;:–—()"'.includes(t.form) || (t.best && t.best.upos === 'SCONJ')) return true;
    }
    return false;
  };
  let best: number | null = null;
  for (const v of verbs) {
    if (v === i) continue;
    const [lo, hi] = v < i ? [v + 1, i] : [i + 1, v];
    if (!blocked(lo, hi)) {
      if (best === null || Math.abs(v - i) < Math.abs(best - i)) best = v;
    }
  }
  return best;
}
