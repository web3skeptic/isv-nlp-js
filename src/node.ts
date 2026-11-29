/**
 * Node-only helpers: reading the data files from a directory. Kept apart from
 * index.ts so that importing the package in a browser never pulls in node:fs.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { loadData } from './data.ts';
import type { ParserData } from './data.ts';

const OWN_DATA_DIR = path.resolve(import.meta.dirname, '../data');

/**
 * A data/ folder next to src/ when there is one (a standalone copy of the
 * package), otherwise where the Python package keeps the files.
 */
export const DEFAULT_DATA_DIR = existsSync(OWN_DATA_DIR)
  ? OWN_DATA_DIR
  : path.resolve(import.meta.dirname, '../../isv_nlp/data');

export function loadDataFromDir(dir: string = DEFAULT_DATA_DIR): Promise<ParserData> {
  return loadData(async (name) => new Uint8Array(await readFile(path.join(dir, name))));
}
