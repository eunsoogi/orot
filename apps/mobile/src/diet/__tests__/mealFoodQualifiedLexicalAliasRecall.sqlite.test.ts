import { NUTRITION_REFERENCE_RESULT_LIMIT } from '../../nutritionReference/nutritionReferenceQuery';
import * as ranker from '../mealFoodProductSimilarity';
import { mealCatalogEmptyQuery } from '../mealMenuCatalogSearch';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';
import {
  printedMeal,
  searchPrintedFixtureFoods,
} from '../testSupport/printedMealCatalogFixture';

const observed = '트러플 오징어젓갈';
const wholeAlias = '트러플 오징어젓';
const published = 'kr-food-2099-01-01';
const reference = (code: string, name: string, kcal: number) =>
  [code, name, null, kcal, 1, '150g', '25g'] as const;
const officialAlias = reference('exact-qualified-alias', wholeAlias, 8100);
const generic = reference('unqualified-squid', '양념 오징어젓', 6000);
// The same whole term is present in every row, but the extra serial prefix
// makes every one a weaker identity. Before the alias, their SQLite IDs
// fill the FTS postings; 트러가 also sorts before the alias's 트러플.
const crowded = Array.from(
  { length: NUTRITION_REFERENCE_RESULT_LIMIT + 2 },
  (_, index) => {
    const serial = String(index).padStart(2, '0');
    return reference(
      'qualified-alias-rival-' + serial,
      '트러가' + serial + ' ' + observed,
      5400,
    );
  },
);

test.each(['registration', 'manual'] as const)(
  '%s All discovers the complete known spelling beyond full weak postings',
  async trigger => {
    expect(parseMealMenuRecognitionReply(observed)).toMatchObject({
      names: [observed],
    });
    expect(mealCatalogEmptyQuery(observed + '+')).toBeUndefined();
    const fixture = await printedMeal(trigger, {
      reply: observed,
      extraProducts: [...crowded, generic, officialAlias],
    });
    const rank = jest.spyOn(ranker, 'rankMealFoods');
    try {
      const catalog = await fixture.openReference();
      const keyword = await catalog.search(observed);
      expect(keyword.map(food => food.code)).toEqual(
        crowded.slice(0, NUTRITION_REFERENCE_RESULT_LIMIT).map(row => row[0]),
      );
      const [alternate] = await catalog.search(wholeAlias);
      if (!keyword[0] || !alternate)
        throw new Error(
          'Expected the bounded keyword postings and exact alternate',
        );
      expect(alternate).toMatchObject({
        code: officialAlias[0],
        name: wholeAlias,
        kind: 'raw',
        manufacturer: null,
        match: 'exact',
        dataVersion: published,
        nutrientBasis: '100g',
        servingReference: '25g',
        foodWeight: '150g',
        nutrients: { energyKcal: 81, fiberG: null },
      });
      const scoreObserved = ranker.mealFoodProductScorer(observed);
      expect(scoreObserved(keyword[0])).toBe(747);
      expect(scoreObserved(alternate)).toBe(10_000);

      const offers = await searchPrintedFixtureFoods(fixture, observed);
      // Keep genuinely related weaker All rows; no discovery-time veto.
      expect(offers).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'public',
            food: expect.objectContaining({ code: crowded[0]![0] }),
          }),
        ]),
      );
      rank.mockClear();
      await expect(fixture.run()).resolves.toMatchObject({
        outcomes: [{ status: 'found', added: 1 }],
      });
      expect(rank).toHaveBeenCalledTimes(1);
      expect(rank.mock.calls[0]?.[0]).toBe(observed);
      expect(fixture.photo.requests).toHaveLength(1);
      const [item, ...unexpected] =
        (await fixture.saved())?.meal.menuItems ?? [];
      expect(unexpected).toEqual([]);
      expect(item?.name).toContain('트러플');
      expect(item?.enteredQuantity).toBeUndefined();

      expect({ first: offers[0], item }).toMatchObject({
        first: { kind: 'public', food: { code: officialAlias[0] } },
        item: {
          foodRef: {
            kind: 'official_db',
            code: officialAlias[0],
            dataVersion: published,
          },
          servingAmount: 100,
          servingUnit: 'g',
          portion: 1,
          nutrientsPerServing: { energyKcal: 81, fiberG: null },
        },
      });
    } finally {
      rank.mockRestore();
      fixture.close();
    }
  },
);
