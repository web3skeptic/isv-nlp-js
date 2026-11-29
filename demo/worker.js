// Runs the parser off the main thread: building the lexicon takes a few
// seconds and would freeze the page otherwise.
import { Pipeline, featsStr, loadDataFromUrl, toConllu, toSentences } from '../dist/index.js';

let pipeline;
const ready = (async () => {
  const t0 = performance.now();
  const data = await loadDataFromUrl(new URL('../data/', import.meta.url));
  const loaded = performance.now();
  pipeline = new Pipeline(data);
  postMessage({
    type: 'ready',
    downloadMs: Math.round(loaded - t0),
    buildMs: Math.round(performance.now() - loaded),
  });
})();
ready.catch((e) => postMessage({ type: 'failed', error: String(e?.message ?? e) }));

onmessage = async ({ data: { id, text } }) => {
  try {
    await ready;
    const t0 = performance.now();
    const parsed = pipeline.process(text);
    const sentences = toSentences(parsed).map((s) => ({
      text: s.text,
      tokens: s.tokens.map((t) => ({ ...t, feats: featsStr(t.feats) })),
    }));
    postMessage({
      type: 'result',
      id,
      sentences,
      conllu: toConllu(parsed),
      ms: Math.round(performance.now() - t0),
    });
  } catch (e) {
    postMessage({ type: 'error', id, error: String(e?.message ?? e) });
  }
};
