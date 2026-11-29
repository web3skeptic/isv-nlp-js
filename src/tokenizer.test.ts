import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { keyAscii, keyLoose, keyStrict, standard } from './normalize.ts';
import { tokenize } from './tokenizer.ts';

describe('standard spelling', () => {
  it('reduces etymological letters and Cyrillic to standard Latin', () => {
    assert.equal(standard('Afroamerikanėc'), 'Afroamerikanec');
    assert.equal(standard('bųdųći'), 'buduči');
    assert.equal(standard('dozvoljeńje'), 'dozvoljenje');
    assert.equal(standard('Добры'), 'Dobry');
    assert.equal(standard('Љубов'), 'Ljubov');
  });

  it('drops stray accents but keeps the caron', () => {
    assert.equal(standard('t́ma'), 'tma');
    assert.equal(standard('žàba'), 'žaba');
    assert.equal(standard('rock’n’roll'), "rock'n'roll");
  });

  it('builds looser keys', () => {
    assert.equal(keyStrict('Měsęc'), 'měsec');
    assert.equal(keyLoose('konj'), keyLoose('koń'));
    assert.equal(keyLoose('město'), 'mesto');
    assert.equal(keyAscii('Szkola'), 'skola');
    assert.equal(keyAscii('žena'), 'zena');
  });
});

describe('tokenizer', () => {
  it('splits sentences, but not after titles or inside numbers', () => {
    const sentences = tokenize(
      'Prof. Novak živel v Pragě. Imaje 1 019 513 žitelja (2020.) i t.d. Ide domov!',
    );
    assert.equal(sentences.length, 3);
    assert.deepEqual(sentences[1][1], ['1 019 513', true]);
  });

  it('keeps hyphenated words, URLs and e-mails whole', () => {
    const [toks] = tokenize('Čto-nebųď piši na info@example.org ili https://example.org/a?b=c.');
    assert.deepEqual(
      toks.map(([form]) => form),
      ['Čto-nebųď', 'piši', 'na', 'info@example.org', 'ili', 'https://example.org/a?b=c.'],
    );
  });

  it('records whether a space followed each token', () => {
    const [toks] = tokenize('„Dobro“, rekl on.');
    assert.deepEqual(toks, [
      ['„', false],
      ['Dobro', false],
      ['“', false],
      [',', true],
      ['rekl', true],
      ['on', false],
      ['.', true],
    ]);
  });

  it('treats ² as part of the word, as Python does', () => {
    const [toks] = tokenize('426 km² vody');
    assert.deepEqual(
      toks.map(([form]) => form),
      ['426', 'km²', 'vody'],
    );
  });
});
