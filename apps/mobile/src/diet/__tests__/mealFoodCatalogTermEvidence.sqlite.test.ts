import { searchMealFoods } from '../mealFoodSearch';
import {
  codes,
  food,
  manualFoodReferenceFixture as fixture,
  tall,
} from '../testSupport/manualFoodReferenceFixture';

test.each(['trigram', 'bigram'])(
  'a verified named maker and complete cold coffee phrase outrank shorter alternatives in %s',
  async mode => {
    const f = await fixture(mode);
    try {
      for (const query of [
        'Starbucks 아이스 아메리카누',
        '스타벅스 아이스 아메리카누',
        'Starbucks 아이스 아메리카노',
      ]) {
        const named = await searchMealFoods(f.sources, query, 'all');
        expect(codes(named).slice(0, 2)).toEqual([tall, 'tall-equivalent']);
        expect(codes(named)).toContain('generic');
        expect(named[0]).toMatchObject({
          kind: 'public',
          food: {
            manufacturer: '스타벅스',
            dataVersion: 'test-public-v1',
            servingReference: '360ml',
            nutrients: { energyKcal: 0, sodiumMg: null },
          },
        });
      }
      const generic = await searchMealFoods(
        f.sources,
        '아이스 아메리카노',
        'all',
      );
      expect(codes(generic)[0]).toBe('generic');
    } finally {
      f.db.close();
    }
  },
);

test.each(['trigram', 'bigram'])(
  'a documented prepared family ranks ahead of an unverified similar title in %s',
  async mode => {
    const knownFamily = '된장국';
    const documented = (
      code: string,
      label: string,
      representative = knownFamily,
    ) => ({
      ...food(code, label, { kcal: 0 }),
      representative,
      representativeSearchName: representative,
    });
    const f = await fixture(mode, [
      documented('mallow', '된장국_아욱'),
      documented('tofu', '된장국 (두부)'),
      documented('unverified-rep', '된장국_무', '무국'),
      documented('powder', '된장국_분말'),
    ]);
    try {
      const family = await searchMealFoods(f.sources, '된장굳', 'all');
      expect(codes(family).slice(0, 2)).toEqual(['mallow', 'tofu']);
      expect(codes(family)).toEqual(
        expect.arrayContaining(['unverified-rep', 'powder']),
      );
      expect(
        codes(await searchMealFoods(f.sources, '된장굳 두부', 'all'))[0],
      ).toBe('tofu');
    } finally {
      f.db.close();
    }
  },
);
