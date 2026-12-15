import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { DEFAULT_MANIFEST_PATH } from '../../nutrition-reference/build.mjs';
import { ATTRIBUTION, attributionFor } from '../../nutrition-reference/manifest.mjs';
import {
  DATASETS,
  USE_CONDITION,
  USE_CONDITION_LABEL,
  dataVersion,
} from '../../nutrition-reference/sources.mjs';

// The database is built during the app build from downloaded, hash-checked files; nothing here downloads.
const root = resolve(import.meta.dirname, '../../..');
const manifest = JSON.parse(readFileSync(resolve(root, DEFAULT_MANIFEST_PATH), 'utf8'));

test('no nutrition data file is committed; only the manifest and the build code are', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n');
  const dataFiles = tracked.filter(
    (path) => /\.(sqlite|sqlite3|db|csv|zip|gz|xz|zst)$/i.test(path) && !path.startsWith('vendor/'),
  );
  assert.deepEqual(
    dataFiles.filter((path) => /nutrition|food/i.test(path)),
    [],
  );
});

test('the selected build stays inside the size and latency limits recorded with its measurements', () => {
  const { limits, selectedIndexMode, indexCandidates } = manifest.measurements;
  assert.equal(selectedIndexMode, manifest.database.indexMode);
  const selected = indexCandidates.find((candidate) => candidate.indexMode === selectedIndexMode);
  assert.equal(selected.installBytes, manifest.database.byteCount);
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
      assert.ok(Number.isInteger(file.byteCount) && file.byteCount > 0);
      assert.match(
        file.downloadUrl,
        /^https:\/\/www\.data\.go\.kr\/cmm\/cmm\/fileDownload\.do\?atchFileId=FILE_\d+&fileDetailSn=1$/,
      );
      assert.equal(file.restrictionTermMatches, 0, file.originalName);
    }
    const dropped = Object.values(dataset.droppedRows).reduce((sum, count) => sum + count, 0);
    assert.equal(dataset.keptRows + dropped, dataset.sourceRows, dataset.id);
  }
  const kept = manifest.datasets.reduce((sum, dataset) => sum + dataset.keptRows, 0);
  assert.equal(kept, manifest.database.foodRows);
});

test('a partial --include build credits only the datasets it bundles', () => {
  const raw = attributionFor(['raw']);
  assert.match(
    raw,
    /^농촌진흥청 및 해양수산부 「전국통합식품영양성분정보\(원재료성식품\)표준데이터」를 이용했어요\.$/,
  );
  assert.equal(raw.includes('식품의약품안전처'), false);
  assert.equal(attributionFor(['processed', 'dish', 'raw']), ATTRIBUTION);
});
