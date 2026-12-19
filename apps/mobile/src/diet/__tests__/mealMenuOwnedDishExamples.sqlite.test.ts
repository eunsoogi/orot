import '../testSupport/mockMealPhotoNative';
import { mealFoodSnapshot } from '../mealFoodSnapshot';
import { mealPhotoNative } from '../mealPhotoNative';
import { fakeNative } from '../testSupport/dietTestSupport';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

describe.each(['registration', 'manual'] as const)(
  '%s: current owned visual examples with a bounded SQLite catalog',
  trigger => {
    test.each([
      ['matching dish in first order', false, false],
      ['matching dish in reverse order', true, false],
      ['equal packaged title keeps first catalog row', false, true],
      ['equal packaged title follows reversed catalog order', true, true],
    ] as const)('%s', async (_, reverse, packaged) => {
      const chosen = [
        'approved-sqlite',
        packaged ? '검증포장김밥' : '계란김밥류',
        null,
        8300,
        packaged ? 2 : 0,
        null,
        '100g',
      ] as const;
      const competing = [
        'other-sqlite',
        packaged ? '검증포장김밥' : '참치김밥류',
        null,
        10400,
        packaged ? 2 : 0,
        null,
        '100g',
      ] as const;
      const fixture = await printedMeal(trigger, {
        reply: packaged ? '검증포장김밥' : '김밥류',
        extraProducts: reverse ? [competing, chosen] : [chosen, competing],
      });
      try {
        const reference = await fixture.openReference();
        const publicFood = (await reference.search(chosen[1])).find(
          row => row.code === chosen[0],
        );
        if (!publicFood) throw Error('Missing synthetic approved catalog row');
        const meal = mealFoodSnapshot({ kind: 'public', food: publicFood });
        const first = await fixture.addMeal('approved-a', { menu: [meal] });
        const second = await fixture.addMeal('approved-b', { menu: [meal] });
        const match = jest.fn(async (_target: string, candidates: string[]) =>
          candidates.map(id => ({ id, distance: 0.1 })),
        );
        jest
          .mocked(mealPhotoNative)
          .mockReturnValue(
            fakeNative({ matchMealPhotoExamples: match }).native,
          );

        await fixture.run();
        expect(fixture.photo.requests).toHaveLength(1);
        const items = (await fixture.saved())!.meal.menuItems;
        if (packaged) {
          expect(match).not.toHaveBeenCalled();
          expect(fixture.example).not.toHaveBeenCalled();
          expect(items).toMatchObject([
            {
              name: chosen[1],
              foodRef: {
                kind: 'official_db',
                code: reverse ? competing[0] : chosen[0],
              },
              nutrientsPerServing: { energyKcal: reverse ? 104 : 83 },
            },
          ]);
        } else {
          expect(match).toHaveBeenCalledTimes(1);
          expect(match.mock.calls[0]?.[1]).toEqual(
            expect.arrayContaining([first.photos[0]!.id, second.photos[0]!.id]),
          );
          expect(items).toMatchObject([
            {
              name: chosen[1],
              foodRef: {
                code: chosen[0],
                dataVersion: publicFood.dataVersion,
              },
              nutrientsPerServing: { energyKcal: 83 },
              servingAmount: 100,
              servingUnit: 'g',
              portion: 1,
            },
          ]);
        }
      } finally {
        fixture.close();
      }
    });
  },
);
