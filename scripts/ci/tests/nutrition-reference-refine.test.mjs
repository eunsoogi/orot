import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readCsvRecords } from '../../nutrition-reference/csv.mjs';
import { refineDatasets } from '../../nutrition-reference/build.mjs';
import {
  compareEntries,
  keepLatestByCode,
  nutrientHundredths,
  refineRecord,
} from '../../nutrition-reference/refine.mjs';
import { DATASETS, dataVersion, selectDatasets } from '../../nutrition-reference/sources.mjs';

// Synthetic rows only: the headers follow the public standard-data files, the values are invented.
const HEADER = [
  '식품코드',
  '식품명',
  '대표식품명',
  '식품대분류명',
  '제조사명',
  '영양성분함량기준량',
  '1인(회)분량 참고량',
  '식품중량',
  '에너지(kcal)',
  '탄수화물(g)',
  '단백질(g)',
  '지방(g)',
  '당류(g)',
  '식이섬유(g)',
  '나트륨(mg)',
  '콜레스테롤(mg)',
  '포화지방산(g)',
  '트랜스지방산(g)',
  '출처명',
  '데이터생성일자',
  '수입업체명',
  '원산지국명',
];
const dish = DATASETS.find((dataset) => dataset.id === 'dish');

function record(overrides) {
  return { ...Object.fromEntries(HEADER.map((name) => [name, ''])), ...overrides };
}

function csvLine(values) {
  return values
    .map((value) => (/[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value))
    .join(',');
}

test('nutrient cells keep blanks missing and a written zero as zero', () => {
  assert.equal(nutrientHundredths(''), null);
  assert.equal(nutrientHundredths('   '), null);
  assert.equal(nutrientHundredths('0'), 0);
  assert.equal(nutrientHundredths('0.00'), 0);
  assert.equal(nutrientHundredths('12.345'), 1235);
  assert.equal(nutrientHundredths('1,200'), 120000);
  assert.equal(nutrientHundredths('-3'), null);
  assert.equal(nutrientHundredths('미량'), null);
  assert.equal(nutrientHundredths('Infinity'), null);
});

test('a refined record keeps search fields and drops import and origin columns', () => {
  const { entry } = refineRecord(
    record({
      식품코드: 'P-1',
      식품명: ' 초코 우유(저지방) ',
      제조사명: '가나다식품',
      수입업체명: '수입사',
      원산지국명: '어느나라',
      '에너지(kcal)': '120',
      '탄수화물(g)': '',
      '단백질(g)': '0',
      영양성분함량기준량: '100ml',
      데이터생성일자: '2026-11-30',
    }),
    DATASETS.find((dataset) => dataset.id === 'processed'),
  );
  assert.equal(entry.name, '초코 우유(저지방)');
  assert.equal(entry.searchName, '초코우유');
  assert.equal(entry.manufacturer, '가나다식품');
  assert.deepEqual(entry.nutrients.slice(0, 4), [12000, null, 0, null]);
  assert.equal(entry.createdOn, 20261130);
  assert.equal(JSON.stringify(entry).includes('수입사'), false);
  assert.equal(JSON.stringify(entry).includes('어느나라'), false);
});

test('the official dish operator header stays separate from processed manufacturer', () => {
  const input = record({
    식품코드: 'D-1',
    식품명: '커피_아메리카노 아이스(ICED)',
    업체명: '합성 카페',
    제조사명: '합성 제조사',
    '에너지(kcal)': '3',
  });
  assert.equal(refineRecord(input, dish).entry.manufacturer, '합성 카페');
  assert.equal(
    refineRecord(
      input,
      DATASETS.find((dataset) => dataset.id === 'processed'),
    ).entry.manufacturer,
    '합성 제조사',
  );
  assert.equal(
    refineRecord({ ...input, 업체명: '해당없음', 제조사명: '' }, dish).entry.manufacturer,
    null,
  );
});

test('rows without a code, a name, or every main nutrient are dropped with a reason', () => {
  assert.equal(
    refineRecord(record({ 식품명: '밥', '에너지(kcal)': '1' }), dish).dropped,
    'missing_food_code_or_name',
  );
  assert.equal(
    refineRecord(record({ 식품코드: 'D-1', '에너지(kcal)': '1' }), dish).dropped,
    'missing_food_code_or_name',
  );
  assert.equal(
    refineRecord(record({ 식품코드: 'D-1', 식품명: '물', '나트륨(mg)': '3' }), dish).dropped,
    'missing_energy_and_macronutrients',
  );
});

test('a repeated food code keeps the newest row and the first of equal dates', () => {
  const entries = new Map();
  const make = (name, date) =>
    refineRecord(
      record({ 식품코드: 'D-9', 식품명: name, '에너지(kcal)': '1', 데이터생성일자: date }),
      dish,
    ).entry;
  assert.equal(keepLatestByCode(entries, make('옛 이름', '2025-01-01')), null);
  assert.equal(
    keepLatestByCode(entries, make('새 이름', '2026-01-01')),
    'duplicate_food_code_older_or_equal',
  );
  assert.equal(
    keepLatestByCode(entries, make('같은 날', '2026-01-01')),
    'duplicate_food_code_older_or_equal',
  );
  assert.equal(entries.get('D-9').name, '새 이름');
});

test('entries order by dataset, then shorter name, matching the search tie-break', () => {
  const entry = (kind, name) => ({ kind, name, code: name });
  const sorted = [entry(2, '밥'), entry(0, '김치찌개'), entry(0, '밥'), entry(1, '쌀')].sort(
    compareEntries,
  );
  assert.deepEqual(
    sorted.map((item) => `${item.kind}:${item.name}`),
    ['0:밥', '0:김치찌개', '1:쌀', '2:밥'],
  );
});

test('datasets can be switched off one at a time and the version follows the included ones', () => {
  assert.deepEqual(
    selectDatasets('dish,raw').map((dataset) => dataset.id),
    ['dish', 'raw'],
  );
  assert.throws(() => selectDatasets('dish,supplements'), /Unknown nutrition dataset: supplements/);
  assert.equal(dataVersion(selectDatasets('raw')), 'kr-food-2026-03-03');
  assert.equal(dataVersion(DATASETS), 'kr-food-2026-12-01');
});

test('refining synthetic files counts kept, dropped, and in-file license terms per file', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nutrition-reference-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const rows = [
    HEADER,
    HEADER.map(
      (name) => ({ 식품코드: 'D-1', 식품명: '김치, "묵은지"', '에너지(kcal)': '30' })[name] ?? '',
    ),
    HEADER.map((name) => ({ 식품코드: 'D-2', 식품명: '맹물', '나트륨(mg)': '1' })[name] ?? ''),
  ];
  writeFileSync(join(directory, dish.files[0].name), `\ufeff${rows.map(csvLine).join('\r\n')}\r\n`);
  const { entries, report } = await refineDatasets(directory, [dish]);
  assert.deepEqual(
    entries.map((entry) => entry.name),
    ['김치, "묵은지"'],
  );
  assert.equal(report[0].sourceRows, 2);
  assert.equal(report[0].keptRows, 1);
  assert.deepEqual(report[0].dropped, { missing_energy_and_macronutrients: 1 });
  assert.equal(report[0].files[0].restrictionTermMatches, 0);
  assert.match(report[0].files[0].sha256, /^[0-9a-f]{64}$/);

  const parsed = [];
  for await (const item of readCsvRecords(join(directory, dish.files[0].name))) parsed.push(item);
  assert.equal(parsed[0]['식품코드'], 'D-1');
});
