import { manualMenuItem } from '../mealEdits';
import { searchMealFoods } from '../mealFoodSearch';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const stale = '서울우유요구르트';
const verified = '빙그레 바나나맛우유';
const printedRows = [
  ['old-model-yogurt', stale, 10, 13000],
  ['verified-milk', verified, 9, 7200],
] as const;

const yogurt = '요구르트';
const jelly = '요구르트맛 젤리';
const jellies = [
  ['only-all-carrier', jelly, null, 38000, 2, '120g', '30g', 7],
] as const;
const normalize = (text: string) => text.replace(/\s/gu, '');
const routes = ['registration', 'manual'] as const;

describe.each(routes)('%s verified label using shared All search', trigger => {
  test.each(['unavailable', 'no-match', 'retired'] as const)(
    'uses the existing original query only after a true corrected no-match: %s',
    async status => {
      const fixture = await printedMeal(trigger, {
        reply: stale,
        labels: async () => [verified],
        extraProducts: printedRows,
      });
      try {
        const open = fixture.openReference.getMockImplementation()!;
        const unrestricted: string[] = [];
        const proof: string[] = [];
        fixture.openReference.mockImplementation(async () => {
          const db = await open();
          return {
            ...db,
            async search(query, options) {
              if (options?.kind === 'processed') proof.push(query);
              if (!options?.kind) {
                unrestricted.push(query);
                if (normalize(query) === normalize(verified)) {
                  if (status === 'retired') fixture.retire();
                  if (status === 'no-match') return [];
                  throw Error('synthetic corrected All read unavailable');
                }
              }
              return db.search(query, options);
            },
            async searchSimilar(query, options) {
              if (
                normalize(query) === normalize(verified) &&
                status === 'no-match'
              )
                return [];
              return db.searchSimilar?.(query, options) ?? [];
            },
          };
        });
        await fixture.run();
        expect(proof.length).toBeGreaterThan(0);
        expect(unrestricted.map(normalize)).toEqual(
          (status === 'no-match' ? [verified, stale] : [verified]).map(
            normalize,
          ),
        );
        const items = (await fixture.saved())?.meal.menuItems;
        if (status === 'retired') expect(items).toEqual([]);
        else if (status === 'no-match') {
          expect(items).toMatchObject([
            {
              name: stale,
              foodRef: { kind: 'official_db', code: printedRows[0][0] },
              nutrientsPerServing: { energyKcal: 39 },
            },
          ]);
        } else {
          expect(items).toMatchObject([
            {
              name: verified,
              foodRef: null,
              nutrientsPerServing: { energyKcal: null },
            },
          ]);
        }
        expect(fixture.photo.requests).toHaveLength(1);
        expect(fixture.example).not.toHaveBeenCalled();
        if (status === 'unavailable') {
          expect(items?.[0]).not.toHaveProperty('enteredQuantity');
          fixture.openReference.mockImplementation(open);
          await fixture.run();
          expect((await fixture.saved())?.meal.menuItems).toMatchObject([
            {
              name: verified,
              foodRef: { kind: 'official_db', code: printedRows[1][0] },
              nutrientsPerServing: { energyKcal: 21.6 },
            },
          ]);
          expect(fixture.photo.requests).toHaveLength(2);
          expect(fixture.example).not.toHaveBeenCalled();
        }
      } finally {
        fixture.close();
      }
    },
  );

  test('a genuine verified available title still wins over the raw wrong product', async () => {
    const fixture = await printedMeal(trigger, {
      reply: stale,
      labels: async () => [verified],
      extraProducts: printedRows,
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: verified,
          foodRef: { kind: 'official_db', code: printedRows[1][0] },
          nutrientsPerServing: { energyKcal: 21.6 },
        },
      ]);
      expect(fixture.photo.requests).toHaveLength(1);
    } finally {
      fixture.close();
    }
  });
});

describe.each(routes)('%s observed food form display', trigger => {
  test.each([yogurt, jelly] as const)(
    'keeps the observed %s title and attaches the actual All reference',
    async reply => {
      const fixture = await printedMeal(trigger, {
        reply,
        extraProducts: jellies,
      });
      try {
        const choices = await searchMealFoods(
          {
            listCustomFoods: async () => [],
            openReference: fixture.openReference,
          },
          reply,
          'all',
        );
        expect(choices[0]).toMatchObject({
          kind: 'public',
          food: { code: jellies[0][0] },
        });
        if (reply === yogurt) expect(choices).toHaveLength(1);
        await fixture.run();
        const items = (await fixture.saved())?.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: reply,
            foodRef: {
              kind: 'official_db',
              code: jellies[0][0],
              dataVersion: 'kr-food-2099-01-01',
            },
            servingAmount: 30,
            servingUnit: 'g',
            portion: 1,
            nutrientsPerServing: { energyKcal: 114, fiberG: null },
          },
        ]);
        expect(items?.[0]).not.toHaveProperty('enteredQuantity');
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    },
  );

  test('does not deduplicate against a manual previous row naming the alternate carrier', async () => {
    const previous = {
      ...manualMenuItem(jelly),
      enteredQuantity: { value: 76, unit: 'g' as const },
      portion: 0.5,
    };
    const fixture = await printedMeal(trigger, {
      reply: yogurt,
      menu: [previous],
      extraProducts: jellies,
    });
    try {
      await fixture.run();
      const rows = (await fixture.saved())?.meal.menuItems;
      expect(rows).toHaveLength(2);
      expect(rows?.[0]).toEqual(previous);
      expect(rows?.[1]).toMatchObject({
        name: yogurt,
        foodRef: { kind: 'official_db', code: jellies[0][0] },
        nutrientsPerServing: { energyKcal: 114 },
      });
      expect(rows?.[1]).not.toHaveProperty('catalogName');
      expect(fixture.photo.requests).toHaveLength(1);
    } finally {
      fixture.close();
    }
  });
  test('a parenthetical flavor does not advertise a different physical form', async () => {
    const labeled = '요구르트 (젤리맛)';
    const fixture = await printedMeal(trigger, {
      reply: yogurt,
      extraProducts: [
        ['literal-yogurt', labeled, null, 4000, 2, '120g', '30g', 7],
      ],
    });
    try {
      const offered = await searchMealFoods(
        {
          listCustomFoods: async () => [],
          openReference: fixture.openReference,
        },
        yogurt,
        'all',
      );
      expect(offered[0]?.food).toMatchObject({ code: 'literal-yogurt' });
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: labeled,
          foodRef: { kind: 'official_db', code: 'literal-yogurt' },
          nutrientsPerServing: { energyKcal: 12 },
        },
      ]);
    } finally {
      fixture.close();
    }
  });
});
