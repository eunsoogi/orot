import { searchMealFoods } from '../mealFoodSearch';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const readMenuQuery = '오징어젓갈';
const existingAlias = '오징어젓';
const stronger = [
  'existing-squid-reference',
  '양념 오징어젓',
  null,
  6000,
  1,
  '150g',
  '25g',
] as const;
const literal = [
  'actual-literal-winner',
  '검증 오징어젓갈',
  null,
  5400,
  1,
  '150g',
  '25g',
] as const;
function search(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
  query: string,
) {
  return searchMealFoods(
    { listCustomFoods: async () => [], openReference: fixture.openReference },
    query,
    'all',
  );
}

describe.each(['registration', 'manual'] as const)(
  '%s existing lexical alias',
  trigger => {
    test('an empty real All query can use the existing equivalent spelling', async () => {
      const fixture = await printedMeal(trigger, {
        reply: readMenuQuery,
        extraProducts: [stronger],
      });
      try {
        await expect(search(fixture, readMenuQuery)).resolves.toEqual([]);
        await expect(search(fixture, existingAlias)).resolves.toMatchObject([
          { kind: 'public', food: { code: stronger[0] } },
        ]);
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: stronger[1],
            foodRef: { kind: 'official_db', code: stronger[0] },
            servingAmount: 100,
            servingUnit: 'g',
            nutrientsPerServing: { energyKcal: 60 },
          },
        ]);
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });

    test('an already returned candidate is not displaced by the alternate spelling', async () => {
      const fixture = await printedMeal(trigger, {
        reply: readMenuQuery,
        extraProducts: [stronger, literal],
      });
      try {
        expect((await search(fixture, readMenuQuery))[0]?.food).toMatchObject({
          code: literal[0],
        });
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            foodRef: { kind: 'official_db', code: literal[0] },
            nutrientsPerServing: { energyKcal: 54 },
          },
        ]);
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });

    test('no lexical correction strips a real qualifier and substitutes a generic dish', async () => {
      const observed = '트러플 오징어젓갈';
      const fixture = await printedMeal(trigger, {
        reply: observed,
        extraProducts: [stronger],
      });
      try {
        await expect(search(fixture, observed)).resolves.toEqual([]);
        await expect(search(fixture, '트러플오징어젓')).resolves.toEqual([]);
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: observed,
            foodRef: null,
            nutrientsPerServing: { energyKcal: null },
          },
        ]);
      } finally {
        fixture.close();
      }
    });
  },
);

describe.each(['registration', 'manual'] as const)(
  '%s explicit product sign on a known lexical alias',
  trigger => {
    test('does not flatten a literal plus into an unmarked general catalog query', async () => {
      const marked = readMenuQuery + '+';
      expect(parseMealMenuRecognitionReply(marked)).toMatchObject({
        names: [marked],
      });
      const fixture = await printedMeal(trigger, {
        reply: marked,
        extraProducts: [stronger],
      });
      try {
        await expect(search(fixture, marked)).resolves.toEqual([]);
        // A sign left in the string is not proof of a sign-preserving lookup:
        // the shared catalog index can return an unmarked row for this alias.
        await expect(
          search(fixture, existingAlias + '+'),
        ).resolves.toMatchObject([
          { kind: 'public', food: { code: stronger[0] } },
        ]);
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            name: marked,
            foodRef: null,
            nutrientsPerServing: { energyKcal: null },
          },
        ]);
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });
    test('does not veto the same actual marked raw winner that All already found', async () => {
      const marked = readMenuQuery + '+';
      const markedLiteral = [
        'marked-current-winner',
        '검증 ' + marked,
        null,
        9000,
        1,
      ] as const;
      const fixture = await printedMeal(trigger, {
        reply: marked,
        extraProducts: [stronger, markedLiteral],
      });
      try {
        expect((await search(fixture, marked))[0]?.food).toMatchObject({
          code: markedLiteral[0],
        });
        await fixture.run();
        expect((await fixture.saved())?.meal.menuItems).toMatchObject([
          {
            foodRef: { kind: 'official_db', code: markedLiteral[0] },
            nutrientsPerServing: { energyKcal: 90 },
          },
        ]);
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    });
  },
);
