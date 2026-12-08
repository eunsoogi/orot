import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { defaultMode, prepareBundle } from '../../nutrition-reference/bundle.mjs';
import { ensureSourceFile } from '../../nutrition-reference/download.mjs';
import { FIXTURE_DATA_VERSION } from '../../nutrition-reference/fixture.mjs';
import { DATASETS } from '../../nutrition-reference/sources.mjs';

// A tiny invented CSV served by a fake fetch: no network access and no public data are involved.
const dish = DATASETS.find((dataset) => dataset.id === 'dish');
const file = dish.files[0];
const CSV = Buffer.from(
  '﻿식품코드,식품명,대표식품명,에너지(kcal),데이터생성일자\r\n' +
    'T-1,합성 국밥,국밥,400,2026-11-30\r\n' +
    'T-2,합성 맹물,,,2026-11-30\r\n' +
    'T-3,합성 국수,국수,350,2026-11-30\r\n',
);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const URL = 'https://example.invalid/dish.csv';

function manifest({ keptRows = 2, bytes = CSV } = {}) {
  return {
    dataVersion: 'kr-food-2026-12-01',
    database: { indexMode: 'trigram' },
    datasets: [
      {
        id: 'dish',
        keptRows,
        files: [
          {
            fileDataId: file.fileDataId,
            downloadUrl: URL,
            sha256: sha256(bytes),
            byteCount: bytes.length,
          },
        ],
      },
    ],
  };
}

function fakeFetch(body, status = 200) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return new Response(body, { status });
  };
  return { calls, fetchImpl };
}

function workspace(t) {
  const directory = mkdtempSync(join(tmpdir(), 'nutrition-download-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('a verified download is cached and reused without another request', async (t) => {
  const directory = workspace(t);
  const pinned = manifest().datasets[0].files[0];
  const { calls, fetchImpl } = fakeFetch(CSV);
  assert.equal(await ensureSourceFile(file, pinned, directory, { fetchImpl }), 'downloaded');
  assert.equal(await ensureSourceFile(file, pinned, directory, { fetchImpl }), 'cached');
  assert.deepEqual(calls, [URL]);
});

test('changed bytes fail the build and leave nothing in the cache', async (t) => {
  const directory = workspace(t);
  const pinned = manifest().datasets[0].files[0];
  const { fetchImpl } = fakeFetch(Buffer.concat([CSV, Buffer.from('T-9,추가,,1,2026-12-01\r\n')]));
  await assert.rejects(
    ensureSourceFile(file, pinned, directory, { fetchImpl }),
    /expected SHA-256 [0-9a-f]{64}.*got [0-9a-f]{64}/,
  );
  assert.deepEqual(readdirSync(directory), []);
});

test('an HTTP error or a network failure fails the build', async (t) => {
  const directory = workspace(t);
  const pinned = manifest().datasets[0].files[0];
  await assert.rejects(
    ensureSourceFile(file, pinned, directory, fakeFetch('gone', 404)),
    /HTTP 404/,
  );
  const offline = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(
    ensureSourceFile(file, pinned, directory, { fetchImpl: offline }),
    /download failed \(fetch failed\)/,
  );
});

test('a corrupted cached copy is downloaded again instead of being used', async (t) => {
  const directory = workspace(t);
  writeFileSync(join(directory, file.name), 'tampered');
  const { calls, fetchImpl } = fakeFetch(CSV);
  const pinned = manifest().datasets[0].files[0];
  assert.equal(await ensureSourceFile(file, pinned, directory, { fetchImpl }), 'downloaded');
  assert.equal(calls.length, 1);
});

test('the bundle step builds once from verified sources, then copies the cached build', async (t) => {
  const directory = workspace(t);
  const out = join(directory, 'app', 'nutrition-reference.sqlite');
  const cacheDir = join(directory, 'cache');
  const { calls, fetchImpl } = fakeFetch(CSV);
  const first = await prepareBundle({
    out,
    mode: 'download',
    cacheDir,
    manifest: manifest(),
    fetchImpl,
  });
  assert.deepEqual(first, { mode: 'download', built: true, downloaded: 1 });
  const database = new DatabaseSync(out, { readOnly: true });
  t.after(() => database.close());
  assert.deepEqual(
    database
      .prepare('SELECT code FROM food ORDER BY id')
      .all()
      .map((row) => row.code),
    ['T-1', 'T-3'],
  );
  const second = await prepareBundle({
    out,
    mode: 'download',
    cacheDir,
    manifest: manifest(),
    fetchImpl,
  });
  assert.deepEqual(second, { mode: 'download', built: false, downloaded: 0 });
  assert.equal(calls.length, 1);
});

test('a damaged cached build is discarded and rebuilt from the verified sources', async (t) => {
  const directory = workspace(t);
  const out = join(directory, 'app', 'nutrition-reference.sqlite');
  const cacheDir = join(directory, 'cache');
  const { calls, fetchImpl } = fakeFetch(CSV);
  const run = () =>
    prepareBundle({ out, mode: 'download', cacheDir, manifest: manifest(), fetchImpl });
  await run();
  const [name] = readdirSync(join(cacheDir, 'build'));
  const cached = join(cacheDir, 'build', name);
  const damage = [
    () => writeFileSync(cached, 'not a database'),
    () => {
      const database = new DatabaseSync(cached);
      database.exec("DELETE FROM food WHERE code = 'T-3'");
      database.close();
    },
  ];
  for (const damageCache of damage) {
    damageCache();
    assert.deepEqual(await run(), { mode: 'download', built: true, downloaded: 0 });
    // The rebuilt copy is whole again, so the next build reuses it.
    assert.deepEqual(await run(), { mode: 'download', built: false, downloaded: 0 });
  }
  assert.equal(calls.length, 1);
});

test('a build whose food counts differ from the manifest fails and is not cached', async (t) => {
  const directory = workspace(t);
  const out = join(directory, 'app', 'nutrition-reference.sqlite');
  const cacheDir = join(directory, 'cache');
  await assert.rejects(
    prepareBundle({
      out,
      mode: 'download',
      cacheDir,
      manifest: manifest({ keptRows: 3 }),
      fetchImpl: fakeFetch(CSV).fetchImpl,
    }),
    /dish 2 foods, expected 3/,
  );
  assert.equal(existsSync(out), false);
  assert.deepEqual(readdirSync(join(cacheDir, 'build')), []);
});

test('fixture mode writes a synthetic database without any request', async (t) => {
  const directory = workspace(t);
  const out = join(directory, 'nutrition-reference.sqlite');
  const fetchImpl = async () => assert.fail('fixture mode must not download');
  await prepareBundle({
    out,
    mode: 'fixture',
    cacheDir: directory,
    manifest: manifest(),
    fetchImpl,
  });
  const database = new DatabaseSync(out, { readOnly: true });
  t.after(() => database.close());
  const version = database.prepare("SELECT value FROM metadata WHERE key = 'dataVersion'").get();
  assert.equal(version.value, FIXTURE_DATA_VERSION);
});

test('only GitHub Actions defaults to the fixture; every other build downloads', () => {
  assert.equal(defaultMode({}), 'download');
  assert.equal(defaultMode({ GITHUB_ACTIONS: 'true' }), 'fixture');
  assert.equal(
    defaultMode({ GITHUB_ACTIONS: 'true', OROT_NUTRITION_REFERENCE_MODE: 'download' }),
    'download',
  );
  assert.throws(() => defaultMode({ OROT_NUTRITION_REFERENCE_MODE: 'skip' }), /Unknown/);
});
