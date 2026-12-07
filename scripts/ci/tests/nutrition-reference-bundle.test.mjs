import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DATABASE_PATH,
  DEFAULT_MANIFEST_PATH,
  inspectSourceFile,
} from '../../nutrition-reference/build.mjs';
import { ATTRIBUTION } from '../../nutrition-reference/manifest.mjs';
import {
  DATASETS,
  FOOD_KINDS,
  USE_CONDITION,
  USE_CONDITION_LABEL,
  dataVersion,
} from '../../nutrition-reference/sources.mjs';

// CI never downloads the public files again: it checks the committed database against the committed manifest.
const root = resolve(import.meta.dirname, '../../..');
const databasePath = resolve(root, DEFAULT_DATABASE_PATH);
const manifest = JSON.parse(readFileSync(resolve(root, DEFAULT_MANIFEST_PATH), 'utf8'));

test('the committed database is exactly the file the manifest describes', async () => {
  const inspected = await inspectSourceFile(databasePath);
  assert.equal(manifest.database.fileName, 'nutrition-reference.sqlite');
  assert.equal(inspected.byteCount, manifest.database.byteCount);
  assert.equal(inspected.sha256, manifest.database.sha256);
});

test('the bundle stays inside the size limits recorded with its measurements', () => {
  const { limits, selectedIndexMode, indexCandidates } = manifest.measurements;
  assert.equal(selectedIndexMode, manifest.database.indexMode);
  const selected = indexCandidates.find((candidate) => candidate.indexMode === selectedIndexMode);
  assert.equal(selected.installBytes, statSync(databasePath).size);
  assert.ok(selected.installBytes <= limits.installBytes, 'install size limit');
  assert.ok(selected.downloadBytesEstimate <= limits.downloadBytes, 'download size limit');
  assert.ok(selected.searchMaxMs <= limits.searchMs, 'search latency limit');
});

test('the manifest credits every providing agency with the confirmed use condition', () => {
  assert.equal(manifest.useCondition, USE_CONDITION);
  assert.equal(manifest.useConditionLabel, '이용허락범위 제한 없음 (공공데이터포털)');
  assert.equal(USE_CONDITION_LABEL, manifest.useConditionLabel);
  assert.equal(manifest.attribution, ATTRIBUTION);
  for (const agency of ['식품의약품안전처', '농촌진흥청', '해양수산부']) {
    assert.ok(manifest.attribution.includes(agency), agency);
    assert.ok(
      manifest.datasets.some((dataset) => dataset.providers.includes(agency)),
      agency,
    );
  }
  assert.deepEqual(manifest.datasets.map((dataset) => dataset.portalId).sort(), [
    '15100065',
    '15100066',
    '15100070',
  ]);
  assert.equal(manifest.dataVersion, dataVersion(DATASETS));
});

test('every source file is pinned by hash and download link and carried no conflicting notice', () => {
  for (const dataset of manifest.datasets) {
    assert.equal(dataset.useCondition, USE_CONDITION);
    assert.match(dataset.pageUrl, /^https:\/\/www\.data\.go\.kr\/data\/\d+\/standard\.do$/);
    assert.ok(dataset.files.length > 0);
    for (const file of dataset.files) {
      assert.match(file.sha256, /^[0-9a-f]{64}$/);
      assert.match(
        file.downloadUrl,
        /^https:\/\/www\.data\.go\.kr\/cmm\/cmm\/fileDownload\.do\?atchFileId=FILE_\d+&fileDetailSn=1$/,
      );
      assert.equal(file.restrictionTermMatches, 0, file.originalName);
    }
    const dropped = Object.values(dataset.droppedRows).reduce((sum, count) => sum + count, 0);
    assert.equal(dataset.keptRows + dropped, dataset.sourceRows, dataset.id);
  }
});

test('the database rows match the manifest counts and keep missing nutrients as NULL', () => {
  const database = new DatabaseSync(databasePath, { readOnly: true });
  try {
    const metadata = Object.fromEntries(
      database
        .prepare('SELECT key, value FROM metadata')
        .all()
        .map((row) => [row.key, row.value]),
    );
    assert.deepEqual(metadata, {
      dataVersion: manifest.dataVersion,
      indexMode: manifest.database.indexMode,
      schemaVersion: '1',
    });
    const counts = Object.fromEntries(
      database
        .prepare('SELECT kind, count(*) AS rows FROM food GROUP BY kind')
        .all()
        .map((row) => [row.kind, row.rows]),
    );
    for (const dataset of manifest.datasets)
      assert.equal(counts[FOOD_KINDS[dataset.id]], dataset.keptRows, dataset.id);
    assert.equal(
      Object.values(counts).reduce((sum, count) => sum + count, 0),
      manifest.database.foodRows,
    );
    const macros = database
      .prepare(
        'SELECT count(*) AS rows FROM food WHERE energy_kcal IS NULL AND carbohydrate_g IS NULL AND protein_g IS NULL AND fat_g IS NULL',
      )
      .get();
    assert.equal(macros.rows, 0);
    // The source leaves many minor nutrients blank; those must stay missing rather than become zero.
    assert.ok(
      database.prepare('SELECT count(*) AS rows FROM food WHERE trans_fat_g IS NULL').get().rows >
        0,
    );
    const tables = database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'food_trigram%' AND name NOT LIKE 'sqlite_%'",
      )
      .all();
    assert.deepEqual(tables.map((row) => row.name).sort(), ['food', 'label', 'metadata']);
  } finally {
    database.close();
  }
});
