import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { INDEX_MODES, writeReferenceDatabase } from '../../nutrition-reference/database.mjs';
import { compareEntries, refineRecord } from '../../nutrition-reference/refine.mjs';
import { DATASETS } from '../../nutrition-reference/sources.mjs';
import { createNutritionReferenceSearch } from '../../../apps/mobile/src/nutritionReference/nutritionReferenceSearch.ts';

// Invented foods covering each ranking tier; no real meal records are involved.
const dataset = (id) => DATASETS.find((item) => item.id === id);
const FOODS = [
  ['dish', 'D1', '돼지고기 김치찌개', '김치찌개', { '에너지(kcal)': '320', '나트륨(mg)': '' }],
  ['dish', 'D2', '김치찌개', '김치찌개', { '에너지(kcal)': '250', '단백질(g)': '0' }],
  ['dish', 'D3', '김치볶음밥', '볶음밥', { '에너지(kcal)': '500' }],
  ['dish', 'D4', '배추김치', '김치', { '에너지(kcal)': '20' }],
  ['dish', 'D5', '총각김치', '김치', { '에너지(kcal)': '25' }],
  ['raw', 'R1', '김치(국내산)', null, { '에너지(kcal)': '18' }],
  ['processed', 'P1', '김치', null, { '에너지(kcal)': '19', 제조사명: '가나식품' }],
  ['processed', 'P2', '김치', null, { '에너지(kcal)': '21', 제조사명: '다라식품' }],
  ['processed', 'P3', '흰 우유', '우유', { '에너지(kcal)': '65', 영양성분함량기준량: '100ml' }],
  ['processed', 'P4', 'ＡＢＣ 쿠키', null, { '에너지(kcal)': '480' }],
];

function syntheticEntries(foods = FOODS) {
  return foods
    .map(
      ([kind, code, name, representative, values]) =>
        refineRecord(
          {
            식품코드: code,
            식품명: name,
            대표식품명: representative ?? '',
            데이터생성일자: '2026-11-30',
            ...values,
          },
          dataset(kind),
        ).entry,
    )
    .sort(compareEntries);
}

function openSearch(indexMode, foods = FOODS) {
  const database = new DatabaseSync(':memory:');
  writeReferenceDatabase(database, syntheticEntries(foods), {
    indexMode,
    metadata: { dataVersion: 'kr-food-2026-12-01' },
  });
  const executor = {
    async execute(sql, parameters = []) {
      return { rows: database.prepare(sql).all(...parameters) };
    },
  };
  return createNutritionReferenceSearch(executor);
}

for (const indexMode of INDEX_MODES) {
  test(`${indexMode}: exact, representative, prefix, then contains, each in dataset order`, async () => {
    const search = await openSearch(indexMode);
    const results = await search.search('김치');
    assert.deepEqual(
      results.map((food) => `${food.match}:${food.code}`),
      [
        'exact:R1',
        'exact:P1',
        'exact:P2',
        'representative:D4',
        'representative:D5',
        'prefix:D2',
        'prefix:D3',
        'contains:D1',
      ],
    );
  });

  test(`${indexMode}: spaces, full-width letters, and bracketed notes do not decide a match`, async () => {
    const search = await openSearch(indexMode);
    assert.deepEqual(
      (await search.search('돼지고기김치찌개')).map((food) => food.code),
      ['D1'],
    );
    assert.deepEqual(
      (await search.search(' 김치 찌개 ')).map((food) => food.code),
      ['D2', 'D1'],
    );
    assert.deepEqual(
      (await search.search('abc쿠키')).map((food) => food.code),
      ['P4'],
    );
    assert.deepEqual(
      (await search.search('(냉장)')).map((food) => food.code),
      [],
    );
    assert.deepEqual(await search.search('   '), []);
  });

  test(`${indexMode}: the type filter narrows to one dataset and keeps manufacturers`, async () => {
    const search = await openSearch(indexMode);
    const processed = await search.search('김치', { kind: 'processed' });
    assert.deepEqual(
      processed.map((food) => [food.code, food.manufacturer]),
      [
        ['P1', '가나식품'],
        ['P2', '다라식품'],
      ],
    );
    assert.deepEqual(
      (await search.search('우유', { kind: 'processed' })).map((food) => food.code),
      ['P3'],
    );
    assert.deepEqual(await search.search('우유', { kind: 'dish' }), []);
  });

  test(`${indexMode}: a blank nutrient stays null and a written zero stays zero`, async () => {
    const search = await openSearch(indexMode);
    const [stew] = await search.search('돼지고기김치찌개');
    assert.equal(stew.nutrients.energyKcal, 320);
    assert.equal(stew.nutrients.sodiumMg, null);
    assert.equal(stew.nutrients.proteinG, null);
    const [plain] = await search.search('김치찌개');
    assert.equal(plain.nutrients.proteinG, 0);
    assert.equal(plain.dataVersion, 'kr-food-2026-12-01');
    assert.equal(plain.createdOn, '2026-11-30');
  });

  test(`${indexMode}: a text first stored as a category still finds foods by representative name`, async () => {
    // "국" is written first and names "김치" as its category; later foods use "김치" as the representative.
    const search = await openSearch(indexMode, [
      ['dish', 'C1', '국', null, { '에너지(kcal)': '30', 식품대분류명: '김치' }],
      ['dish', 'C2', '배추김치', '김치', { '에너지(kcal)': '20' }],
      ['dish', 'C3', '알타리절임', '김치', { '에너지(kcal)': '22' }],
    ]);
    assert.deepEqual(
      (await search.search('김치')).map((food) => `${food.match}:${food.code}`),
      ['representative:C2', 'representative:C3'],
    );
  });

  test(`${indexMode}: the result limit applies after ranking`, async () => {
    const search = await openSearch(indexMode);
    assert.deepEqual(
      (await search.search('김치', { limit: 2 })).map((food) => food.code),
      ['R1', 'P1'],
    );
  });
}

test('a database with an unknown schema version is refused before searching', async () => {
  const executor = { execute: async () => ({ rows: [{ key: 'schemaVersion', value: '2' }] }) };
  await assert.rejects(createNutritionReferenceSearch(executor), /unsupported schema version/);
});

test('the on-device search modules contain no network access', () => {
  const directory = resolve(import.meta.dirname, '../../../apps/mobile/src/nutritionReference');
  for (const file of readdirSync(directory).filter((name) => /\.tsx?$/.test(name))) {
    const source = readFileSync(resolve(directory, file), 'utf8');
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|https?:\/\//, file);
  }
});
