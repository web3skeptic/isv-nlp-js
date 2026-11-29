/**
 * Rule-based dependency parser producing Universal Dependencies trees.
 * Port of isv_nlp/parser.py.
 *
 * Works on tagged tokens in four steps:
 *   1. split the sentence into clauses (subordinators, relative words, commas
 *      or coordinators that introduce a new finite verb, ";", dashes);
 *   2. inside each clause, chunk noun phrases (det/amod/nummod/case/flat,
 *      genitive nmod, coordination) and pick the predicate
 *      (finite verb > l-participle > infinitive; byti as aux / cop / existential);
 *   3. attach every phrase to the predicate by its case
 *      (Nom -> nsubj, Acc -> obj, Dat -> iobj, PP / Ins / Loc -> obl, ...);
 *   4. link clauses: first main clause -> root, SCONJ clauses -> advcl/ccomp,
 *      relative clauses -> acl:relcl, coordinated clauses -> conj.
 *
 * While parsing, heads are 0-based token indices: -1 is "not attached yet",
 * ROOT marks the root. `parse()` converts them to CoNLL-U ids at the end.
 */

import type { Analysis, Token } from './analyzer.ts';
import { startsUpper } from './chars.ts';
import { agree, isFinite, isLPart } from './disambiguate.ts';
import { keyStrict } from './normalize.ts';

const COMPLEMENTIZERS = new Set(['že', 'da', 'čto', 'ako']);
const PURPOSE = new Set(['aby', 'da by', 'že by']);
const CLAUSE_CCONJ = new Set(['a', 'i', 'ale', 'no', 'ili', 'abo', 'pa', 'nebo', 'ani']);
const OPEN_QUOTES = new Set(['"', '„', '“', '«', '(']);
const DASHES = new Set(['-', '–', '—']);
const ROOT = -2;
const FREE = -1;
const NOMINAL_HEAD = new Set(['NOUN', 'PROPN', 'PRON', 'NUM', 'X', 'SYM']);
const MOD = new Set(['ADJ', 'DET', 'NUM']);
const PRED_ADV = new Set([
  'trěba', 'treba', 'možno', 'nužno', 'potrěbno', 'nelzja', 'nemožno', 'trudno', 'lehko', 'lahko',
]);
const TEMPORAL_PREP = new Set([
  'poslě', 'posle', 'prěd', 'pred', 'pered', 'okolo', 'črez', 'črěz', 'počas', 'vo vrěme',
]);
const PAIRS: Record<string, string> = { '(': ')', '«': '»', '„': '“', '“': '”', '[': ']' };
const RELATIVE_LEMMAS = new Set(['ktory', 'koj', 'iže', 'čto', 'kto', 'kde', 'kamo']);
const HERE_THERE = new Set(['tam', 'tu', 'tuto', 'ovde', 'zde', 'tamo']);
const FINAL_PUNCT = new Set(['.', '!', '?', '…', '...', '?!', '!?']);
const ARGUMENT_BY_CASE: Record<string, string> = { Nom: 'nsubj', Acc: 'obj', Dat: 'iobj' };

type PhraseKind = 'np' | 'adj' | 'adv' | 'other';
type ClauseKind = 'main' | 'sub' | 'rel' | 'coord' | 'paren' | 'speech' | 'resume';

class Phrase {
  /** Index of the head token. */
  head: number;
  tokens: number[];
  kind: PhraseKind;
  prep: number | null;
  cas: string | null = null;

  constructor(head: number, tokens: number[], kind: PhraseKind = 'np', prep: number | null = null) {
    this.head = head;
    this.tokens = tokens;
    this.kind = kind;
    this.prep = prep;
  }

  get start(): number {
    return Math.min(...this.tokens);
  }

  get last(): number {
    return Math.max(...this.tokens);
  }
}

class Clause {
  start: number;
  /** Exclusive. */
  end: number;
  kind: ClauseKind;
  /**
   * The mark / relative word / coordinator token that opens the clause; for a
   * `resume` clause, the index of the clause it resumes.
   */
  intro: number | null;
  head: number | null = null;
  /** Verbs that arguments can attach to. */
  anchors: number[] = [];

  constructor(start: number, end: number, kind: ClauseKind, intro: number | null) {
    this.start = start;
    this.end = end;
    this.kind = kind;
    this.intro = intro;
  }
}

/** Python-style index: a negative one counts from the end. */
function at<T>(list: T[], index: number): T {
  return list[index < 0 ? list.length + index : index];
}

export class Parser {
  private valency: Map<string, string[]>;
  private toks: Token[] = [];

  constructor(valency: Record<string, string[]> = {}) {
    this.valency = new Map(Object.entries(valency));
  }

  parse(toks: Token[]): void {
    const n = toks.length;
    if (n === 0) return;
    for (const t of toks) {
      t.head = FREE;
      t.deprel = 'dep';
    }
    this.toks = toks;
    // multiword expressions
    toks.forEach((t, i) => {
      if (t.fixedTo) this.attach(i, t.fixedTo - 1, 'fixed');
    });
    const clauses = this.clauses();
    for (const c of clauses) this.parseClause(c);
    this.link(clauses);
    // anything left: attach to its clause head / root
    let root = toks.findIndex((t) => t.deprel === 'root');
    if (root === -1) {
      // defensive: promote the first clause head (or first word)
      const withHead = clauses.find((c) => c.head !== null);
      if (withHead) root = withHead.head!;
      else root = Math.max(0, toks.findIndex((t) => t.upos !== 'PUNCT'));
      toks[root].head = ROOT;
      toks[root].deprel = 'root';
    }
    toks.forEach((t, i) => {
      if (t.head !== FREE) return;
      const c = clauses.find((cl) => cl.start <= i && i < cl.end);
      let h = c && c.head !== null && c.head !== i ? c.head : root;
      if (h === i) h = root;
      this.attach(i, h, t.upos === 'PUNCT' ? 'punct' : 'dep');
    });
    this.fixCycles(root);
    for (const t of toks) t.head = t.deprel !== 'root' ? t.head + 1 : 0;
  }

  private attach(dep: number, head: number, rel: string): void {
    this.toks[dep].head = head;
    this.toks[dep].deprel = rel;
  }

  private fixCycles(root: number): void {
    const toks = this.toks;
    toks[root].head = ROOT;
    toks[root].deprel = 'root';
    toks.forEach((t, i) => {
      if (i === root) return;
      if (t.deprel === 'root') {
        t.deprel = 'dep';
        t.head = root;
      }
      const seen = new Set<number>();
      let j = i;
      while (j !== root) {
        const h = toks[j].head;
        if (seen.has(j) || h === FREE || !(h >= 0 && h < toks.length)) {
          t.head = root;
          break;
        }
        seen.add(j);
        j = h;
      }
    });
  }

  private key(i: number): string {
    return this.toks[i].key;
  }

  private best(i: number): Analysis {
    return this.toks[i].best!;
  }

  private isPredVerb(i: number): boolean {
    const b = this.toks[i].best;
    return b !== null && b.upos === 'VERB' && (isFinite(b) || isLPart(b));
  }

  private isAux(i: number): boolean {
    const b = this.toks[i].best;
    return b !== null && b.upos === 'AUX';
  }

  private hasInf(lo: number, hi: number): boolean {
    for (let k = lo; k < hi; k++) {
      if (this.toks[k].best?.feats.VerbForm === 'Inf') return true;
    }
    return false;
  }

  private hasPred(lo: number, hi: number): boolean {
    for (let k = lo; k < hi; k++) {
      if (this.isPredVerb(k) || (this.isAux(k) && this.best(k).feats.VerbForm === 'Fin')) {
        return true;
      }
    }
    return false;
  }

  private pronType(i: number): string {
    return this.toks[i].best?.feats.PronType ?? '';
  }

  // ------------------------------------------------------------------
  private clauses(): Clause[] {
    const toks = this.toks;
    const n = toks.length;
    const cuts: Array<[start: number, kind: ClauseKind, intro: number | null]> = [];

    const nextBoundary = (from: number) => {
      for (let k = from; k < n; k++) {
        const form = toks[k].form;
        if (form === ',' || form === ';' || form === ':' || (DASHES.has(form) && k > 0)) return k;
      }
      return n;
    };

    let curStart = 0;
    for (let i = 1; i < n; i++) {
      const t = toks[i];
      if (t.fixedTo) continue;
      const u = t.upos;
      const prev = toks[i - 1].form;
      const prevSep =
        prev === ',' || prev === ';' || prev === ':' || prev === '(' || DASHES.has(prev);
      if (u === 'SCONJ' && t.misc.MWEPOS !== 'adv.') {
        const nb = nextBoundary(i + 1);
        if (
          this.hasPred(i + 1, nb) ||
          prevSep ||
          (this.hasInf(i + 1, nb) && ['aby', 'čtoby', 'da'].includes(this.key(i)))
        ) {
          cuts.push([i, 'sub', i]);
          curStart = i;
          continue;
        }
      }
      const isRel = this.pronType(i).includes('Rel');
      const relAdv = u === 'ADV' && isRel && this.hasPred(curStart, i);
      if (
        (prevSep || relAdv) &&
        t.best &&
        (isRel ||
          (RELATIVE_LEMMAS.has(keyStrict(t.best.lemma)) && ['DET', 'PRON', 'ADV'].includes(u)))
      ) {
        if (this.hasPred(i + 1, nextBoundary(i + 1))) {
          cuts.push([i, 'rel', i]);
          curStart = i;
          continue;
        }
      }
      if (u === 'CCONJ' && CLAUSE_CCONJ.has(this.key(i))) {
        if (this.hasPred(curStart, i) && this.hasPred(i + 1, nextBoundary(i + 1))) {
          cuts.push([i, 'coord', i]);
          curStart = i;
          continue;
        }
      }
      if (t.form === ';' || (DASHES.has(t.form) && this.hasPred(i + 1, nextBoundary(i + 1)))) {
        cuts.push([i, t.form === ';' ? 'coord' : 'paren', null]);
        curStart = i;
        continue;
      }
      if (t.form === ':' && i + 1 < n && OPEN_QUOTES.has(toks[i + 1].form)) {
        cuts.push([i, 'speech', null]);
        curStart = i;
        continue;
      }
      const lastCut = cuts.length ? cuts[cuts.length - 1][1] : null;
      if (
        (t.form === ',' || t.form === ':') &&
        (this.hasPred(curStart, i) || lastCut === 'rel' || lastCut === 'sub')
      ) {
        const nb = nextBoundary(i + 1);
        const nextU = i + 1 < n ? toks[i + 1].upos : '';
        if (
          nextU !== 'SCONJ' &&
          nextU !== 'CCONJ' &&
          this.hasPred(i + 1, nb) &&
          !this.pronType(i + 1).includes('Rel')
        ) {
          cuts.push([i, 'coord', null]);
          curStart = i;
        }
      }
    }

    const starts = [0, ...cuts.map((c) => c[0]), n];
    const kinds: Array<[ClauseKind, number | null]> = [
      ['main', null],
      ...cuts.map((c): [ClauseKind, number | null] => [c[1], c[2]]),
    ];
    let clauses: Clause[] = [];
    kinds.forEach(([kind, intro], k) => {
      if (starts[k] < starts[k + 1]) clauses.push(new Clause(starts[k], starts[k + 1], kind, intro));
    });
    // a clause of nothing but punctuation ("(" before "Kogda ...") joins the next one
    const merged: Clause[] = [];
    for (const c of clauses) {
      const last = merged[merged.length - 1];
      if (last && this.allPunct(last.start, last.end)) {
        c.start = last.start;
        if (last.kind === 'main' && c.kind !== 'sub') {
          c.kind = 'main';
          c.intro = null;
        }
        merged[merged.length - 1] = c;
      } else {
        merged.push(c);
      }
    }
    clauses = merged;
    // "Žito, ktoro jest zlato, bude mi pripominati tebe": the clause after an embedded
    // relative clause resumes a verbless clause opened before it
    for (let k = 2; k < clauses.length; k++) {
      const c = clauses[k];
      const between = clauses[k - 1].kind;
      if (c.kind === 'coord' && c.intro === null && (between === 'rel' || between === 'sub')) {
        const opener = clauses[k - 2];
        if (
          (opener.kind === 'main' || opener.kind === 'coord') &&
          !this.hasPred(opener.start, opener.end)
        ) {
          c.kind = 'resume';
          c.intro = k - 2;
        }
      }
    }
    // sentence-initial subordinate clause: "Kogda on prišel, ja spal."
    const first = Math.max(0, toks.findIndex((t) => t.upos !== 'PUNCT'));
    if (clauses.length > 1 && toks[first].upos === 'SCONJ') {
      clauses[0].kind = 'sub';
      clauses[0].intro = first;
      const next = clauses.slice(1).find((c) => c.kind === 'coord');
      if (next) next.kind = 'main';
    }
    return clauses;
  }

  private allPunct(lo: number, hi: number): boolean {
    for (let k = lo; k < hi; k++) if (this.toks[k].upos !== 'PUNCT') return false;
    return true;
  }

  // ------------------------------------------------------------------
  private parseClause(c: Clause): void {
    const toks = this.toks;
    const idx: number[] = [];
    for (let i = c.start; i < c.end; i++) {
      if (toks[i].head === FREE && !toks[i].fixedTo) idx.push(i);
    }
    const phrases = this.chunk(idx);
    const pred = this.predicate(c, idx, phrases);
    c.head = pred;
    if (pred === null) return;
    this.attachArguments(c, phrases, pred);
  }

  private chunk(idx: number[]): Phrase[] {
    const toks = this.toks;
    const phrases: Phrase[] = [];
    const uposAt = (pos: number) => toks[idx[pos]].upos;
    let i = 0;
    while (i < idx.length) {
      let k = idx[i];
      let u = toks[k].upos;
      let prep: number | null = null;
      if (u === 'ADP' || toks[k].misc.MWEPOS === 'prep.') {
        prep = k;
        i += 1;
        // skip the rest of a multiword preposition
        while (i < idx.length && toks[idx[i]].fixedTo) i += 1;
        if (i >= idx.length) {
          phrases.push(new Phrase(k, [k], 'other'));
          break;
        }
        k = idx[i];
        u = toks[k].upos;
      }
      if (
        MOD.has(u) ||
        NOMINAL_HEAD.has(u) ||
        (u === 'ADV' && i + 1 < idx.length && uposAt(i + 1) === 'ADJ')
      ) {
        let j = i;
        let mods: number[] = [];
        let head: number | null = null;
        while (j < idx.length) {
          const kk = idx[j];
          const uu = toks[kk].upos;
          if (
            ['NOUN', 'PROPN', 'PRON', 'X', 'SYM'].includes(uu) ||
            (uu === 'NUM' &&
              this.best(kk).feats.NumForm === 'Digit' &&
              (j + 1 >= idx.length || !['NOUN', 'PROPN', 'X', 'SYM'].includes(uposAt(j + 1))))
          ) {
            head = kk;
            j += 1;
            break;
          }
          if (
            MOD.has(uu) ||
            (uu === 'ADV' && j + 1 < idx.length && ['ADJ', 'ADV'].includes(uposAt(j + 1)))
          ) {
            mods.push(kk);
            j += 1;
            continue;
          }
          if (
            uu === 'CCONJ' &&
            mods.length > 0 &&
            j + 1 < idx.length &&
            ['ADJ', 'DET'].includes(uposAt(j + 1))
          ) {
            mods.push(kk); // "glavny i naljudny grad"
            j += 1;
            continue;
          }
          break;
        }
        let kind: PhraseKind;
        if (head === null) {
          if (mods.length === 0) {
            phrases.push(new Phrase(k, [k], 'other'));
            i += 1;
            continue;
          }
          // adjective(s) without a noun: last adjective heads
          head = mods.pop()!;
          kind = 'adj';
        } else {
          kind = 'np';
          if (prep === null) {
            const hb = toks[head].best;
            let split = -1;
            mods.forEach((m, pos) => {
              const mb = this.best(m);
              if (
                (toks[m].upos === 'ADJ' || toks[m].upos === 'DET') &&
                mb.feats.Case &&
                hb &&
                hb.feats.Case &&
                !agree(mb, hb)
              ) {
                split = pos;
              }
            });
            if (split !== -1) {
              // "jest upotrěbjanym mnogymi avialinijami": the disagreeing adjective is its own phrase
              const left = mods.slice(0, split + 1);
              mods = mods.slice(split + 1);
              const lh = left.pop()!;
              const lp = new Phrase(lh, [...left, lh], 'adj');
              lp.cas = this.best(lh).feats.Case ?? null;
              this.attachMods(left, lh);
              phrases.push(lp);
            }
          }
        }
        const ph = new Phrase(head, [...mods, head], kind, prep);
        ph.cas = toks[head].best?.feats.Case ?? null;
        this.attachMods(mods, head);
        if (prep !== null) {
          this.attach(prep, head, 'case');
          ph.tokens.unshift(prep);
          // fixed parts of a multiword preposition already hang on prep
        }
        // flat names: PROPN PROPN ...
        while (
          j < idx.length &&
          uposAt(j) === 'PROPN' &&
          toks[head].upos === 'PROPN' &&
          startsUpper(toks[idx[j]].form)
        ) {
          this.attach(idx[j], head, 'flat');
          ph.tokens.push(idx[j]);
          j += 1;
        }
        phrases.push(ph);
        i = j;
        continue;
      }
      if (prep !== null) {
        phrases.push(new Phrase(prep, [prep], 'other'));
        continue;
      }
      phrases.push(new Phrase(k, [k], u === 'ADV' ? 'adv' : 'other'));
      i += 1;
    }
    this.npStructure(phrases);
    return phrases;
  }

  private attachMods(mods: number[], head: number): void {
    const toks = this.toks;
    let conjFirst: number | null = null;
    mods.forEach((m, n) => {
      const u = toks[m].upos;
      if (u === 'CCONJ') return;
      if (n > 0 && toks[mods[n - 1]].upos === 'CCONJ') {
        // "glavny i naljudny": second conjunct -> first
        this.attach(m, conjFirst !== null ? conjFirst : at(mods, n - 2), 'conj');
        this.attach(mods[n - 1], m, 'cc');
        return;
      }
      if (u === 'ADV') {
        this.attach(m, n + 1 < mods.length ? mods[n + 1] : head, 'advmod');
        return;
      }
      // an ordinal ("prvy") is an ADJ, so it is amod like any other
      this.attach(m, head, u === 'DET' ? 'det' : u === 'NUM' ? 'nummod' : 'amod');
      if (conjFirst === null && (u === 'ADJ' || u === 'DET')) conjFirst = m;
    });
  }

  /** Genitive attributes, apposition and coordination between phrases. */
  private npStructure(phrases: Phrase[]): void {
    const toks = this.toks;
    const merged: Phrase[] = [];
    for (const ph of phrases) {
      const prev = merged[merged.length - 1];
      if (prev && ph.kind === 'np' && ph.prep === null && prev.kind === 'np') {
        const adjacent = ph.start === prev.last + 1;
        const prevU = toks[prev.head].upos;
        const u = toks[ph.head].upos;
        // noun + genitive noun phrase (no preposition) -> nmod
        if (ph.cas === 'Gen' && (prevU === 'NOUN' || prevU === 'PROPN') && adjacent) {
          this.attach(ph.head, prev.head, 'nmod');
          prev.tokens.push(...ph.tokens);
          continue;
        }
        if (
          prevU === 'NOUN' &&
          u === 'PROPN' &&
          adjacent &&
          ph.tokens.length <= 3 &&
          (this.best(ph.head).source === 'guess' || ph.cas === null || ph.cas === 'Nom')
        ) {
          this.attach(ph.head, prev.head, 'appos');
          prev.tokens.push(...ph.tokens);
          continue;
        }
        // number + counted noun ("426 km²", "1 019 513 žitelja")
        if (prevU === 'NUM' && adjacent && ['NOUN', 'PROPN', 'X', 'SYM'].includes(u)) {
          this.attach(prev.head, ph.head, 'nummod');
          ph.tokens = [...prev.tokens, ...ph.tokens];
          ph.prep = prev.prep;
          if (prev.prep !== null) this.attach(prev.prep, ph.head, 'case');
          merged[merged.length - 1] = ph;
          continue;
        }
      }
      merged.push(ph);
    }
    phrases.splice(0, phrases.length, ...merged);
    // coordination: NP (, NP)* CCONJ NP with the same case / both without case
    for (let i = 0; i < phrases.length; i++) {
      const ph = phrases[i];
      if (ph.kind !== 'np' && ph.kind !== 'adj') continue;
      let j = i + 1;
      const conjuncts: Phrase[] = [];
      const seps: number[] = [];
      while (j + 1 < phrases.length) {
        const sep = phrases[j];
        const cand = phrases[j + 1];
        const st = toks[sep.head];
        const sepKey = this.key(sep.head);
        const isCc = st.upos === 'CCONJ' && (CLAUSE_CCONJ.has(sepKey) || sepKey === 'ni');
        if (!(sep.kind === 'other' && (st.form === ',' || isCc))) break;
        if (cand.kind !== ph.kind || (ph.cas && cand.cas && ph.cas !== cand.cas)) break;
        if (ph.prep === null && cand.prep !== null) break; // "dom, v gradu" is not coordination
        if (ph.prep !== null && cand.prep === null && !(ph.cas && ph.cas === cand.cas)) {
          break; // shared preposition only with a matching case
        }
        seps.push(sep.head);
        conjuncts.push(cand);
        j += 2;
        if (st.upos === 'CCONJ') break;
      }
      if (conjuncts.length > 0) {
        conjuncts.forEach((cj, n) => {
          const sep = seps[n];
          this.attach(cj.head, ph.head, 'conj');
          this.attach(sep, cj.head, toks[sep].upos === 'CCONJ' ? 'cc' : 'punct');
          ph.tokens.push(sep, ...cj.tokens);
        });
        phrases.splice(i + 1, j - (i + 1));
      }
    }
  }

  // ------------------------------------------------------------------
  private predicate(c: Clause, idx: number[], phrases: Phrase[]): number | null {
    const toks = this.toks;
    const free = idx.filter((i) => toks[i].head === FREE);
    const verbs = free.filter((i) => this.isPredVerb(i));
    const auxes = free.filter((i) => this.isAux(i));
    const infs = free.filter((i) => {
      const b = toks[i].best;
      return b !== null && b.upos === 'VERB' && b.feats.VerbForm === 'Inf';
    });
    const finiteLex = verbs.filter((i) => isFinite(this.best(i)));
    const lparts = verbs.filter((i) => isLPart(this.best(i)));
    const predAdv = free.filter((i) => toks[i].upos === 'ADV' && PRED_ADV.has(this.key(i)));

    if (finiteLex.length > 0 || lparts.length > 0) {
      const pred = finiteLex.length > 0 ? finiteLex[0] : lparts[0];
      for (const a of auxes) if (a !== pred) this.attach(a, pred, 'aux');
      for (const v of verbs) if (v !== pred && toks[v].head === FREE) this.attach(v, pred, 'conj');
      this.attachInfs(c, infs, pred, 'xcomp');
      return pred;
    }
    if (predAdv.length > 0 && infs.length > 0) {
      // "trěba učiti se", "možno jest tvoriti"
      const pred = predAdv[0];
      for (const x of auxes) this.attach(x, pred, 'cop');
      this.attachInfs(c, infs, pred, 'csubj');
      return pred;
    }
    if (infs.length > 0) {
      // bare infinitive, or "budu dělati" with the auxiliaries on it
      const pred = infs[0];
      for (const x of auxes) this.attach(x, pred, 'aux');
      this.attachInfs(c, infs.slice(1), pred, 'xcomp');
      c.anchors.unshift(pred);
      return pred;
    }
    if (auxes.length > 0) {
      const a = auxes[0];
      const b = this.best(a);
      const nominal = phrases.filter((p) => p.kind === 'np' || p.kind === 'adj');
      const beforeNom = nominal.filter(
        (p) => p.start < a && p.prep === null && (p.cas === null || p.cas === 'Nom'),
      );
      const after = nominal.filter(
        (p) =>
          p.start > a && p.prep === null && (p.cas === null || p.cas === 'Nom' || p.cas === 'Ins'),
      );
      const afterPp = nominal.filter((p) => p.start > a && p.prep !== null);
      const locBefore =
        nominal.some((p) => p.start < a && p.prep !== null && p.cas === 'Loc') ||
        free.some((i) => i < a && HERE_THERE.has(this.key(i)));
      if (b.lemma === 'byti' && b.feats.Mood !== 'Cnd') {
        let target: Phrase | null = null;
        if (after.length > 0 && !(locBefore && beforeNom.length === 0)) {
          // copula with nominal predicate: the nearest phrase after it
          target = after.reduce((min, p) => (p.start < min.start ? p : min));
        } else if (beforeNom.length > 0 && after.length === 0 && afterPp.length > 0) {
          target = afterPp[0]; // "Jedin jest dlja vladca": PP predicate
        }
        if (target !== null) {
          for (const x of auxes) this.attach(x, target.head, x === a ? 'cop' : 'aux');
          return target.head;
        }
        // existential / locative byti: the verb itself heads the clause
        b.upos = 'VERB';
      }
      for (const x of auxes.slice(1)) this.attach(x, a, 'aux');
      return a;
    }
    // verbless clause: first noun phrase, else first content word
    for (const p of phrases) {
      if ((p.kind === 'np' || p.kind === 'adj') && p.prep === null) return p.head;
    }
    for (const p of phrases) {
      if (!['PUNCT', 'CCONJ', 'SCONJ'].includes(toks[p.head].upos)) return p.head;
    }
    return free.length > 0 ? free[0] : null;
  }

  /** Infinitives: first -> rel (xcomp/csubj) of pred; "X i Y" -> Y conj of X. */
  private attachInfs(c: Clause, infs: number[], pred: number, rel: string): void {
    const toks = this.toks;
    let first: number | null = null;
    for (const v of infs) {
      let j = v - 1;
      while (j >= 0 && toks[j].upos === 'PART' && toks[j].head === FREE) j -= 1;
      if (first !== null && j >= 0 && toks[j].upos === 'CCONJ') {
        this.attach(v, first, 'conj');
        this.attach(j, v, 'cc');
      } else if (first !== null && j >= 0 && toks[j].form === ',' && j > first) {
        this.attach(v, first, 'conj');
        this.attach(j, v, 'punct');
      } else {
        this.attach(v, pred, rel);
        if (first === null) first = v;
      }
      c.anchors.push(v);
    }
  }

  /** Verb an argument attaches to: the closest anchor on the left, else on the right. */
  private anchor(c: Clause, h: number, pred: number, preferNext = false): number {
    const own = PRED_ADV.has(this.key(pred)) && c.anchors.length > 0 ? [] : [pred];
    const anchors = [...new Set([...own, ...c.anchors])].sort((a, b) => a - b);
    if (preferNext) {
      for (const a of anchors) {
        if (a <= h) continue;
        let onlyAdverbs = true;
        for (let k = h + 1; k < a; k++) {
          const u = this.toks[k].upos;
          if (u !== 'ADV' && u !== 'PART') onlyAdverbs = false;
        }
        if (onlyAdverbs) return a;
      }
    }
    const left = anchors.filter((a) => a < h);
    if (left.length > 0) return left[left.length - 1];
    const right = anchors.filter((a) => a > h);
    return right.length > 0 ? right[0] : pred;
  }

  private attachArguments(c: Clause, phrases: Phrase[], pred: number): void {
    const toks = this.toks;
    const pb = toks[pred].best;
    const cop = toks.some((t) => t.head === pred && t.deprel === 'cop');
    const verbal = pb !== null && (pb.upos === 'VERB' || pb.upos === 'AUX' || cop);
    const impersonal =
      (PRED_ADV.has(this.key(pred)) && c.anchors.length > 0) ||
      (pb !== null && pb.upos === 'VERB' && pb.feats.VerbForm === 'Inf');
    let hasSubj = false;
    const subj = this.chooseSubject(phrases, pred);
    const hasObj = new Set<number>();
    let prevPh: Phrase | null = null;
    for (const p of phrases) {
      const h = p.head;
      const lastPh = prevPh;
      prevPh = p;
      if (h === pred || toks[h].head !== FREE) continue;
      const t = toks[h];
      const u = t.upos;
      const b = t.best;
      const anchor = this.anchor(c, h, pred);
      const anchorU = toks[anchor].upos;
      const aVerbal = anchorU === 'VERB' || anchorU === 'AUX' || (anchor === pred && verbal);
      if (p.kind === 'np' || p.kind === 'adj') {
        if (p.prep !== null) {
          let tgt = anchor;
          let rel = aVerbal ? 'obl' : 'nmod';
          // PP right after a noun inside a PP / a nominal predicate / a genitive -> nmod of that noun
          if (
            lastPh !== null &&
            lastPh.kind === 'np' &&
            toks[lastPh.head].upos === 'NOUN' &&
            lastPh.last + 1 === p.start &&
            !TEMPORAL_PREP.has(this.key(p.prep)) &&
            (lastPh.prep !== null || lastPh.head === pred || lastPh.cas === 'Gen')
          ) {
            tgt = lastPh.head;
            rel = 'nmod';
          }
          this.attach(h, tgt, rel);
          continue;
        }
        const cas = p.cas;
        if (b && b.feats.Reflex === 'Yes' && (t.key === 'se' || t.key === 'si')) {
          this.attach(h, anchor, 'expl:pv');
        } else if (impersonal && (cas === 'Nom' || cas === 'Acc')) {
          this.recase(p, 'Acc');
          this.attach(h, anchor, hasObj.has(anchor) ? 'obl' : 'obj');
          hasObj.add(anchor);
        } else if (
          u === 'ADJ' &&
          b &&
          b.feats.VerbForm === 'Part' &&
          b.feats.Voice === 'Act' &&
          h > 0 &&
          toks[h - 1].form === ',' &&
          !p.tokens.some((m) => m !== h && toks[m].upos === 'NOUN')
        ) {
          // "..., znajuči samo proste mětky": converb, not an attribute
          b.upos = 'VERB';
          b.feats = { ...('Aspect' in b.feats ? { Aspect: b.feats.Aspect } : {}), VerbForm: 'Conv' };
          this.attach(h, pred, 'advcl');
          c.anchors.push(h);
        } else if (subj !== null && h === subj) {
          this.attach(h, pred, 'nsubj');
          hasSubj = true;
        } else if (
          cas === 'Nom' ||
          (cas === null && (u === 'PROPN' || u === 'NUM') && !hasSubj && h < pred)
        ) {
          if (!hasSubj && subj === null) {
            this.attach(h, pred, 'nsubj');
            hasSubj = true;
          } else {
            this.attach(h, anchor, aVerbal && !hasObj.has(anchor) ? 'obj' : 'dep');
            hasObj.add(anchor);
          }
        } else if (cas === 'Acc') {
          this.attach(h, anchor, hasObj.has(anchor) ? 'obl' : 'obj');
          hasObj.add(anchor);
        } else if (cas === 'Dat') {
          this.attach(h, anchor, aVerbal ? 'iobj' : 'obl');
        } else if (cas === 'Gen') {
          this.attach(h, anchor, !aVerbal || hasObj.has(anchor) ? 'obl' : 'obj');
          if (aVerbal) hasObj.add(anchor);
        } else if (cas === 'Voc') {
          this.attach(h, pred, 'vocative');
        } else if (u === 'ADJ' && !verbal) {
          this.attach(h, pred, 'amod');
        } else {
          this.attach(h, anchor, aVerbal ? 'obl' : 'nmod');
        }
        continue;
      }
      if (u === 'ADV') {
        this.attach(h, this.anchor(c, h, pred, true), 'advmod');
      } else if (u === 'PART') {
        const neg = b !== null && b.feats.Polarity === 'Neg';
        let tgt = neg ? this.nextContent(h, c) : this.anchor(c, h, pred, true);
        if (
          tgt !== null &&
          (toks[tgt].deprel === 'cop' || toks[tgt].deprel === 'aux') &&
          toks[tgt].head >= 0
        ) {
          tgt = toks[tgt].head;
        }
        this.attach(h, tgt !== null ? tgt : pred, 'advmod');
      } else if (u === 'INTJ') {
        this.attach(h, pred, 'discourse');
      } else if (u === 'SCONJ') {
        this.attach(h, pred, 'mark');
      } else if (u === 'CCONJ') {
        this.attach(h, pred, 'cc');
      } else if (u === 'AUX') {
        this.attach(h, pred, 'aux');
      } else if (u === 'VERB') {
        this.attach(h, pred, b !== null && b.feats.VerbForm === 'Inf' ? 'xcomp' : 'conj');
      } else if (u === 'PUNCT') {
        this.attach(h, pred, 'punct');
      } else {
        this.attach(h, pred, 'dep');
      }
    }
  }

  /** Switch a phrase to another case reading when one exists (head and agreeing modifiers). */
  private recase(p: Phrase, cas: string): boolean {
    const toks = this.toks;
    const hb = this.best(p.head);
    const alt = toks[p.head].cands.find(
      (x) =>
        x.lemma === hb.lemma &&
        x.upos === hb.upos &&
        x.feats.Case === cas &&
        x.feats.Number === hb.feats.Number,
    );
    if (!alt) return false;
    toks[p.head].best = alt;
    p.cas = cas;
    for (const m of p.tokens) {
      const tm = toks[m];
      if (m !== p.head && tm.head === p.head && ['amod', 'det', 'nummod'].includes(tm.deprel)) {
        const lemma = this.best(m).lemma;
        const mb = tm.cands.find((x) => x.lemma === lemma && agree(x, alt));
        if (mb) tm.best = mb;
      }
    }
    return true;
  }

  /** Could phrase p be the subject of verb analysis vb (person, number, gender)? */
  private agreesWithVerb(vb: Analysis, p: Phrase): boolean {
    const toks = this.toks;
    const f = this.best(p.head).feats;
    const plural =
      f.Number === 'Plur' ||
      p.tokens.some((k) => toks[k].deprel === 'conj' && toks[k].head === p.head);
    const number = plural ? 'Plur' : f.Number;
    const person = f.Person ?? '3';
    if (vb.feats.Number && number && vb.feats.Number !== number) return false;
    if (vb.feats.Person && vb.feats.Person !== person) return false;
    const vg = vb.feats.Gender;
    const ng = f.Gender;
    if (vg && ng && number === 'Sing' && !ng.split(',').includes(vg)) return false;
    return true;
  }

  /**
   * Pick the subject of a finite / l-participle clause by agreement, not by
   * position alone.
   *
   * "Tutoj sposob ja imenuju" -> ja (1sg agrees), sposob becomes the object;
   * "Prišel konec vrěmena" -> konec (intransitive verb, agreeing noun);
   * "V Železnu eru Franciju oselili keltske plemena" -> plemena (two accusatives).
   * Returns the head index of the subject, or null to fall back to case/position.
   */
  private chooseSubject(phrases: Phrase[], pred: number): number | null {
    const toks = this.toks;
    const vb = toks[pred].best;
    if (vb === null || vb.upos !== 'VERB' || !(isFinite(vb) || isLPart(vb))) return null;
    const nps = phrases.filter(
      (p) =>
        p.kind === 'np' &&
        p.prep === null &&
        toks[p.head].head === FREE &&
        ['NOUN', 'PROPN', 'PRON', 'NUM'].includes(toks[p.head].upos),
    );
    if (nps.length === 0) return null;

    const hasNomReading = (p: Phrase) => {
      const hb = this.best(p.head);
      return (
        hb.feats.Case === 'Nom' ||
        toks[p.head].cands.some(
          (x) =>
            x.lemma === hb.lemma &&
            x.upos === hb.upos &&
            x.feats.Case === 'Nom' &&
            x.feats.Number === hb.feats.Number,
        )
      );
    };

    const noms = nps.filter((p) => p.cas === 'Nom');
    const agreeingNoms = noms.filter((p) => this.agreesWithVerb(vb, p));
    let subj: Phrase | null = null;
    if (agreeingNoms.length > 0) {
      const prons = agreeingNoms.filter((p) => toks[p.head].upos === 'PRON');
      const before = agreeingNoms.filter((p) => p.head < pred);
      subj = (prons.length > 0 ? prons : before.length > 0 ? before : agreeingNoms)[0];
    } else if (vb.feats.Person !== '1' && vb.feats.Person !== '2') {
      const cand = nps.filter(
        (p) => p.cas !== 'Nom' && hasNomReading(p) && this.agreesWithVerb(vb, p),
      );
      const val = this.valency.get(vb.lemma) ?? [];
      const intransitive = val.length > 0 && !val.includes('tr');
      const accs = nps.filter((p) => p.cas === 'Acc');
      if (cand.length > 0 && (intransitive || accs.length >= 2)) {
        subj = accs.length >= 2 ? [...cand].sort((a, b) => b.start - a.start)[0] : cand[0];
        this.recase(subj, 'Nom');
      }
    }
    if (subj === null) return null;
    // other nominatives that cannot be the subject are objects ("sposob" in "sposob ja imenuju")
    for (const p of noms) {
      if (p !== subj && !this.agreesWithVerb(vb, p)) this.recase(p, 'Acc');
    }
    return subj.head;
  }

  private nextContent(i: number, c: Clause): number | null {
    for (let k = i + 1; k < c.end; k++) {
      const u = this.toks[k].upos;
      if (u !== 'PART' && u !== 'PUNCT') return k;
    }
    return null;
  }

  // ------------------------------------------------------------------
  private link(clauses: Clause[]): void {
    const toks = this.toks;
    const heads = clauses.filter((c) => c.head !== null);
    if (heads.length === 0) return;
    let main = heads.find((c) => c.kind === 'main') ?? heads[0];
    let root = main.head!;
    toks[root].head = ROOT;
    toks[root].deprel = 'root';
    let prevMain = main;
    for (let n = 0; n < clauses.length; n++) {
      const c = clauses[n];
      if (c === main || c.head === null) continue;
      const h = c.head;
      if (c.kind === 'sub') {
        const intro = c.intro!;
        let key = this.key(intro);
        const mwe = toks[intro].misc.MWE;
        if (mwe) key = mwe.replaceAll('_', ' ');
        let target = c.start > main.start ? this.prevHead(clauses, n) : root;
        if (target === null || target === h) target = root;
        const targetU = toks[target].upos;
        let rel =
          COMPLEMENTIZERS.has(key) && (targetU === 'VERB' || targetU === 'AUX') ? 'ccomp' : 'advcl';
        if (PURPOSE.has(key)) rel = 'advcl';
        if (key === 'da' && toks[h].best?.feats.VerbForm === 'Inf') rel = 'xcomp';
        this.attach(h, target, rel);
        if (toks[intro].head === FREE || toks[intro].head === h) this.attach(intro, h, 'mark');
      } else if (c.kind === 'rel') {
        const noun = this.antecedent(c.start);
        this.attach(h, noun !== null ? noun : this.prevHead(clauses, n) || root, 'acl:relcl');
        const r = c.intro!;
        if (r !== h && (toks[r].head === FREE || toks[r].head === h)) {
          const cas = toks[r].best?.feats.Case;
          let rel =
            (cas && ARGUMENT_BY_CASE[cas]) || (toks[r].upos !== 'DET' ? 'obl' : 'det');
          if (toks[r].upos === 'ADV') rel = 'advmod';
          this.attach(r, h, rel);
        }
      } else if (c.kind === 'coord') {
        // every conjunct attaches to the first clause of the coordination
        this.attach(h, prevMain.head !== null ? prevMain.head : root, 'conj');
        if (c.intro !== null && toks[c.intro].upos === 'CCONJ') this.attach(c.intro, h, 'cc');
      } else if (c.kind === 'speech') {
        this.attach(h, this.prevHead(clauses, n) || root, 'ccomp');
        prevMain = c;
      } else if (c.kind === 'paren') {
        this.attach(h, root, 'parataxis');
      } else if (c.kind === 'resume') {
        const oh = clauses[c.intro!].head;
        if (oh !== null && oh !== h) {
          const cas = toks[oh].best?.feats.Case;
          if (oh === root) {
            toks[h].head = ROOT;
            toks[h].deprel = 'root';
            root = h;
            main = c;
            prevMain = c;
          }
          this.attach(oh, h, (cas && ARGUMENT_BY_CASE[cas]) || (cas ? 'obl' : 'dep'));
        }
        // the comma that closes the embedded clause belongs to it
        const emb = clauses[n - 1];
        if (toks[c.start].form === ',' && emb.head !== null) this.attach(c.start, emb.head, 'punct');
        continue;
      }
      // the separator that opened the clause attaches to the clause head
      if (toks[c.start].upos === 'PUNCT' && c.start !== h) this.attach(c.start, h, 'punct');
      if (c.start > 0) {
        const before = toks[c.start - 1];
        if (before.form === ',' && (before.deprel === 'punct' || before.deprel === 'dep')) {
          this.attach(c.start - 1, h, 'punct');
        }
      }
    }
    this.pairPunct();
    toks.forEach((t, i) => {
      if (t.form !== ',') return;
      if (i + 1 < toks.length && toks[i + 1].deprel === 'vocative') {
        this.attach(i, i + 1, 'punct');
      } else if (
        i === 1 &&
        ['discourse', 'vocative', 'advmod'].includes(toks[0].deprel) &&
        ['INTJ', 'PART', 'ADV', 'NOUN', 'PROPN'].includes(toks[0].upos)
      ) {
        this.attach(i, 0, 'punct');
      }
    });
    // sentence-final punctuation -> root
    for (let i = toks.length - 1; i >= 0; i--) {
      if (toks[i].upos !== 'PUNCT') break;
      if (FINAL_PUNCT.has(toks[i].form)) this.attach(i, root, 'punct');
    }
  }

  /** Brackets and quotes attach to the head of the phrase they enclose. */
  private pairPunct(): void {
    const toks = this.toks;
    toks.forEach((t, i) => {
      const close = PAIRS[t.form] ?? (t.form === '"' ? '"' : null);
      if (close === null) return;
      let j = -1;
      for (let k = i + 1; k < toks.length; k++) {
        if (toks[k].form === close) {
          j = k;
          break;
        }
      }
      if (j === -1 || j === i + 1) return;
      for (let k = i + 1; k < j; k++) {
        const inside = i < toks[k].head && toks[k].head < j;
        if (!inside && toks[k].upos !== 'PUNCT') {
          this.attach(i, k, 'punct');
          this.attach(j, k, 'punct');
          return;
        }
      }
    });
  }

  private prevHead(clauses: Clause[], n: number): number | null {
    for (let k = n - 1; k >= 0; k--) {
      const head = clauses[k].head;
      if (head !== null) return head;
    }
    for (let k = n + 1; k < clauses.length; k++) {
      const c = clauses[k];
      if (c.head !== null && (c.kind === 'main' || c.kind === 'coord')) return c.head;
    }
    return null;
  }

  private antecedent(start: number): number | null {
    for (let k = start - 1; k >= 0; k--) {
      const u = this.toks[k].upos;
      if (u === 'NOUN' || u === 'PROPN' || u === 'PRON') return k;
    }
    return null;
  }
}
