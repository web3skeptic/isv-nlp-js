/**
 * Character classes with the meaning they have in Python, which the rules were
 * written and tuned against. JavaScript's own `\w`, `\d` and `\s` are ASCII
 * oriented (or differ at the edges), so the port spells the classes out.
 */

/** Inside a character class: what Python's `\s` matches in a str pattern. */
export const SPACE =
  '\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
/** Inside a character class: Python's `\w` (letters, every kind of number, underscore). */
export const WORD = '\\p{L}\\p{N}_';
/** Inside a character class: Python's `\d` (decimal digits of any script). */
export const DIGIT = '\\p{Nd}';
/** Inside a character class: Python's `[^\W\d_]`: a letter, or a number that is not a decimal digit (²). */
export const LETTER = '\\p{L}\\p{Nl}\\p{No}';
/** Inside a character class: Python's `[^\W_]`. */
export const ALNUM = '\\p{L}\\p{N}';

const IS_SPACE = new RegExp(`^[${SPACE}]$`, 'u');
const ONLY_SPACE = new RegExp(`^[${SPACE}]*$`, 'u');
const HAS_ALNUM = new RegExp(`[${ALNUM}]`, 'u');
const UPPER = /\p{Uppercase}/u;
const LOWER_OR_TITLE = /[\p{Lowercase}\p{Lt}]/u;
const IS_LETTER = /^\p{L}$/u;
// str.isdigit(): decimal digits plus the superscript and subscript ones.
const IS_DIGIT = /^[\p{Nd}²³¹⁰⁴-⁹₀-₉]$/u;

/** First character (code point) of a string, '' for an empty one. */
export function firstChar(text: string): string {
  const cp = text.codePointAt(0);
  return cp === undefined ? '' : String.fromCodePoint(cp);
}

export function isSpace(ch: string | undefined): boolean {
  return ch !== undefined && IS_SPACE.test(ch);
}

export function isBlank(text: string): boolean {
  return ONLY_SPACE.test(text);
}

/** Python's str.isupper(): at least one upper-case letter and no lower-case one. */
export function isUpper(text: string): boolean {
  return UPPER.test(text) && !LOWER_OR_TITLE.test(text);
}

/** `text[:1].isupper()` */
export function startsUpper(text: string): boolean {
  return isUpper(firstChar(text));
}

export function isLetter(ch: string): boolean {
  return IS_LETTER.test(ch);
}

export function isDigit(ch: string): boolean {
  return IS_DIGIT.test(ch);
}

/** True when no character of the text is a letter or a number. */
export function hasNoAlnum(text: string): boolean {
  return !HAS_ALNUM.test(text);
}
