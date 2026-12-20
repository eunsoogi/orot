import { searchMealFoods } from '../mealFoodSearch';
import {
  codes,
  food,
  manualFoodReferenceFixture as fixture,
} from '../testSupport/manualFoodReferenceFixture';

test('a verified contract manufacturer is not verification of an independent retail label', async () => {
  const f = await fixture('trigram', [
    food('contract-orange', '산들샘 오렌지 주스', {
      kind: 2,
      company: '합성제조',
    }),
    food('stated-maker', '합성제조 산들샘 사과 주스', {
      kind: 2,
      company: '합성제조',
    }),
  ]);
  try {
    for (const query of [
      '합성제조 산들섬 오렌지 주스',
      '산들섬 오렌지 주스 합성제조',
      '합성제조 산들섬 사과 주스',
    ]) {
      expect(
        codes(await searchMealFoods(f.sources, query, 'processed')),
      ).toEqual([]);
    }
    expect(
      codes(
        await searchMealFoods(
          f.sources,
          '합성제조 산들샘 오렌지 주스',
          'processed',
        ),
      ),
    ).toEqual(['contract-orange']);
    expect(
      codes(
        await searchMealFoods(
          f.sources,
          '산들샘 사과 주스 합성제조',
          'processed',
        ),
      ),
    ).toEqual(['stated-maker']);
  } finally {
    f.db.close();
  }
});

test.each([
  ['버섯죽1인분', '버섯국1인분', '버섯굳1인분'],
  ['버섯죽1팩', '버섯국 1팩', '버섯굳1팩'],
  ['버섯죽1팩순한맛', '버섯국1팩순한맛', '버섯굳1팩순한맛'],
  ['버섯 죽 한그릇', '버섯 국 한그릇', '버섯 굳 한그릇'],
] as const)(
  'preserves preparation across portion labels: %s',
  async (wrong, actual, spelling) => {
    const f = await fixture('trigram', [
      food('stock-soup', actual, { kind: 2 }),
    ]);
    try {
      expect(
        codes(await searchMealFoods(f.sources, wrong, 'processed')),
      ).toEqual([]);
      expect(
        codes(await searchMealFoods(f.sources, spelling, 'processed')),
      ).toEqual(['stock-soup']);
    } finally {
      f.db.close();
    }
  },
);

test.each([
  ['blue', '블루베리 플레인 요구르트', '블루베리', '블루배리 플레인 요구르트'],
  ['almond', '아몬드 초콜릿 스낵', '아몬드', '아몬듸 초콜릿 스낵'],
] as const)(
  'uses the exact catalog representative to support the product typo %s',
  async (code, name, representative, input) => {
    const unrelated = food('unrelated-representative', name, { kind: 2 });
    const matched = food(code, name, { kind: 2 });
    const f = await fixture('trigram', [
      {
        ...unrelated,
        representative: '관련 없는 분류',
        representativeSearchName: '관련없는분류',
      },
      { ...matched, representative, representativeSearchName: representative },
    ]);
    try {
      expect(
        codes(await searchMealFoods(f.sources, input, 'processed')),
      ).toEqual([code]);
    } finally {
      f.db.close();
    }
  },
);
