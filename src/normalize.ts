/**
 * Orthography normalisation for Interslavic.
 *
 * Text arrives in several spellings: the standard Latin alphabet, the
 * etymological alphabet (å ȯ ė ę ų ŕ ĺ ń ť ď ś ź ć đ), Cyrillic, ASCII
 * fallbacks, and the accent-marked notation the paradigm generator emits
 * (ì ý œ ĵ ...). Everything is reduced to lookup keys at three levels of
 * strictness, so the analyzer can try the precise key first and fall back to
 * looser ones.
 *
 * Port of isv_nlp/normalize.py. The keys must stay identical to the Python
 * ones: the lexicon is looked up by them.
 */

const CYR = new Map<string, string>(
  Object.entries({
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', є: 'ě',
    ж: 'ž', з: 'z', и: 'i', і: 'i', ї: 'ji', ј: 'j', й: 'j',
    к: 'k', л: 'l', љ: 'lj', м: 'm', н: 'n', њ: 'nj', о: 'o',
    п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h',
    ц: 'c', ч: 'č', ш: 'š', щ: 'šč', ы: 'y', ђ: 'dž', џ: 'dž',
    ѣ: 'ě', ѧ: 'ę', ѫ: 'ų', ъ: '', ь: '', ю: 'ju', я: 'ja',
    ё: 'jo', э: 'e', ћ: 'ć', ґ: 'g', ў: 'u',
  }),
);

/** Etymological letters and generator markup -> standard Latin letters. */
const ETYM = new Map<string, string>(
  Object.entries({
    å: 'a', ȯ: 'o', ė: 'e', ę: 'e', ų: 'u', ŕ: 'r', ĺ: 'l', ľ: 'l',
    ń: 'n', ť: 't', ď: 'd', ś: 's', ź: 'z', ć: 'č', đ: 'dž',
    ò: 'o', ì: 'i', ý: 'y', á: 'a', é: 'e', ó: 'o', í: 'i',
    ú: 'u', œ: 'o', ĵ: 'j', ê: 'ě', ô: 'o', ŭ: 'u', ǎ: 'a',
    ǫ: 'u', ł: 'l', ä: 'a', ö: 'o', ü: 'u',
  }),
);

const APOSTROPHES = /[’ʼ`´]/g;
const HAS_CYRILLIC = /[Ѐ-ӿ]/;
const COMBINING = /\p{Mn}/gu;
const CARON = '̌';

/**
 * ASCII (minus the backtick, which is an apostrophe variant) plus the four
 * standard caron letters. `standard()` leaves such text as it is, so the
 * Unicode normalisation passes can be skipped: this is most of the lexicon.
 */
const ALREADY_STANDARD = /^[\x00-\x5f\x61-\x7fčšžěČŠŽĚ]*$/;

/** Python's str.capitalize(): first character upper-cased, the rest lower-cased. */
function capitalize(text: string): string {
  if (!text) return text;
  const [first, ...rest] = text;
  return first.toUpperCase() + rest.join('').toLowerCase();
}

export function cyr2lat(text: string): string {
  if (!HAS_CYRILLIC.test(text)) return text;
  let out = '';
  for (const ch of text) {
    const low = ch.toLowerCase();
    const rep = CYR.get(low);
    if (rep === undefined) out += ch;
    else out += ch !== low && rep ? capitalize(rep) : rep;
  }
  return out;
}

/** Etymological / Cyrillic / markup spelling -> standard Latin spelling. */
export function standard(text: string): string {
  if (ALREADY_STANDARD.test(text)) return text;
  const nfc = cyr2lat(text).normalize('NFC').replace(APOSTROPHES, "'");
  let out = '';
  for (const ch of nfc) {
    const low = ch.toLowerCase();
    const rep = ETYM.get(low);
    if (rep === undefined) out += ch;
    else out += ch !== low ? capitalize(rep) : rep;
  }
  if (ALREADY_STANDARD.test(out)) return out;
  // Combining marks left over (t́ from the etymological transliterator, any
  // accent on an unlisted letter) go; the caron of č š ž ě stays.
  return out
    .normalize('NFD')
    .replace(COMBINING, (mark) => (mark === CARON ? mark : ''))
    .normalize('NFC');
}

export function keyStrict(text: string): string {
  return standard(text).toLowerCase();
}

/** Merges the distinctions writers most often drop: ě/e, y/i, nj/n, lj/l. */
export function keyLoose(text: string): string {
  return keyStrict(text)
    .replaceAll('ě', 'e')
    .replaceAll('y', 'i')
    .replaceAll('nj', 'n')
    .replaceAll('lj', 'l');
}

export function keyAscii(text: string): string {
  return keyLoose(text)
    .normalize('NFD')
    .replace(COMBINING, '')
    .replaceAll('cz', 'c')
    .replaceAll('sz', 's')
    .replaceAll('zs', 'z');
}
