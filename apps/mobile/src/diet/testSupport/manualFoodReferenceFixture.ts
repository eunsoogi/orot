import type { searchMealFoods } from '../mealFoodSearch';
import { openSynchronousSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { reuseStatements } from '../../../test-support/reusedSqliteStatements';
import { createNutritionReferenceSearch } from '../../nutritionReference/nutritionReferenceSearch';
import { withManualNutritionSimilarity } from '../../nutritionReference/manualNutritionReferenceSearch';
import type { NutritionReferenceSqlValue } from '../../nutritionReference/nutritionReferenceQuery';
import { foodSearchName } from '../../nutritionReference/foodSearchName';

// Exercise the real release database writer through a statically resolvable Jest import.
const { writeReferenceDatabase } =
  require('../../../../../scripts/nutrition-reference/database.mjs') as {
    writeReferenceDatabase(
      db: ReturnType<typeof openSynchronousSqliteTestDatabase>,
      records: readonly object[],
      options: { indexMode: string; metadata: { dataVersion: string } },
    ): void;
  };

// The three café identities are the verified K-FIND codes used in the exact-search fixture.
// Portions, values, and additional rows are synthetic controls, not product claims.
export const tall = 'D220-748000000-0448';
export const mega = 'D220-748080000-0047';
export const compose = 'D220-748080000-0002';
export function food(
  code: string,
  name: string,
  other: {
    company?: string;
    kind?: number;
    serving?: string;
    basis?: string;
    kcal?: number;
  } = {},
) {
  return {
    code,
    name,
    searchName: foodSearchName(name),
    kind: other.kind ?? 0,
    representative: null as string | null,
    representativeSearchName: null as string | null,
    category: null,
    manufacturer: other.company ?? null,
    source: 'synthetic-test',
    nutrientBasis: other.basis ?? '100g',
    servingReference: other.serving ?? '360g',
    foodWeight: null,
    nutrients: [other.kcal ?? null, ...Array.from({ length: 9 }, () => null)],
    createdOn: null,
  };
}

const label = '커피_카페 아메리카노 아이스(ICED)';
export async function manualFoodReferenceFixture(
  indexMode = 'trigram',
  additional: ReturnType<typeof food>[] = [],
) {
  const db = openSynchronousSqliteTestDatabase(':memory:');
  const prepare = reuseStatements(db);
  const execute = jest.fn(
    async (sql: string, parameters: NutritionReferenceSqlValue[] = []) => ({
      rows: prepare(sql).all(...parameters),
    }),
  );
  writeReferenceDatabase(
    db,
    [
      ...additional,
      food('generic', '아이스 아메리카노', { basis: '100ml' }),
      food(compose, label, { company: '컴포즈커피', basis: '100ml' }),
      food(mega, label, { company: '메가MGC커피', basis: '100ml' }),
      food(tall, label + ' (Tall)', {
        company: '스타벅스',
        serving: '360ml',
        basis: '100ml',
        kcal: 0,
      }),
      food('tall-equivalent', label + ' (Grande)', {
        company: '스타벅스',
        serving: '650ml',
        basis: '100ml',
      }),
      food('hot', '아메리카노', { company: '스타벅스' }),
      food('decaf', '디카페인 아메리카노 아이스', { company: '스타벅스' }),
      food('other-coffee', '아이스 에스프레소', { company: '스타벅스' }),
      food('soup', '김치찌개'),
      food('rice', '채소 비빔밥'),
      food('rice-sauce', '비빔밥 채소 소스', { kind: 2 }),
      food('latte', '라떼'),
      food('older-variant', '합성회사 콜라 라임 제로', {
        kind: 2,
        company: '합성회사',
      }),
      food('wrong-variant', '합성회사 콜라 레몬 제로', {
        kind: 2,
        company: '합성회사',
      }),
      food('same-variant-wrong-producer', '다른회사 콜라 라임 제로', {
        kind: 2,
        company: '다른회사',
      }),
      ...Array.from({ length: 70 }, (_, i) =>
        food('filler-' + i, '아이스 카페 메뉴 ' + i, {
          company: '다른회사' + i,
        }),
      ),
      ...Array.from({ length: 250 }, (_, i) =>
        food('crowded-' + i, '다른콜라 제로 라임 ' + i, {
          kind: 2,
          company: '다른회사',
        }),
      ),
      food('pepsi-250', '펩시 제로 라임 250ml', {
        kind: 2,
        company: '롯데칠성음료',
        basis: '100ml',
        serving: '250ml',
        kcal: 0,
      }),
      food('pepsi-500', '펩시 제로 라임 500ml', {
        kind: 2,
        company: '롯데칠성음료',
        basis: '100ml',
        serving: '500ml',
      }),
      food('pepsi-wrong-variant', '펩시 제로 레몬 250ml', {
        kind: 2,
        company: '롯데칠성음료',
        basis: '100ml',
        serving: '250ml',
      }),
    ],
    { indexMode, metadata: { dataVersion: 'test-public-v1' } },
  );
  const ref = await createNutritionReferenceSearch({ execute });
  const search = withManualNutritionSimilarity({ execute }, ref);
  const sources = {
    listCustomFoods: jest.fn(async () => []),
    openReference: async () => search,
  };
  return { db, execute, ref, search, sources };
}
export const codes = (results: Awaited<ReturnType<typeof searchMealFoods>>) =>
  results.flatMap(item => (item.kind === 'public' ? [item.food.code] : []));
