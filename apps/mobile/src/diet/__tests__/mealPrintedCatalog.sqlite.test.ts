import { manualMenuItem } from '../mealEdits';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

test.each(['registration', 'manual'] as const)(
  '%s persists the unique printed product alongside a recognized broad food',
  async trigger => {
    const fixture = await printedMeal(trigger, {
      photos: 4,
      labels: async () => [
        '푸른샘 딸기 요구르트',
        '직접 만든 건강한 한 끼',
        '100 mL',
      ],
    });
    try {
      await expect(fixture.run()).resolves.toMatchObject({
        outcomes: [{ status: 'found', added: 1, photoCount: 4, sentCount: 3 }],
      });
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: '푸른샘 딸기 요구르트',
          nameSource: 'ai',
          nutritionSource: 'official_db',
          foodRef: { code: 'blue-spring-original' },
          servingAmount: 30,
          servingUnit: 'g',
          portion: 1,
          nutrientsPerServing: { energyKcal: 27, sodiumMg: null },
        },
      ]);
      expect(fixture.packageLabelGroups).toHaveBeenCalledWith(
        fixture.added.photos.slice(0, 3).map(photo => photo.id),
      );
      expect(fixture.photo.requests).toHaveLength(1);
      expect(JSON.stringify(fixture.photo.requests[0])).not.toContain('푸른샘');
      await expect(fixture.run()).resolves.toMatchObject({
        outcomes: [{ status: 'found', added: 0 }],
      });
    } finally {
      fixture.close();
    }
  },
);

test.each([
  ['different brands', ['푸른샘 딸기 요구르트', '달빛뜰 딸기 요구르트']],
  [
    'a second uncatalogued label is ambiguous',
    ['푸른샘 딸기 요구르트', '신상품 살구 요구르트'],
  ],
  ['different variants', ['푸른샘 딸기 요구르트', '푸른샘 딸기 제로 요구르트']],
  ['separate lines do not establish a product', ['푸른샘', '딸기', '요구르트']],
  ['an unrelated package mentions the food', ['푸른샘 딸기 요구르트맛 젤리']],
  ['absolute label absence', []],
] as const)(
  'keeps an unconfirmed food without guessed nutrition: %s',
  async (_kind, lines) => {
    const fixture = await printedMeal('manual', { labels: async () => lines });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: '요구르트',
          foodRef: null,
          nutritionSource: null,
          nutrientsPerServing: { energyKcal: null },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test('a package cannot create a menu without a visual food result', async () => {
  const fixture = await printedMeal('manual', {
    reply: '없음',
    labels: async () => ['푸른샘 딸기 요구르트'],
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({
      outcomes: [{ status: 'not_found' }],
    });
    expect(fixture.packageLabelGroups).not.toHaveBeenCalled();
    expect((await fixture.saved())?.meal.menuItems).toEqual([]);
  } finally {
    fixture.close();
  }
});

test('same food and product cannot overwrite an existing manual menu', async () => {
  const manual = { ...manualMenuItem('요구르트'), portion: 0.5 };
  const fixture = await printedMeal('manual', {
    menu: [manual],
    labels: async () => ['푸른샘 딸기 요구르트'],
  });
  try {
    await expect(fixture.run()).resolves.toMatchObject({
      outcomes: [{ status: 'found', added: 0 }],
    });
    expect((await fixture.saved())?.meal.menuItems).toEqual([manual]);
  } finally {
    fixture.close();
  }
});

test('a matching explicit model variant retains its qualified catalog path', async () => {
  const fixture = await printedMeal('manual', {
    reply: '푸른샘 딸기 제로 요구르트 [상표=푸른샘]',
    labels: async () => ['푸른샘 딸기 제로 요구르트'],
  });
  try {
    await fixture.run();
    expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      {
        name: '푸른샘 딸기 제로 요구르트',
        foodRef: { code: 'blue-spring-zero' },
      },
    ]);
  } finally {
    fixture.close();
  }
});

test.each(['cancel', 'model-change'] as const)(
  'retiring a run during local labels discards catalog writes: %s',
  async retire => {
    let begin!: () => void;
    let complete!: (lines: readonly string[]) => void;
    const entered = new Promise<void>(resolve => {
      begin = resolve;
    });
    const pending = new Promise<readonly string[]>(resolve => {
      complete = resolve;
    });
    const fixture = await printedMeal('manual', {
      labels: () => {
        begin();
        return pending;
      },
    });
    const controller = new AbortController();
    const outcome = fixture.run(controller.signal);
    try {
      expect(
        await Promise.race([
          entered.then(() => 'labels'),
          outcome.then(() => 'closed'),
        ]),
      ).toBe('labels');
      if (retire === 'cancel') controller.abort();
      else fixture.retire();
      complete(['푸른샘 딸기 요구르트']);
      await expect(outcome).resolves.toEqual({
        status: 'skipped',
        outcomes: [],
      });
      const saved = await fixture.saved();
      expect(saved?.meal.menuItems).toEqual([]);
      expect(saved?.menuRecognition).toBeNull();
      expect(fixture.photo.requests).toHaveLength(1);
    } finally {
      complete([]);
      fixture.close();
    }
  },
);
