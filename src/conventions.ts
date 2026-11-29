/**
 * Final feature clean-up once the tree is known (UD Czech/Slovak conventions).
 * Port of isv_nlp/conventions.py.
 *
 * - multi-valued Gender (Masc,Neut / Masc,Fem,Neut) on attributes and pronouns
 *   is resolved to the gender of the head noun, or to the first value;
 * - masculine animacy is copied from the noun to its attributes where the
 *   form distinguishes it (acc. sg., nom./acc. pl.);
 * - Int,Rel pronouns/adverbs become Rel inside relative clauses, Int elsewhere;
 * - quantifying adjectives (mnogy, několiky) are DET with PronType=Ind.
 */

import type { Token } from './analyzer.ts';
import { keyStrict } from './normalize.ts';

const QUANT_DET = new Set(['mnogy', 'mnogi', 'nekoliky', 'několiky', 'malo']);
const INT_DET = new Set(['kaky', 'koj', 'čij']);
const AGREEING = ['amod', 'det', 'nummod', 'acl', 'conj'];

export function applyConventions(toks: Token[]): void {
  const byId = new Map(toks.map((t) => [t.id, t]));
  for (const t of toks) {
    const b = t.best;
    if (b === null) continue;
    const f = b.feats;
    const lemma = keyStrict(b.lemma);
    // guideline feature inventory: no NumForm/Abbr, one Aspect value, NumType only Card/Ord
    delete f.NumForm;
    delete f.Abbr;
    if ((f.Aspect ?? '').includes(',')) delete f.Aspect;
    if (f.NumType === 'Sets' || f.NumType === 'Frac' || f.NumType === 'Mult') f.NumType = 'Card';
    if (b.upos === 'ADJ' && QUANT_DET.has(lemma)) {
      b.upos = 'DET';
      delete f.Degree;
      f.PronType = 'Ind';
      if (t.deprel === 'amod') t.deprel = 'det';
    }
    if (b.upos === 'DET' && INT_DET.has(lemma) && f.PronType === 'Ind') f.PronType = 'Int';
    const head = byId.get(t.head);
    if ((f.Gender ?? '').includes(',')) {
      const hg = head && head.best && AGREEING.includes(t.deprel) ? head.best.feats.Gender : undefined;
      const opts = f.Gender.split(',');
      f.Gender = hg && !hg.includes(',') && opts.includes(hg) ? hg : opts[0];
    }
    if (
      (t.deprel === 'amod' || t.deprel === 'det') &&
      head &&
      head.best &&
      f.Gender === 'Masc' &&
      !('Animacy' in f)
    ) {
      const ha = head.best.feats.Animacy;
      const cas = f.Case;
      const num = f.Number;
      if (
        ha &&
        ((cas === 'Acc' && num === 'Sing') || (num === 'Plur' && (cas === 'Nom' || cas === 'Acc')))
      ) {
        f.Animacy = ha;
      }
    }
    if (f.PronType === 'Int,Rel') f.PronType = inRelative(t, byId) ? 'Rel' : 'Int';
    if (b.upos === 'PRON' && f.PronType === 'Int' && inRelative(t, byId) && t.deprel !== 'root') {
      f.PronType = 'Rel';
    }
  }
}

function inRelative(t: Token, byId: Map<number, Token>): boolean {
  let h = byId.get(t.head);
  for (let seen = 0; h !== undefined && seen < 3; seen++) {
    if (h.deprel === 'acl:relcl' || h.deprel === 'acl') return true;
    h = byId.get(h.head);
  }
  return false;
}
