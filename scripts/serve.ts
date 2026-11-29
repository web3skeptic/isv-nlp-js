/**
 * Static server for the browser demo: node scripts/serve.ts [--port 8791] [--data DIR]
 *
 * Serves this package (demo/, dist/) and the data files under /data/. Any
 * static host does the same job once the five data files are copied next to
 * demo/ and dist/ as data/: there is no server-side code in the demo.
 */

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { DEFAULT_DATA_DIR } from '../src/node.ts';

const { values } = parseArgs({
  options: {
    port: { type: 'string', default: '8791' },
    host: { type: 'string', default: '127.0.0.1' },
    data: { type: 'string', default: DEFAULT_DATA_DIR },
  },
});

const ROOT = path.resolve(import.meta.dirname, '..');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.map': 'application/json',
  '.json': 'application/json',
  // served as plain bytes on purpose: the page unpacks them itself
  '.gz': 'application/octet-stream',
};

function resolve(urlPath: string): string | null {
  const clean = path.posix.normalize(decodeURIComponent(urlPath));
  if (clean.includes('..')) return null;
  if (clean === '/demo/') return path.join(ROOT, 'demo/index.html');
  if (clean.startsWith('/data/')) return path.join(values.data, clean.slice('/data/'.length));
  if (clean.startsWith('/demo/') || clean.startsWith('/dist/')) return path.join(ROOT, clean);
  return null;
}

createServer((req, res) => {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (pathname === '/') {
    // the page loads its worker and the data by relative URL, so it has to live at /demo/
    res.writeHead(302, { Location: '/demo/' }).end();
    return;
  }
  const file = resolve(pathname);
  if (!file || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': statSync(file).size,
    'Cache-Control': 'no-cache',
  });
  createReadStream(file).pipe(res);
}).listen(Number(values.port), values.host, () => {
  console.log(`[demo] http://${values.host}:${values.port}/  (data: ${values.data})`);
});
