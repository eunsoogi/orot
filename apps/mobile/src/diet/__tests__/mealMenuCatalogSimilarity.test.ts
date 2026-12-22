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

test('resolver uses Food Search All order, falls back to similarity, and links without secondary vetoes', async () => {
  const search = jest.fn(async (query: string) => {
    if (query === '참치김밥')
      return [
        food('김밥', 'plain-roll'),
        food('김밥 (참치)', 'reordered-roll'),
      ];
    if (query === '샐러드')
      return [
        food('샐러드', 'brand', { manufacturer: '다른 업체' }),
        food('샐러드 (소스별도)', 'generic'),
      ];
    if (query === '오류메뉴') throw new Error('synthetic read error');
    return [];
  });
  const searchSimilar = jest.fn(async (query: string) =>
    query === '김빕' ? [food('김밥', 'one-jamo')] : [],
  );
  const resolve = createMealMenuCatalogResolver(async () => ({
    search,
    searchSimilar,
  }));
  const rows = await resolve(
    ['김빕', '참치김밥', '샐러드', '오류메뉴', '없는메뉴'],
    () => true,
  );
  expect([...rows.entries()].map(([key, item]) => [key, item.foodRef])).toEqual(
    [
      ['김빕', expect.objectContaining({ code: 'one-jamo' })],
      ['참치김밥', expect.objectContaining({ code: 'plain-roll' })],
      ['샐러드', expect.objectContaining({ code: 'brand' })],
    ],
  );
  expect(search).toHaveBeenCalledWith('참치김밥', { limit: 30 });
  expect(searchSimilar).toHaveBeenCalledWith('김빕', {
    kind: undefined,
    limit: 30,
    signal: undefined,
    keyword: [],
  });
});

test('canonical-only mode matches only an exact retrievable display name', async () => {
  const resolve = createMealMenuCatalogResolver(async () => ({
    search: async () => [food('참치김밥', 'other'), food('김밥', 'exact')],
  }));
  const rows = await resolve(['김밥', '없는이름'], () => true, {
    mode: 'canonical-only',
  });
  expect([...rows.keys()]).toEqual(['김밥']);
  expect(rows.get('김밥')?.foodRef).toMatchObject({ code: 'exact' });
});
