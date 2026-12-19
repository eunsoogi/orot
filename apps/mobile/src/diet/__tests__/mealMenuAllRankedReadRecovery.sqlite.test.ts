import { emptyMealNutrients } from '@orot/domain';
import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const query = '참깨 새우 현미볶음밥';
const weak = [
  'weak-local-match',
  '매콤 참깨 새우 현미볶음밥 토핑',
  null,
  6100,
  1,
] as const;
const strong = [
  'best-local-match',
  '새우 참깨 현미볶음밥',
  null,
  9500,
  1,
] as const;
const unrelated = ['exact-side', '양배추 구이', null, 4000, 1] as const;
const busy =
  '[op-sqlite] SQLite error code: 5, description: database is locked';
const all = (fixture: Awaited<ReturnType<typeof printedMeal>>, name: string) =>
  searchMealFoods(
    { listCustomFoods: async () => [], openReference: fixture.openReference },
    name,
    'all',
  );

describe.each(['registration', 'manual'] as const)(
  '%s ranking after a local similarity read',
  trigger => {
    test.each([
      ['readable', 1, true],
      ['busy then readable', 2, true],
      ['busy twice', 2, false],
      ['other failure', 1, false],
      ['owner retires at the transient fault', 1, false],
      ['signal aborts at the transient fault', 1, false],
    ] as const)(
      'keeps exact current All evidence and leaves no partial winner: %s',
      async (outcome, attempts, linked) => {
        const existing = {
          ...manualMenuItem('직접 기록한 합성 반찬'),
          enteredQuantity: { value: 77, unit: 'g' as const },
          portion: 0.7,
        };
        const fixture = await printedMeal(trigger, {
          reply: [query, unrelated[1]].join('\n'),
          extraProducts: [weak, strong, unrelated],
          menu: [existing],
        });
        try {
          const manual = await all(fixture, query);
          expect(
            manual.slice(0, 2).map(({ food }) => 'code' in food && food.code),
          ).toEqual([strong[0], weak[0]]);
          const open = fixture.openReference.getMockImplementation()!;
          const controller = new AbortController();
          let keywordReads = 0;
          let similarityReads = 0;
          fixture.openReference.mockImplementation(async () => {
            const database = await open();
            return {
              ...database,
              search(name, options) {
                if (name === query && !options?.kind) keywordReads++;
                return database.search(name, options);
              },
              async searchSimilar(name, options) {
                if (name === query) {
                  similarityReads++;
                  if (outcome === 'owner retires at the transient fault') {
                    fixture.retire();
                    throw new Error(busy);
                  }
                  if (outcome === 'signal aborts at the transient fault') {
                    controller.abort();
                    throw new Error(busy);
                  }
                  if (outcome === 'other failure')
                    throw new Error('synthetic malformed local reference row');
                  if (
                    outcome === 'busy twice' ||
                    (outcome === 'busy then readable' && similarityReads === 1)
                  )
                    throw new Error(busy);
                }
                return database.searchSimilar?.(name, options) ?? [];
              },
            };
          });
          await fixture.run(controller.signal);
          expect(keywordReads).toBe(attempts);
          expect(similarityReads).toBe(attempts);
          const items = (await fixture.saved())!.meal.menuItems;
          expect(items[0]).toEqual(existing);
          if (outcome.startsWith('owner') || outcome.startsWith('signal')) {
            expect(items).toEqual([existing]);
          } else {
            expect(items?.[2]?.foodRef).toMatchObject({
              kind: 'official_db',
              code: unrelated[0],
            });
            expect(items[1]).not.toHaveProperty('enteredQuantity');
            if (linked) {
              expect(items[1]).toMatchObject({
                foodRef: { kind: 'official_db', code: strong[0] },
                servingAmount: 100,
                servingUnit: 'g',
                nutrientsPerServing: { energyKcal: 95 },
                portion: 1,
              });
            } else {
              expect(items[1]).toMatchObject({
                name: query,
                foodRef: null,
                nutrientsPerServing: emptyMealNutrients(),
              });
              // Only automatic persistence requires a complete rank. Manual
              // search can still display the already read keyword result.
              const partial = await all(fixture, query);
              expect(
                partial.map(({ food }) => 'code' in food && food.code),
              ).toEqual([weak[0]]);
            }
          }
        } finally {
          fixture.close();
        }
      },
    );
  },
);
