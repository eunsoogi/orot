import assert from 'node:assert/strict';
import test from 'node:test';
import { INDEX_MODES } from '../../nutrition-reference/database.mjs';
import { openNutritionSearchFixture } from './nutrition-reference-search-fixture.mjs';

const cafeName = '커피_아메리카노 아이스(ICED)';
const starbucks = 'D220-748000000-0448';
const mega = 'D220-748080000-0047';
const compose = 'D220-748080000-0002';

function dish(code, name, operator, fields = {}) {
  return [
    'dish',
    code,
    name,
    null,
    {
      업체명: operator,
      '에너지(kcal)': '3',
      ...fields,
    },
  ];
}

// Codes, product names, and café labels for the three requested options match
// the public source. Nutrient cells below are deliberately synthetic controls.
const rows = [
  dish(starbucks, '커피_카페 아메리카노 아이스(ICED) (Tall)', '스타벅스', {
    '탄수화물(g)': '0',
    '당류(g)': '',
    영양성분함량기준량: '100ml',
    '1인(회)분량 참고량': '355g',
    출처명: '합성 출처',
  }),
  dish(mega, cafeName, '메가MGC커피', { '1인(회)분량 참고량': '710ml' }),
  dish(compose, cafeName, '컴포즈커피', { '1인(회)분량 참고량': '591ml' }),
  dish('OTHER-SIZE', cafeName + ' (Grande)', '스타벅스', {
    '1인(회)분량 참고량': '473ml',
  }),
  dish('FLAVORED', '커피_바닐라 아메리카노 아이스', '스타벅스'),
  dish('HOT', '아메리카노', '스타벅스'),
  dish('OTHER', cafeName, '가나다카페'),
  ...Array.from({ length: 32 }, (_, i) => dish('OTHER-' + i, cafeName, '별도카페' + i)),
  [
    'processed',
    'BOTTLE',
    '아이스 아메리카노',
    null,
    {
      제조사명: '병음료회사',
      '에너지(kcal)': '3',
    },
  ],
];
const featured = [compose, mega, starbucks];

for (const mode of INDEX_MODES) {
  test(`${mode}: generic iced Americano includes the three official cafés on the first page`, async () => {
    const search = await openNutritionSearchFixture(mode, rows);
    for (const query of ['아이스 아메리카노', '아메리카노아이스', 'ＩＣＥＤ ＡＭＥＲＩＣＡＮＯ']) {
      const actual = await search.search(query, { limit: 3 });
      assert.deepEqual(
        actual.map((food) => food.code),
        featured,
      );
      assert.deepEqual(
        actual.map((food) => food.manufacturer),
        ['컴포즈커피', '메가MGC커피', '스타벅스'],
      );
      assert.deepEqual(
        actual.map((food) => food.servingReference),
        ['591ml', '710ml', '355g'],
      );
    }
    assert.deepEqual(
      (await search.search('아이스 아메리카노', { kind: 'processed' })).map((food) => food.code),
      ['BOTTLE'],
    );
  });

  test(`${mode}: a literal modifier still finds its original longer product name`, async () => {
    const search = await openNutritionSearchFixture(mode, [
      ...rows,
      [
        'processed',
        'UNSWEETENED',
        '아이스 아메리카노 무가당 500ml',
        null,
        {
          제조사명: '병음료회사',
          '에너지(kcal)': '1',
        },
      ],
    ]);
    assert.deepEqual(
      (await search.search('아이스 아메리카노 무가당')).map((food) => food.code),
      ['UNSWEETENED'],
    );
    assert.deepEqual(await search.search('아이스 아메리카노 다른수식어'), []);
  });

  test(`${mode}: exact source brand, separate servings, and truthful without a brand`, async () => {
    const search = await openNutritionSearchFixture(mode, [...rows, dish('GENERIC', cafeName, '')]);
    const first = await search.search('아이스 아메리카노', { limit: 4 });
    assert.deepEqual(
      first.map((food) => food.code),
      ['GENERIC', ...featured],
    );
    assert.equal(first[0].manufacturer, null);
    const brand = await search.search('Starbucks 아이스아메리카노');
    assert.deepEqual(
      brand.map((food) => [food.code, food.manufacturer]),
      [
        ['OTHER-SIZE', '스타벅스'],
        [starbucks, '스타벅스'],
        ['FLAVORED', '스타벅스'],
      ],
    );
    assert.deepEqual(
      brand.map((food) => food.servingReference),
      ['473ml', '355g', null],
    );
    assert.equal(brand[1].nutrientBasis, '100ml');
    assert.equal(brand[1].nutrients.carbohydrateG, 0);
    assert.equal(brand[1].nutrients.sugarsG, null);
    assert.equal(brand[1].sourceName, '합성 출처');
    assert.deepEqual(
      (await search.search('아이스 아메리카노 메가커피')).map((food) => food.code),
      [mega],
    );
    assert.deepEqual(
      (await search.search('가나다카페아이스아메리카노')).map((food) => food.code),
      ['OTHER'],
    );
    assert.deepEqual(await search.search('없는카페 아이스 아메리카노'), []);
  });
}
