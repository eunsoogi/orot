import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const stale = '서울우유요구르트';
const verified = '빙그레 바나나맛 우유';
const literal = verified + ' 240g';
const staleRow = ['obsolete-model-yogurt', stale, 12, 9600] as const;
const product = (
  title: string,
  weight: string | null,
  serving: string,
  code = 'actual-printed-title',
) => [code, title, 9, 8700, 2, weight, serving, undefined, 8] as const;
const mismatch = product(literal, '200g', '200g');

function observeReads(
  fixture: Awaited<ReturnType<typeof printedMeal>>,
  atPrintedSearch?: (query: string) => void,
) {
  const opened = fixture.openReference.getMockImplementation()!;
  const all = jest.fn();
  const inspected = jest.fn();
  fixture.openReference.mockImplementation(async () => {
    const actual = await opened();
    return {
      ...actual,
      async search(...args: Parameters<typeof actual.search>) {
        const [query, options] = args;
        if (options?.kind === 'processed') {
          inspected(query);
          atPrintedSearch?.(query);
        } else if (!options?.kind) all(query);
        return actual.search(...args);
      },
    };
  });
  return { all, inspected };
}

describe.each(['registration', 'manual'] as const)('%s', trigger => {
  test.each([
    ['literal and metadata weight conflict', mismatch, 174, 200],
    [
      'serving cannot stand in for missing weight',
      product(verified, null, '240g'),
      208.8,
      240,
    ],
  ] as const)(
    'a complete owned retail title does not depend on physical SKU agreement: %s',
    async (_label, row, energyKcal, amount) => {
      const fixture = await printedMeal(trigger, {
        reply: stale,
        extraProducts: [staleRow, row],
        labels: async () => [literal],
      });
      try {
        const { all } = observeReads(fixture);
        await expect(fixture.run()).resolves.toMatchObject({
          outcomes: [{ status: 'found', added: 1, sentCount: 1 }],
        });
        const items = (await fixture.saved())!.meal.menuItems;
        expect(items).toMatchObject([
          {
            name: verified,
            nameSource: 'ai',
            foodRef: { code: row[0], kind: 'official_db' },
            nutritionSource: 'official_db',
            nutrientsPerServing: { energyKcal },
            servingAmount: amount,
            servingUnit: 'g',
            portion: 1,
          },
        ]);
        expect(items[0]?.enteredQuantity ?? null).toBeNull();
        expect(all.mock.calls).toEqual([[verified]]);
        expect(fixture.example).not.toHaveBeenCalled();
        expect(fixture.photo.requests).toHaveLength(1);
      } finally {
        fixture.close();
      }
    },
  );

  const controls = [
    'incomplete group',
    'other admitted photo',
    'multiple photos',
    'two named labels',
    'opposite marked labels',
    'without the visible maker',
    'not a different food form',
    'interrupted printed read',
    'truncated exact evidence',
  ] as const;

  test.each(controls)(
    'does not replace the current ordinary query with ambiguous evidence: %s',
    async control => {
      const rival = '빙그레 딸기맛 우유 240g';
      const plus = verified + ' A+C 240g';
      const minus = verified + ' A-C 240g';
      const known = '빙그레 사과 요구르트 240g';
      const lines =
        control === 'two named labels'
          ? [literal, rival]
          : control === 'opposite marked labels'
            ? [plus, minus]
            : control === 'without the visible maker'
              ? ['바나나맛 우유 240g']
              : control === 'not a different food form'
                ? [known]
                : [literal];
      const rows =
        control === 'two named labels'
          ? [mismatch, product(rival, '200g', '200g', 'rival')]
          : control === 'opposite marked labels'
            ? [product(plus, '200g', '200g')]
            : control === 'without the visible maker'
              ? [product('바나나맛 우유', '200g', '200g')]
              : control === 'not a different food form'
                ? [product(known, '200g', '200g')]
                : control === 'truncated exact evidence'
                  ? Array.from({ length: 31 }, (_, i) =>
                      product(literal, '200g', '200g', 'catalog-' + i),
                    )
                  : [mismatch];
      const fixture = await printedMeal(trigger, {
        reply: stale,
        extraProducts: [staleRow, ...rows],
        photos: control === 'multiple photos' ? 2 : 1,
        groups: async ids =>
          ids.map((photoId, i) => ({
            photoId:
              control === 'other admitted photo' ? 'not-admitted' : photoId,
            lines: i === 0 ? lines : [],
            complete: control !== 'incomplete group',
          })),
      });
      try {
        const { all, inspected } = observeReads(fixture, query => {
          if (control === 'interrupted printed read' && query === verified)
            throw new Error('synthetic current local catalog fault');
        });
        await fixture.run();
        expect((await fixture.saved())!.meal.menuItems).toMatchObject([
          { name: stale, foodRef: { code: staleRow[0] } },
        ]);
        expect(all.mock.calls).toEqual([[stale]]);
        if (
          control === 'truncated exact evidence' ||
          control === 'interrupted printed read'
        ) {
          expect(inspected).toHaveBeenCalledWith(verified);
        }
      } finally {
        fixture.close();
      }
    },
  );

  test('does not project a title or write a menu after owner retires during current proof', async () => {
    const fixture = await printedMeal(trigger, {
      reply: stale,
      extraProducts: [staleRow, mismatch],
      labels: async () => [literal],
    });
    try {
      const { all, inspected } = observeReads(fixture, query => {
        if (query === verified) fixture.retire();
      });
      await fixture.run();
      expect(inspected).toHaveBeenCalledWith(verified);
      expect(all).not.toHaveBeenCalled();
      expect((await fixture.saved())!.meal.menuItems).toEqual([]);
      expect(fixture.photo.requests).toHaveLength(1);
    } finally {
      fixture.close();
    }
  });
});
