import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';

const food = (
  name: string,
  code: string,
  extra: Record<string, unknown> = {},
) =>
  nutritionReferenceFoodFromRow(
    {
      code,
      name,
      kind: 0,
      tier: 2,
      nutrient_basis: '100g',
      energy_kcal: 10000,
      ...extra,
    },
    'kr-food-2099-01-01',
  );

test('a protected photo lookup chooses close Korean words, reordered terms and a genuine recipe variant', async () => {
  const search = jest.fn(async (query: string, options?: { kind?: string }) => {
    if (query === '김' && options?.kind === 'dish')
      return [food('김치', 'different-short'), food('김밥', 'one-jamo')];
    if (query === '참치김밥')
      return [
        food('김밥', 'plain-roll'),
        food('김밥 (참치)', 'reordered-roll'),
      ];
    if (query === '돼지고기 김치찌개')
      return [food('김치찌개 돼지고기', 'reordered')];
    if (query === '샐러드 치킨')
      return [food('치킨 샐러드', 'variant'), food('샐러드 드레싱', 'sauce')];
    if (query === '라떼')
      return [
        food('카페 라떼', 'generic-drink'),
        food('바닐라 라떼 시럽', 'only-syrup'),
      ];
    return [];
  });
  const resolve = createMealMenuCatalogResolver(async () => ({ search }));
  const rows = await resolve(
    [
      '김빕',
      '참치김밥',
      '돼지고기 김치찌개',
      '샐러드',
      '아이스 오트 바닐라 라떼',
    ],
    () => true,
    { 샐러드: '샐러드 치킨' },
  );
  expect([...rows.entries()].map(([key, item]) => [key, item.foodRef])).toEqual(
    [
      ['김빕', expect.objectContaining({ code: 'one-jamo' })],
      ['참치김밥', expect.objectContaining({ code: 'reordered-roll' })],
      ['돼지고기김치찌개', expect.objectContaining({ code: 'reordered' })],
      ['샐러드', expect.objectContaining({ code: 'variant' })],
      [
        '아이스오트바닐라라떼',
        expect.objectContaining({ code: 'generic-drink' }),
      ],
    ],
  );
});

test('closest generic food outranks an unknown manufacturer, and no unrelated candidate is linked', async () => {
  const resolve = createMealMenuCatalogResolver(async () => ({
    search: async query =>
      query === '샐러드'
        ? [
            food('샐러드', 'brand', { manufacturer: '다른 업체' }),
            food('샐러드 (소스별도)', 'generic'),
          ]
        : [
            food('양말쿠키', 'cookie'),
            food('모양 말차', 'accidental-span'),
            food('샐러드용 드레싱', 'dressing'),
          ],
  }));
  const rows = await resolve(['샐러드', '양말'], () => true);
  expect(rows.get('샐러드')?.foodRef).toMatchObject({ code: 'generic' });
  expect(rows.has('양말')).toBe(false);
});
