/**
 * Sentence splitter and tokenizer. Port of isv_nlp/tokenizer.py.
 *
 * Returns sentences as lists of [token, spaceAfter] pairs. Rules:
 * - URLs, e-mails, numbers (incl. "1 019 513", "3,14"; "2020." is split as
 *   number + "."), hyphenated words ("čto-nebųď") stay whole;
 * - every punctuation character is its own token, except runs like "..." / "?!";
 * - a sentence ends after . ! ? … (plus closing quotes/brackets) when the next
 *   token starts with an upper-case letter, a digit, a quote or a dash, unless
 *   the dot belongs to a known abbreviation or a single-letter initial.
 */

import { ALNUM, DIGIT, LETTER, SPACE, WORD } from './chars.ts';
import {
  firstChar,
  isBlank,
  isDigit,
  isLetter,
  isSpace,
  isUpper,
} from './chars.ts';

/** A token and whether whitespace followed it in the source text. */
export type RawToken = [form: string, spaceAfter: boolean];

const TOKEN = new RegExp(
  [
    // URL
    `https?://[^${SPACE}]+|www\\.[^${SPACE}]+`,
    // e-mail
    `[${WORD}.+-]+@[${WORD}-]+\\.[${WORD}.-]+`,
    // number: "1 019 513,5" (plain, no-break and narrow no-break spaces) or "3,14"
    `[${DIGIT}]{1,3}(?:[\\xa0\\u202f ][${DIGIT}]{3})+(?:[.,][${DIGIT}]+)?(?![${DIGIT}])|[${DIGIT}]+(?:[.,][${DIGIT}]+)*`,
    // word, with inner apostrophes and hyphenated parts
    `[${LETTER}](?:[${WORD}'’ʼ]*[${ALNUM}])?(?:-[${LETTER}][${WORD}'’ʼ]*)*`,
    // runs of dots / question and exclamation marks
    `\\.{2,}|[?!]{2,}|…`,
    // any other punctuation character
    `[^${WORD}${SPACE}]`,
    // whatever is left of \w (an underscore, a digit glued to nothing)
    `[${WORD}]+`,
  ].join('|'),
  'gu',
);

const PARAGRAPH_BREAK = new RegExp(`\\n[${SPACE}]*\\n|\\r?\\n`, 'u');

const SENTENCE_END = new Set(['.', '!', '?', '…', '...', '?!', '!?', '!!', '??']);
const CLOSERS = new Set(['"', "'", '»', '”', '’', ')', ']']);
const OPENERS = '"\'«„“-–—(';

/** Abbreviations that precede a name, so "prof. Novak" never ends a sentence. */
export const TITLES = new Set([
  'prof', 'dr', 'ing', 'mgr', 'gosp', 'gospa', 'sv', 'st', 'g', 'ul', 'npr', 'tzv', 'tj',
]);

export function tokenize(text: string): RawToken[][] {
  const sentences: RawToken[][] = [];
  for (const para of text.split(PARAGRAPH_BREAK)) {
    if (isBlank(para)) continue;
    const toks: RawToken[] = [];
    for (const m of para.matchAll(TOKEN)) {
      const end = m.index + m[0].length;
      toks.push([m[0], end >= para.length || isSpace(para[end])]);
    }
    sentences.push(...split(toks));
  }
  return sentences;
}

/** "J. Novak" */
function isInitial(prev: string): boolean {
  return [...prev].length === 1 && isLetter(prev) && isUpper(prev);
}

function split(toks: RawToken[]): RawToken[][] {
  const out: RawToken[][] = [];
  let cur: RawToken[] = [];
  const n = toks.length;
  let i = 0;
  while (i < n) {
    const [tok, sp] = toks[i];
    cur.push([tok, sp]);
    if (SENTENCE_END.has(tok)) {
      // swallow closing quotes / brackets
      let j = i + 1;
      while (j < n && CLOSERS.has(toks[j][0]) && !cur[cur.length - 1][1]) {
        cur.push(toks[j]);
        j += 1;
      }
      const next = j < n ? toks[j][0] : null;
      const prev = i > 0 ? toks[i - 1][0] : null;
      let boundary = true;
      if (next !== null) {
        const c = firstChar(next);
        boundary =
          (sp || cur[cur.length - 1][1]) &&
          (isUpper(c) || isDigit(c) || OPENERS.includes(c));
      }
      if (
        tok === '.' &&
        prev &&
        next &&
        (isInitial(prev) || TITLES.has(prev.toLowerCase()))
      ) {
        boundary = false;
      }
      if (boundary) {
        out.push(cur);
        cur = [];
      }
      i = j;
      continue;
    }
    i += 1;
  }
  if (cur.length) out.push(cur);
  return out;
}
