#!/usr/bin/env node
/**
 * Produces the nutrition reference database for an app build (called from the Xcode build phase).
 *
 * Usage: node scripts/nutrition-reference/bundle.mjs --out <path> [--mode download|fixture] [--cache-dir <dir>]
 *
 * `download` (the default) fetches the public files pinned in the manifest, verifies each SHA-256, refines them,
 * checks the food counts against the manifest, and copies the result to `--out`. Verified sources and the built
 * file are cached outside the repository, so later builds skip the download and the rebuild. Any download,
 * hash, or count failure exits non-zero. `fixture` writes a tiny synthetic database without network access; it
 * is the default only on GitHub Actions, where app builds are tests and never installed for people.
 */
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_MANIFEST_PATH, refineDatasets, writeDatabaseFile } from './build.mjs';
import { ensureSourceFile, pinnedFile, SourceVerificationError } from './download.mjs';
import { FIXTURE_DATA_VERSION, fixtureEntries } from './fixture.mjs';
import { DATASETS, FOOD_KINDS, dataVersion } from './sources.mjs';

const root = resolve(import.meta.dirname, '../..');
const BUILD_INPUTS = [
  'scripts/nutrition-reference/csv.mjs',
  'scripts/nutrition-reference/database.mjs',
  'scripts/nutrition-reference/refine.mjs',
  'scripts/nutrition-reference/sources.mjs',
  'apps/mobile/src/nutritionReference/foodSearchName.ts',
];

export function defaultCacheDir(env = process.env) {
  if (env.OROT_NUTRITION_REFERENCE_CACHE) return resolve(env.OROT_NUTRITION_REFERENCE_CACHE);
  return process.platform === 'darwin'
    ? join(homedir(), 'Library/Caches/orot/nutrition-reference')
    : join(env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'orot/nutrition-reference');
}

export function defaultMode(env = process.env) {
  const mode =
    env.OROT_NUTRITION_REFERENCE_MODE ?? (env.GITHUB_ACTIONS === 'true' ? 'fixture' : 'download');
  if (!['download', 'fixture'].includes(mode))
    throw new Error(`Unknown nutrition reference mode: ${mode}`);
  return mode;
}

/** Cache key of a built database: the pinned inputs plus the code that turns them into rows. */
export function buildKey(manifest) {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([manifest.dataVersion, manifest.database.indexMode]));
  for (const dataset of manifest.datasets)
    for (const file of dataset.files) hash.update(file.sha256);
  for (const path of BUILD_INPUTS) hash.update(readFileSync(join(root, path)));
  return hash.digest('hex').slice(0, 16);
}

/** Fails unless the built file has the manifest's version and the same number of foods per dataset. */
export function verifyBuiltDatabase(path, manifest) {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const metadata = Object.fromEntries(
      database
        .prepare('SELECT key, value FROM metadata')
        .all()
        .map((row) => [row.key, row.value]),
    );
    const counts = new Map(
      database
        .prepare('SELECT kind, count(*) AS rows FROM food GROUP BY kind')
        .all()
        .map((row) => [row.kind, row.rows]),
    );
    const problems = [];
    if (metadata.dataVersion !== manifest.dataVersion)
      problems.push(`data version ${metadata.dataVersion}`);
    if (metadata.indexMode !== manifest.database.indexMode)
      problems.push(`index mode ${metadata.indexMode}`);
    for (const dataset of manifest.datasets) {
      const rows = counts.get(FOOD_KINDS[dataset.id]) ?? 0;
      if (rows !== dataset.keptRows)
        problems.push(`${dataset.id} ${rows} foods, expected ${dataset.keptRows}`);
    }
    if (problems.length) {
      throw new SourceVerificationError(
        `The built nutrition database does not match the manifest: ${problems.join('; ')}.`,
      );
    }
  } finally {
    database.close();
  }
}

function copyAtomically(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  const temporary = `${to}.tmp`;
  copyFileSync(from, temporary);
  renameSync(temporary, to);
}

export async function prepareBundle({ out, mode, cacheDir, manifest, fetchImpl, log = () => {} }) {
  if (mode === 'fixture') {
    const temporary = `${out}.tmp`;
    writeDatabaseFile(fixtureEntries(), temporary, {
      indexMode: manifest.database.indexMode,
      dataVersion: FIXTURE_DATA_VERSION,
    });
    renameSync(temporary, out);
    log(
      `note: wrote the synthetic fixture nutrition database (${FIXTURE_DATA_VERSION}); no public data was downloaded`,
    );
    return { mode, built: false, downloaded: 0 };
  }
  const datasets = DATASETS.filter((dataset) =>
    manifest.datasets.some((item) => item.id === dataset.id),
  );
  if (dataVersion(datasets) !== manifest.dataVersion) {
    throw new SourceVerificationError('sources.mjs and the manifest name different data versions.');
  }
  const sourceDir = join(cacheDir, 'sources');
  let downloaded = 0;
  for (const dataset of datasets) {
    for (const file of dataset.files) {
      const result = await ensureSourceFile(file, pinnedFile(manifest, file), sourceDir, {
        fetchImpl,
        log,
      });
      if (result === 'downloaded') downloaded += 1;
    }
  }
  const cached = join(cacheDir, 'build', `${manifest.dataVersion}-${buildKey(manifest)}.sqlite`);
  let built = false;
  if (existsSync(cached)) {
    try {
      verifyBuiltDatabase(cached, manifest);
    } catch (error) {
      // The cache holds only build output, so a damaged copy is removed and rebuilt from the verified sources.
      log(`discarding a cached build that failed verification: ${error.message}`);
      rmSync(cached, { force: true });
    }
  }
  if (!existsSync(cached)) {
    log(`building ${manifest.dataVersion} from verified sources`);
    const { entries } = await refineDatasets(sourceDir, datasets);
    const temporary = `${cached}.tmp`;
    writeDatabaseFile(entries, temporary, {
      indexMode: manifest.database.indexMode,
      dataVersion: manifest.dataVersion,
    });
    try {
      verifyBuiltDatabase(temporary, manifest);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
    renameSync(temporary, cached);
    built = true;
  }
  copyAtomically(cached, out);
  return { mode, built, downloaded };
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      mode: { type: 'string' },
      'cache-dir': { type: 'string' },
    },
  });
  if (!values.out) throw new Error('--out is required');
  const manifest = JSON.parse(readFileSync(join(root, DEFAULT_MANIFEST_PATH), 'utf8'));
  const result = await prepareBundle({
    out: resolve(values.out),
    mode: values.mode ?? defaultMode(),
    cacheDir: values['cache-dir'] ? resolve(values['cache-dir']) : defaultCacheDir(),
    manifest,
    log: (line) => process.stdout.write(`nutrition-reference: ${line}\n`),
  });
  process.stdout.write(`nutrition-reference: ${JSON.stringify(result)} -> ${values.out}\n`);
}

// Node resolves the module URL through symlinks, but argv can retain Xcode's /tmp alias.
const entry = process.argv[1];
if (
  entry &&
  existsSync(entry) &&
  realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
) {
  try {
    await main();
  } catch (error) {
    // Xcode shows `error:` lines in the issue navigator and the build stops here.
    process.stderr.write(`error: nutrition reference database: ${error.message}\n`);
    process.exit(1);
  }
}
