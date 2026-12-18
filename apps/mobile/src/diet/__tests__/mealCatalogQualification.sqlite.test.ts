import { readMeal } from '@orot/storage';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

async function savedMenu(
  trigger: 'registration' | 'manual',
  reply: string,
  reference: ReturnType<typeof localPackagedFoodReference>,
  packageLabelLines?: () => Promise<readonly string[]>,
) {
  const mealId = 'qualified-label-photo';
  const meals = await lookupFixture();
  try {
    await meals.addMeal(mealId, { photos: 1 });
    const provider = appleImageInputFixture({
      reply: async () => ({ text: reply }),
    });
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => provider.onDevice,
      setting: meals.setting,
      consent: meals.consent,
      store: meals.store,
      photos: {
        ...meals.photoSource,
        packageLabelGroups: packageLabelLines
          ? async ids =>
              packageLabelGroupsFixture(ids, [await packageLabelLines()])
          : undefined,
      },
      resolveCatalog: createMealMenuCatalogResolver(reference.open),
      fence: () => () => true,
      subscribeModel: () => () => undefined,
    });
    const consent = await ports.check('manual');
    if (consent.status !== 'consent_required') throw Error(consent.status);
    expect(await ports.agree(consent.input)).toBe(true);
    const gate = await ports.check(trigger);
    if (gate.status !== 'ready') throw Error(gate.status);
    await expect(
      ports.run({
        mealIds: [mealId],
        photoInput: gate.input,
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 1 }] });
    expect(provider.requests).toHaveLength(1);
    const saved = await readMeal(meals.database, mealId);
    return saved?.meal.menuItems[0];
  } finally {
    meals.close();
    reference.close();
  }
}

test.each(['registration', 'manual'] as const)(
  '%s can find the tagged true producer past 30 same-name decoys',
  async trigger => {
    const reference = localPackagedFoodReference(
      '매운새우깡',
      Array.from({ length: 30 }, (_, id) => [
        'wrong-maker-' + id,
        '포테토칩 오리지널',
        3,
        30000,
      ]),
    );
    const plain = await (await reference.open()).search('포테토칩 오리지널');
    expect(plain).toHaveLength(30);
    expect(plain.every(food => food.manufacturer === '합성회사')).toBe(true);
    await expect(
      savedMenu(trigger, '포테도치 감자칩 [상표=농심]', reference),
    ).resolves.toMatchObject({
      name: '포테토칩 오리지널',
      foodRef: { kind: 'official_db', code: 'potato-original' },
      servingAmount: 30,
      servingUnit: 'g',
      portion: 1,
      nutrientsPerServing: { energyKcal: 150, sodiumMg: null },
    });
  },
);

test.each(['registration', 'manual'] as const)(
  '%s does not replace a recognized beverage with a differently prepared product',
  async trigger => {
    const reference = localPackagedFoodReference('매운새우깡', [
      ['ready-liquid', '커피', null, 1100, 0],
      ['unrelated-powder', '푸른샘 분말 커피', 5, 45000],
    ]);
    await expect(
      savedMenu(trigger, '커피', reference, async () => ['푸른샘 분말 커피']),
    ).resolves.toMatchObject({
      name: '커피',
      foodRef: { kind: 'official_db', code: 'ready-liquid' },
      nutrientsPerServing: { energyKcal: 3.3 },
    });
  },
);
