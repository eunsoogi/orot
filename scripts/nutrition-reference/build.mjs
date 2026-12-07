#!/usr/bin/env node
/**
 * Rebuilds the bundled nutrition reference database and its manifest from the downloaded public CSV files.
 *
 * Usage:
 *   node scripts/nutrition-reference/build.mjs --source-dir <dir> [--include dish,raw,processed]
 *     [--index trigram] [--out-db <path>] [--out-manifest <path>] [--downloaded-on YYYY-MM-DD]
 *
 * The source CSV files are not committed (the processed-food file alone exceeds GitHub's 100 MB file limit).
 * The manifest records each file's download URL, byte count, and SHA-256 so a rebuild can prove it used the same
 * inputs, and CI checks the committed database against the manifest without downloading anything.
 */
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { readCsvRecords } from './csv.mjs';
import { writeReferenceDatabase } from './database.mjs';
import { buildManifest } from './manifest.mjs';
import { compareEntries, keepLatestByCode, refineRecord } from './refine.mjs';
import { dataVersion, selectDatasets } from './sources.mjs';

export const DEFAULT_DATABASE_PATH =
  'apps/mobile/ios/OrotMobile/NutritionReference/nutrition-reference.sqlite';
export const DEFAULT_MANIFEST_PATH =
  'apps/mobile/src/nutritionReference/nutritionReferenceManifest.json';
const RESTRICTION_TERMS = /공공누리|저작권|이용허락|라이선스|license|\bKOGL\b/gi;

/** Streams a file once to compute its SHA-256 and count use-condition terms written inside it. */
export async function inspectSourceFile(path) {
  const hash = createHash('sha256');
  let restrictionTermMatches = 0;
  let tail = '';
  const decoder = new StringDecoder('utf8');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
    const text = tail + decoder.write(chunk);
    // Matches starting in the carried-over tail are counted with the next chunk, so a term split across
    // chunks is seen whole exactly once.
    const boundary = Math.max(0, text.length - 32);
    for (const match of text.matchAll(RESTRICTION_TERMS)) {
      if (match.index < boundary) restrictionTermMatches += 1;
    }
    tail = text.slice(boundary);
  }
  restrictionTermMatches += [...(tail + decoder.end()).matchAll(RESTRICTION_TERMS)].length;
  return { sha256: hash.digest('hex'), byteCount: statSync(path).size, restrictionTermMatches };
}

/** Refines the selected datasets into ordered entries plus per-file and per-dataset counts. */
export async function refineDatasets(sourceDir, datasets) {
  const entries = new Map();
  const report = [];
  for (const dataset of datasets) {
    const dropped = {};
    const files = [];
    let sourceRows = 0;
    for (const file of dataset.files) {
      const path = join(sourceDir, file.name);
      if (!existsSync(path)) throw new Error(`Missing source file for ${dataset.id}: ${path}`);
      let rows = 0;
      for await (const record of readCsvRecords(path)) {
        rows += 1;
        const result = refineRecord(record, dataset);
        const reason = result.dropped ?? keepLatestByCode(entries, result.entry);
        if (reason) dropped[reason] = (dropped[reason] ?? 0) + 1;
      }
      sourceRows += rows;
      files.push({ ...file, sourceRows: rows, ...(await inspectSourceFile(path)) });
    }
    report.push({ dataset, files, sourceRows, dropped });
  }
  const ordered = [...entries.values()].sort(compareEntries);
  for (const item of report) {
    item.keptRows = ordered.filter((entry) => entry.kind === item.dataset.kind).length;
  }
  return { entries: ordered, report };
}

async function main() {
  const { values } = parseArgs({
    options: {
      'source-dir': { type: 'string' },
      include: { type: 'string' },
      index: { type: 'string', default: 'trigram' },
      'out-db': { type: 'string', default: DEFAULT_DATABASE_PATH },
      'out-manifest': { type: 'string', default: DEFAULT_MANIFEST_PATH },
      'downloaded-on': { type: 'string' },
      measurements: { type: 'string' },
    },
  });
  if (!values['source-dir']) throw new Error('--source-dir is required');
  const datasets = selectDatasets(values.include);
  const { entries, report } = await refineDatasets(resolve(values['source-dir']), datasets);
  const outDb = resolve(values['out-db']);
  rmSync(outDb, { force: true });
  const database = new DatabaseSync(outDb);
  const version = dataVersion(datasets);
  writeReferenceDatabase(database, entries, {
    indexMode: values.index,
    metadata: { dataVersion: version },
  });
  database.close();
  const measurements = values.measurements
    ? JSON.parse(readFileSync(values.measurements, 'utf8'))
    : null;
  const manifest = buildManifest({
    report,
    entries,
    dataVersion: version,
    indexMode: values.index,
    downloadedOn: values['downloaded-on'] ?? new Date().toISOString().slice(0, 10),
    database: { fileName: basename(outDb), ...(await inspectSourceFile(outDb)) },
    measurements,
  });
  writeFileSync(resolve(values['out-manifest']), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write(`${version}: ${entries.length} foods -> ${outDb}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  await main();
}
