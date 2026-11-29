/**
 * Hand-written analyses for function words the paradigm generator does not
 * cover well. Port of isv_nlp/closed_class.py.
 *
 * Entries here are added on top of the generated lexicon with a high prior,
 * so they win ties against rare homographs ("je" = copula, not "jesti").
 * Forms are given in standard spelling; lookup goes through the same keys.
 *
 * The order of the entries is part of the behaviour: it is the order of the
 * candidates, and the disambiguator breaks ties by it.
 */

/** [lemma, UPOS, FEATS] */
export type ClosedEntry = [lemma: string, upos: string, feats: string];

const BYTI: Array<[form: string, feats: string]> = [
  ['byti', 'VerbForm=Inf'],
  ['jesm', 'Mood=Ind|Number=Sing|Person=1|Tense=Pres|VerbForm=Fin'],
  ['jesi', 'Mood=Ind|Number=Sing|Person=2|Tense=Pres|VerbForm=Fin'],
  ['jest', 'Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin'],
  ['je', 'Mood=Ind|Number=Sing|Person=3|Tense=Pres|VerbForm=Fin'],
  ['jesmo', 'Mood=Ind|Number=Plur|Person=1|Tense=Pres|VerbForm=Fin'],
  ['jeste', 'Mood=Ind|Number=Plur|Person=2|Tense=Pres|VerbForm=Fin'],
  ['sut', 'Mood=Ind|Number=Plur|Person=3|Tense=Pres|VerbForm=Fin'],
  ['sat', 'Mood=Ind|Number=Plur|Person=3|Tense=Pres|VerbForm=Fin'],
  ['byl', 'Gender=Masc|Number=Sing|Tense=Past|VerbForm=Part'],
  ['byla', 'Gender=Fem|Number=Sing|Tense=Past|VerbForm=Part'],
  ['bylo', 'Gender=Neut|Number=Sing|Tense=Past|VerbForm=Part'],
  ['byli', 'Number=Plur|Tense=Past|VerbForm=Part'],
  ['byle', 'Number=Plur|Tense=Past|VerbForm=Part'],
  ['budu', 'Mood=Ind|Number=Sing|Person=1|Tense=Fut|VerbForm=Fin'],
  ['budeš', 'Mood=Ind|Number=Sing|Person=2|Tense=Fut|VerbForm=Fin'],
  ['bude', 'Mood=Ind|Number=Sing|Person=3|Tense=Fut|VerbForm=Fin'],
  ['budemo', 'Mood=Ind|Number=Plur|Person=1|Tense=Fut|VerbForm=Fin'],
  ['budete', 'Mood=Ind|Number=Plur|Person=2|Tense=Fut|VerbForm=Fin'],
  ['budut', 'Mood=Ind|Number=Plur|Person=3|Tense=Fut|VerbForm=Fin'],
  ['byh', 'Mood=Cnd|Number=Sing|Person=1|VerbForm=Fin'],
  ['bys', 'Mood=Cnd|Number=Sing|Person=2|VerbForm=Fin'],
  ['by', 'Mood=Cnd|VerbForm=Fin'],
  ['byhmo', 'Mood=Cnd|Number=Plur|Person=1|VerbForm=Fin'],
  ['byste', 'Mood=Cnd|Number=Plur|Person=2|VerbForm=Fin'],
  ['běh', 'Mood=Ind|Number=Sing|Person=1|Tense=Imp|VerbForm=Fin'],
  ['běše', 'Mood=Ind|Number=Sing|Person=3|Tense=Imp|VerbForm=Fin'],
  ['běhmo', 'Mood=Ind|Number=Plur|Person=1|Tense=Imp|VerbForm=Fin'],
  ['běste', 'Mood=Ind|Number=Plur|Person=2|Tense=Imp|VerbForm=Fin'],
  ['běhu', 'Mood=Ind|Number=Plur|Person=3|Tense=Imp|VerbForm=Fin'],
  ['budi', 'Mood=Imp|Number=Sing|Person=2|VerbForm=Fin'],
  ['budimo', 'Mood=Imp|Number=Plur|Person=1|VerbForm=Fin'],
  ['budite', 'Mood=Imp|Number=Plur|Person=2|VerbForm=Fin'],
];

type Pronoun = [form: string, lemma: string, feats: string];

const MASC_NEUT_SING = 'Gender=Masc,Neut|Number=Sing|Person=3';
const FEM_SING = 'Gender=Fem|Number=Sing|Person=3';
const PLUR = 'Number=Plur|Person=3';

const PERSONAL: Pronoun[] = [
  // 1st person
  ['ja', 'ja', 'Case=Nom|Number=Sing|Person=1'],
  ['mene', 'ja', 'Case=Gen|Number=Sing|Person=1'],
  ['mene', 'ja', 'Case=Acc|Number=Sing|Person=1'],
  ['me', 'ja', 'Case=Acc|Number=Sing|Person=1'],
  ['mně', 'ja', 'Case=Dat|Number=Sing|Person=1'],
  ['mně', 'ja', 'Case=Loc|Number=Sing|Person=1'],
  ['mne', 'ja', 'Case=Dat|Number=Sing|Person=1'],
  ['mne', 'ja', 'Case=Loc|Number=Sing|Person=1'],
  ['mne', 'ja', 'Case=Gen|Number=Sing|Person=1'],
  ['mne', 'ja', 'Case=Acc|Number=Sing|Person=1'],
  ['mi', 'ja', 'Case=Dat|Number=Sing|Person=1'],
  ['mnoju', 'ja', 'Case=Ins|Number=Sing|Person=1'],
  ['my', 'my', 'Case=Nom|Number=Plur|Person=1'],
  ['nas', 'my', 'Case=Gen|Number=Plur|Person=1'],
  ['nas', 'my', 'Case=Acc|Number=Plur|Person=1'],
  ['nas', 'my', 'Case=Loc|Number=Plur|Person=1'],
  ['nam', 'my', 'Case=Dat|Number=Plur|Person=1'],
  ['nami', 'my', 'Case=Ins|Number=Plur|Person=1'],
  // 2nd person
  ['ty', 'ty', 'Case=Nom|Number=Sing|Person=2'],
  ['tebe', 'ty', 'Case=Gen|Number=Sing|Person=2'],
  ['tebe', 'ty', 'Case=Acc|Number=Sing|Person=2'],
  ['te', 'ty', 'Case=Acc|Number=Sing|Person=2'],
  ['tobě', 'ty', 'Case=Dat|Number=Sing|Person=2'],
  ['tobě', 'ty', 'Case=Loc|Number=Sing|Person=2'],
  ['ti', 'ty', 'Case=Dat|Number=Sing|Person=2'],
  ['toboju', 'ty', 'Case=Ins|Number=Sing|Person=2'],
  ['vy', 'vy', 'Case=Nom|Number=Plur|Person=2'],
  ['vas', 'vy', 'Case=Gen|Number=Plur|Person=2'],
  ['vas', 'vy', 'Case=Acc|Number=Plur|Person=2'],
  ['vas', 'vy', 'Case=Loc|Number=Plur|Person=2'],
  ['vam', 'vy', 'Case=Dat|Number=Plur|Person=2'],
  ['vami', 'vy', 'Case=Ins|Number=Plur|Person=2'],
  // 3rd person
  ['on', 'on', 'Case=Nom|Gender=Masc|Number=Sing|Person=3'],
  ['ono', 'on', 'Case=Nom|Gender=Neut|Number=Sing|Person=3'],
  ['ona', 'on', 'Case=Nom|Gender=Fem|Number=Sing|Person=3'],
  ['oni', 'on', 'Animacy=Anim|Case=Nom|Gender=Masc|Number=Plur|Person=3'],
  ['one', 'on', 'Case=Nom|Number=Plur|Person=3'],
];
for (const f of ['jego', 'njego']) {
  PERSONAL.push([f, 'on', `Case=Gen|${MASC_NEUT_SING}`]);
  PERSONAL.push([f, 'on', `Case=Acc|${MASC_NEUT_SING}`]);
}
PERSONAL.push(['go', 'on', `Case=Acc|${MASC_NEUT_SING}`]);
PERSONAL.push(['go', 'on', `Case=Gen|${MASC_NEUT_SING}`]);
PERSONAL.push(['mu', 'on', `Case=Dat|${MASC_NEUT_SING}`]);
for (const f of ['jemu', 'njemu']) {
  PERSONAL.push([f, 'on', `Case=Dat|${MASC_NEUT_SING}`]);
}
PERSONAL.push(['njem', 'on', `Case=Loc|${MASC_NEUT_SING}`]);
PERSONAL.push(['jem', 'on', `Case=Loc|${MASC_NEUT_SING}`]);
for (const f of ['jim', 'njim']) {
  PERSONAL.push([f, 'on', `Case=Ins|${MASC_NEUT_SING}`]);
  PERSONAL.push([f, 'on', `Case=Dat|${PLUR}`]);
}
for (const f of ['ju', 'nju']) {
  PERSONAL.push([f, 'on', `Case=Acc|${FEM_SING}`]);
}
for (const f of ['jej', 'njej']) {
  for (const c of ['Gen', 'Dat', 'Loc']) {
    PERSONAL.push([f, 'on', `Case=${c}|${FEM_SING}`]);
  }
}
for (const f of ['jeju', 'njeju']) {
  PERSONAL.push([f, 'on', `Case=Ins|${FEM_SING}`]);
}
for (const f of ['jih', 'njih']) {
  for (const c of ['Gen', 'Acc', 'Loc']) {
    PERSONAL.push([f, 'on', `Case=${c}|${PLUR}`]);
  }
}
for (const f of ['jimi', 'njimi']) {
  PERSONAL.push([f, 'on', `Case=Ins|${PLUR}`]);
}
PERSONAL.push(['nje', 'on', `Case=Acc|${PLUR}`]);
// simplified spellings after prepositions: "pod nim", "k nemu", "o nej", "s nimi"
PERSONAL.push(
  ['nim', 'on', `Case=Ins|${MASC_NEUT_SING}`],
  ['nim', 'on', `Case=Dat|${PLUR}`],
  ['nem', 'on', `Case=Loc|${MASC_NEUT_SING}`],
  ['nemu', 'on', `Case=Dat|${MASC_NEUT_SING}`],
  ['nego', 'on', `Case=Gen|${MASC_NEUT_SING}`],
  ['nego', 'on', `Case=Acc|${MASC_NEUT_SING}`],
  ['nej', 'on', `Case=Gen|${FEM_SING}`],
  ['nej', 'on', `Case=Dat|${FEM_SING}`],
  ['nej', 'on', `Case=Loc|${FEM_SING}`],
  ['neju', 'on', `Case=Ins|${FEM_SING}`],
  ['nih', 'on', `Case=Gen|${PLUR}`],
  ['nih', 'on', `Case=Acc|${PLUR}`],
  ['nih', 'on', `Case=Loc|${PLUR}`],
  ['nimi', 'on', `Case=Ins|${PLUR}`],
);

const REFLEXIVE: Array<[form: string, feats: string]> = [
  ['sebe', 'Case=Gen'],
  ['sebe', 'Case=Acc'],
  ['se', 'Case=Acc'],
  ['sobě', 'Case=Dat'],
  ['sobě', 'Case=Loc'],
  ['si', 'Case=Dat'],
  ['soboju', 'Case=Ins'],
];

/** form -> analyses; the analyzer applies the prior. */
export const CLOSED = new Map<string, ClosedEntry[]>();

function add(form: string, lemma: string, upos: string, feats = ''): void {
  let items = CLOSED.get(form);
  if (!items) CLOSED.set(form, (items = []));
  items.push([lemma, upos, feats]);
}

for (const [form, feats] of BYTI) add(form, 'byti', 'AUX', `Aspect=Imp|${feats}`);
// 3rd-person possessives are indeclinable: jego dom, jej dom, jih dom
for (const f of ['jego', 'njego', 'jej', 'njej', 'jih', 'njih']) {
  add(f, 'on', 'DET', 'Person=3|Poss=Yes|PronType=Prs');
}
for (const f of ['gde', 'gdě', 'kde', 'kdě']) add(f, 'kde', 'ADV', 'PronType=Int,Rel');
for (const [form, lemma, feats] of PERSONAL) add(form, lemma, 'PRON', `${feats}|PronType=Prs`);
for (const [form, feats] of REFLEXIVE) add(form, 'sebe', 'PRON', `${feats}|PronType=Prs|Reflex=Yes`);

for (const f of ['ne', 'ni']) add(f, f, 'PART', 'Polarity=Neg');
for (const f of [
  'li', 'že', 'nehaj', 'da', 'tolko', 'jedino', 'toliko', 'ješče', 'už', 'uže',
  'takože', 'tože', 'daže', 'samo', 'ne', 'imenno', 'prave', 'vlastno',
]) {
  if (!CLOSED.has(f)) add(f, f, 'PART');
}
for (const f of ['a', 'i', 'ili', 'abo', 'ale', 'no', 'pa', 'ni', 'nebo', 'a', 'ani']) {
  add(f, f, 'CCONJ');
}
for (const f of [
  'že', 'aby', 'ako', 'kogda', 'kogdy', 'jestli', 'jesli', 'čto', 'da', 'poneže', 'ponežto',
  'jer', 'jerbo', 'ibo', 'ače', 'hoť', 'hoti', 'dokolě', 'poka', 'zato', 'kako', 'než',
  'neželi', 'čim', 'kak', 'kdy', 'dokud',
]) {
  add(f, f, 'SCONJ');
}
const INT_REL_ADV = new Set(['kde', 'kamo', 'kako', 'kak', 'kogda', 'kogdy', 'zašto', 'začto']);
for (const f of [
  'kde', 'kamo', 'kako', 'kak', 'kogda', 'kogdy', 'zašto', 'začto', 'čemu', 'otkud', 'odkud',
  'tam', 'tu', 'tuto', 'sejčas', 'teper', 'togda', 'potom', 'vsegda', 'nikogda', 'někogda',
  'vsekde', 'nikde', 'někde', 'tako', 'takože', 'ovde', 'zde', 'jako', 'vele', 'mnogo', 'malo',
]) {
  add(f, f, 'ADV', INT_REL_ADV.has(f) ? 'PronType=Int,Rel' : '');
}

// interrogative / relative substantive pronouns (also listed as SCONJ / generated)
for (const [f, c] of [
  ['čto', 'Nom'], ['čto', 'Acc'], ['čego', 'Gen'], ['čemu', 'Dat'], ['čim', 'Ins'], ['čem', 'Loc'],
]) {
  add(f, 'čto', 'PRON', `Case=${c}|PronType=Int`);
}
for (const [f, c] of [
  ['kto', 'Nom'], ['kogo', 'Gen'], ['kogo', 'Acc'], ['komu', 'Dat'], ['kym', 'Ins'], ['kom', 'Loc'],
]) {
  add(f, 'kto', 'PRON', `Case=${c}|PronType=Int`);
}

/** Prepositions missing a "+N" government note in the dictionary, plus common variants. */
export const PREP_GOV_EXTRA = new Map<string, string[]>(
  Object.entries({
    v: ['Loc', 'Acc'], vo: ['Loc', 'Acc'], na: ['Loc', 'Acc'], o: ['Loc', 'Acc'],
    po: ['Loc', 'Dat', 'Acc'], pri: ['Loc'], s: ['Ins', 'Gen'], so: ['Ins', 'Gen'],
    z: ['Ins', 'Gen'], za: ['Acc', 'Ins', 'Gen'], pod: ['Ins', 'Acc'], nad: ['Ins', 'Acc'],
    pred: ['Ins', 'Acc'], prěd: ['Ins', 'Acc'], medžu: ['Ins', 'Acc'], k: ['Dat'],
    ko: ['Dat'], iz: ['Gen'], od: ['Gen'], do: ['Gen'], bez: ['Gen'], dlja: ['Gen'],
    u: ['Gen'], okolo: ['Gen'], prez: ['Acc'], črez: ['Acc'], črěz: ['Acc'],
    skrož: ['Acc'], protiv: ['Dat'], vozle: ['Gen'], blizu: ['Gen'], posle: ['Gen'],
    poslě: ['Gen'], pered: ['Ins', 'Acc'], vměsto: ['Gen'], radi: ['Gen'], kromě: ['Gen'],
    srěd: ['Gen'], sred: ['Gen'], vdolž: ['Gen'], vokolo: ['Gen'], kolo: ['Gen'],
    naprotiv: ['Dat'], blagodare: ['Dat'],
    meždu: ['Ins', 'Acc'], među: ['Ins', 'Acc'], mežu: ['Ins', 'Acc'], medzu: ['Ins', 'Acc'],
  }),
);
for (const p of PREP_GOV_EXTRA.keys()) add(p, p, 'ADP');

// frequent abbreviations (written without the dot, which the tokenizer splits off)
for (const [f, lemma, upos] of [
  ['ang', 'anglijsky', 'ADJ'], ['angl', 'anglijsky', 'ADJ'], ['lat', 'latinsky', 'ADJ'],
  ['něm', 'němečsky', 'ADJ'], ['nem', 'němečsky', 'ADJ'], ['rus', 'russky', 'ADJ'],
  ['fr', 'francuzsky', 'ADJ'], ['pol', 'poljsky', 'ADJ'], ['češ', 'češsky', 'ADJ'],
  ['napr', 'napriklad', 'ADV'], ['tj', 'to jest', 'ADV'], ['tzv', 'tako zvany', 'ADJ'],
  ['sv', 'svęty', 'ADJ'], ['g', 'god', 'NOUN'], ['st', 'stolětje', 'NOUN'],
]) {
  add(f, lemma, upos, 'Abbr=Yes');
}
