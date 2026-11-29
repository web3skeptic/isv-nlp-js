/**
 * The data the pipeline runs on, and how to load it. The files are the ones
 * `python -m isv_nlp.build_lexicon` writes to isv_nlp/data:
 *
 *   lexicon.tsv.gz   form, lemma, UPOS, FEATS, frequency, dictionary id
 *   guesser.json.gz  word ending -> [UPOS, FEATS, lemma rule, probability]
 *   mwe.json         multiword dictionary entries
 *   prep_gov.json    preposition -> cases it governs
 *   valency.json     verb lemma -> "tr" / "intr" ...
 *
 * Nothing here touches the file system: `loadData` takes a function that
 * returns the bytes of a file, so the same code runs in Node and in a browser.
 */

/** [UPOS, FEATS, "<chars to cut>:<ending to add>", probability] */
export type GuessRule = [upos: string, feats: string, rule: string, prob: number];

export interface MweEntry {
  words: string[];
  lemma: string;
  /** Dictionary part of speech: `prep.`, `conj.`, `adv.` ... */
  pos: string;
  /** Cases a multiword preposition governs, as dictionary numbers "2".."6". */
  gov: string[];
}

export interface ParserData {
  /** The decompressed lexicon TSV, as bytes (preferred: lower peak memory) or text. */
  lexicon: Uint8Array | string;
  guesser: Record<string, GuessRule[]>;
  mwe: MweEntry[];
  prepGov: Record<string, string[]>;
  valency: Record<string, string[]>;
}

/** Returns the raw bytes of a data file, given its name (`lexicon.tsv.gz`). */
export type ReadFile = (name: string) => Promise<Uint8Array>;

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  // A web server may already have decompressed the file (Content-Encoding).
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function json<T>(bytes: Uint8Array): T {
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

export async function loadData(read: ReadFile): Promise<ParserData> {
  const [lexicon, guesser, mwe, prepGov, valency] = await Promise.all([
    read('lexicon.tsv.gz').then(gunzip),
    read('guesser.json.gz').then(gunzip),
    read('mwe.json'),
    read('prep_gov.json'),
    read('valency.json'),
  ]);
  return {
    lexicon,
    guesser: json(guesser),
    mwe: json(mwe),
    prepGov: json(prepGov),
    valency: json(valency),
  };
}

/** Loads the data files over HTTP from a base URL (browser, Deno, Node 18+). */
export function loadDataFromUrl(base: string | URL): Promise<ParserData> {
  const root = String(base).replace(/\/?$/, '/');
  return loadData(async (name) => {
    const response = await fetch(root + name);
    if (!response.ok) {
      throw new Error(`${root + name}: HTTP ${response.status}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  });
}
