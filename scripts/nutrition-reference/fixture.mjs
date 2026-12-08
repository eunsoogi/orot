import { compareEntries, refineRecord } from './refine.mjs';
import { DATASETS } from './sources.mjs';

/**
 * Invented foods for builds that must not download the public files, such as hosted CI app builds. The values
 * are made up and are only for builds that are never installed for people; a fixture database carries the
 * data version below, so it cannot be mistaken for the public data.
 */
export const FIXTURE_DATA_VERSION = 'synthetic-fixture';

const FOODS = [
  ['dish', 'FX-D1', '합성 김치찌개', '김치찌개', { '에너지(kcal)': '250', '나트륨(mg)': '' }],
  ['dish', 'FX-D2', '합성 비빔밥', '비빔밥', { '에너지(kcal)': '550', '단백질(g)': '0' }],
  ['raw', 'FX-R1', '합성 쌀', null, { '에너지(kcal)': '360' }],
  [
    'processed',
    'FX-P1',
    '합성 우유',
    '우유',
    { '에너지(kcal)': '65', 영양성분함량기준량: '100ml' },
  ],
];

export function fixtureEntries() {
  return FOODS.map(
    ([kind, code, name, representative, values]) =>
      refineRecord(
        {
          식품코드: code,
          식품명: name,
          대표식품명: representative ?? '',
          데이터생성일자: '2026-01-01',
          ...values,
        },
        DATASETS.find((dataset) => dataset.id === kind),
      ).entry,
  ).sort(compareEntries);
}
