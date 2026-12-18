import { searchMealFoods } from '../mealFoodSearch';
import {
  codes,
  food,
  manualFoodReferenceFixture as fixture,
} from '../testSupport/manualFoodReferenceFixture';

const entries: ReturnType<typeof food>[] = [
  food('soup-home', '버섯국 가정식'),
  food('soup-mild', '버섯국 순한맛 250ml', { kind: 2 }),
  food('near-blue-berry', '푸른섬 딸기 요구르트', {
    kind: 2,
    company: '푸른섬',
  }),
  food('near-blue-mango', '푸른 들녘 망고 요구르트', {
    kind: 2,
    company: '푸른 들녘',
  }),
  food('opaque-orange-package', '산들샘 오렌지 주스', { kind: 2 }),
  food('near-lab', '스타벅스랍 아이스 아메리카노', {
    kind: 2,
    company: '스타벅스랍',
  }),
  food('bean-soup', '된장국 가정식'),
  food('rice-roll', '김밥'),
  food('veg-stew', '채소 김치찌개'),
];

test.each([
  ['버섯죽 가정식', 'dish'],
  ['가정식 버섯죽', 'dish'],
  ['버섯죽 순한맛', 'processed'],
  ['버섯죽 순한맛 250ml', 'processed'],
  ['푸른 샘 딸기 요구르트', 'processed'],
  ['푸른 샘 딸기 요구르트 250ml', 'processed'],
  ['푸른 들녁 망고 요구르트', 'processed'],
  ['산들섬 오렌지 주스', 'processed'],
  ['산들섬오렌지주스', 'processed'],
  ['스타벅스랩아이스아메리카노', 'processed'],
] as const)(
  'never substitutes a different preparation or retail label for %s',
  async (query, kind) => {
    const f = await fixture('trigram', entries);
    try {
      expect(codes(await searchMealFoods(f.sources, query, kind))).toEqual([]);
    } finally {
      f.db.close();
    }
  },
);

test('explicit exact makers and representative ingredient/preparation typos remain usable', async () => {
  const f = await fixture('trigram', entries);
  try {
    for (const [query, kind, expected] of [
      ['푸른 섬 딸기 요구르트', 'processed', 'near-blue-berry'],
      ['푸른 들녘 망고 요구르트', 'processed', 'near-blue-mango'],
      ['스타벅스랍아이스아메리카노', 'processed', 'near-lab'],
      ['산들샘 오렌지 주스', 'processed', 'opaque-orange-package'],
      ['된장굳 가정식', 'dish', 'bean-soup'],
      ['깁밥', 'dish', 'rice-roll'],
      ['채소 김찌찌개', 'dish', 'veg-stew'],
    ] as const) {
      expect(codes(await searchMealFoods(f.sources, query, kind))).toEqual([
        expected,
      ]);
    }
  } finally {
    f.db.close();
  }
});

test.each(['(주)푸른섬', '푸른섬 (주)', '(유)푸른섬'])(
  'known company decorations never authorize substituting %s',
  async company => {
    const f = await fixture('trigram', [
      food('verified-blue-island', '푸른섬 딸기 요구르트', {
        kind: 2,
        company,
      }),
    ]);
    try {
      expect(
        codes(
          await searchMealFoods(f.sources, '푸른샘 딸기 요구르트', 'processed'),
        ),
      ).toEqual([]);
      expect(
        codes(
          await searchMealFoods(f.sources, '푸른섬 딸기 요구르트', 'processed'),
        ),
      ).toEqual(['verified-blue-island']);
    } finally {
      f.db.close();
    }
  },
);

test('an unrelated manufacturer field does not verify a different retail label', async () => {
  const f = await fixture('trigram', [
    food('separate-retail-label', '산들샘 오렌지 주스', {
      kind: 2,
      company: '합성제조',
    }),
  ]);
  try {
    expect(
      codes(
        await searchMealFoods(f.sources, '산들섬 오렌지 주스', 'processed'),
      ),
    ).toEqual([]);
    expect(
      codes(
        await searchMealFoods(f.sources, '산들샘 오렌지 주스', 'processed'),
      ),
    ).toEqual(['separate-retail-label']);
  } finally {
    f.db.close();
  }
});
