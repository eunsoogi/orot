import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { readMeal } from '@orot/storage';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { manualMenuItem } from '../mealEdits';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import { agreeToMealMenuAutoAnalysis } from '../mealMenuAutoAnalysisSetting';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

async function printedMeal(
  trigger: 'registration' | 'manual',
  options: {
    readonly reply?: string;
    readonly labels: () => Promise<readonly string[]>;
    readonly photos?: number;
    readonly menu?: ReturnType<typeof manualMenuItem>[];
  },
) {
  const meals = await lookupFixture();
  const reference = localPackagedFoodReference();
  const close = () => {
    meals.close();
    reference.close();
  };
  try {
    const added = await meals.addMeal('printed-package', options);
    const photo = appleImageInputFixture({
      reply: async () => ({ text: options.reply ?? '요구르트' }),
    });
    let current = true;
    const packageLabelLines = jest.fn(async (_ids: readonly string[]) =>
      options.labels(),
    );
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => photo.onDevice,
      setting: meals.setting,
      consent: meals.consent,
      store: meals.store,
      photos: { ...meals.photoSource, packageLabelLines },
      resolveCatalog: createMealMenuCatalogResolver(reference.open),
      fence: () => () => current,
      subscribeModel: () => () => undefined,
    });
    const input = await resolveFeaturePhotoInput(photo.onDevice);
    if (input.status !== 'supported') throw new Error(input.status);
    if (trigger === 'registration')
      await agreeToMealMenuAutoAnalysis({
        store: meals.setting,
        consent: meals.consent,
        target: recognitionTarget(input),
      });
    else await meals.consent.grant(recognitionTarget(input));
    const gate = await ports.check(trigger);
    if (gate.status !== 'ready') throw new Error(gate.status);
    return {
      close,
      added,
      photo,
      packageLabelLines,
      retire: () => {
        current = false;
      },
      run: (signal = new AbortController().signal) =>
        ports.run({
          mealIds: ['printed-package'],
          photoInput: gate.input,
          signal,
        }),
      saved: async () => readMeal(meals.database, 'printed-package'),
    };
  } catch (error) {
    close();
    throw error;
  }
}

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
      expect(fixture.packageLabelLines).toHaveBeenCalledWith(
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
    expect(fixture.packageLabelLines).not.toHaveBeenCalled();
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

test('explicit model product evidence retains its existing catalog path', async () => {
  const fixture = await printedMeal('manual', {
    reply: '푸른샘 딸기 제로 요구르트 [상표=푸른샘]',
    labels: async () => ['푸른샘 딸기 요구르트'],
  });
  try {
    await fixture.run();
    expect(fixture.packageLabelLines).not.toHaveBeenCalled();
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
