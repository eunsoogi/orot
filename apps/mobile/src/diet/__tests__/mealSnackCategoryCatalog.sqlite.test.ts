import { readMeal } from '@orot/storage';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { manualMenuItem } from '../mealEdits';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';

async function independentPhotoWorkflow(args: {
  trigger: 'manual' | 'registration';
  reply: string;
  hasManual?: boolean;
  revokeDuringLookup?: boolean;
}) {
  const f = await lookupFixture();
  const ref = localPackagedFoodReference();
  try {
    const manual = {
      ...manualMenuItem('포테토칩 오리지널'),
      portion: 0.5,
      servingAmount: 27,
      servingUnit: 'g' as const,
    };
    const key = 'independent-meal';
    const deopt = { current: true };
    const photo = appleImageInputFixture({
      reply: async () => ({ text: args.reply }),
    });
    const raw = await ref.open();
    const searched: string[] = [];
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => photo.onDevice,
      setting: f.setting,
      consent: f.consent,
      store: f.store,
      photos: f.photoSource,
      resolveCatalog: createMealMenuCatalogResolver(async () => ({
        ...raw,
        search: async (query, options) => {
          searched.push(query);
          if (args.revokeDuringLookup) deopt.current = false;
          return raw.search(query, options);
        },
      })),
      fence: () => () => deopt.current,
      subscribeModel: () => () => {},
    });
    await f.addMeal(key, { photos: 1, menu: args.hasManual ? [manual] : [] });
    const ask = await ports.check('manual');
    if (ask.status !== 'consent_required')
      throw Error('outbound gate ' + ask.status);
    expect(photo.requests).toEqual([]);
    await expect(ports.agree(ask.input)).resolves.toBe(true);
    const gate = await ports.check(args.trigger);
    if (gate.status !== 'ready') throw Error(gate.status);
    const outcome = await ports.run({
      mealIds: [key],
      photoInput: gate.input,
      signal: new AbortController().signal,
    });
    expect(photo.requests).toHaveLength(1);
    expect(photo.requests[0]).toMatchObject({
      route: 'on-device',
      prompt: MEAL_MENU_RECOGNITION_PROMPT,
    });
    expect(photo.requests[0]!.prompt).not.toContain('independent-meal');
    expect(f.photoSource.cleanPhotos).toHaveBeenCalledTimes(1);
    const result = await readMeal(f.database, key);
    if (!result) throw Error('expected meal');
    const rows = result.meal.menuItems.map(
      ({
        name,
        nameSource,
        foodRef,
        nutrientsPerServing,
        portion,
        servingAmount,
        servingUnit,
      }) => ({
        name,
        nameSource,
        code: foodRef?.kind === 'official_db' ? foodRef.code : null,
        energy: nutrientsPerServing.energyKcal,
        portion,
        servingAmount,
        servingUnit,
      }),
    );
    return { outcome, rows, manual, result, searched };
  } finally {
    ref.close();
    f.close();
  }
}

test.each(['manual', 'registration'] as const)(
  'independent menu photo: %s resolves category-qualified package typo and preserves uncertain generic',
  async trigger => {
    const { outcome, rows } = await independentPhotoWorkflow({
      trigger,
      reply: '포테도치 감자칩 [상표=농심]\n새우깡\n감자칩',
    });
    expect(outcome).toMatchObject({
      status: 'finished',
      outcomes: [{ status: 'found', added: 3 }],
    });
    expect(rows).toMatchObject([
      {
        name: '포테토칩 오리지널',
        code: 'potato-original',
        energy: 150,
        servingAmount: 30,
        servingUnit: 'g',
        portion: 1,
      },
      { name: '새우깡', code: 'shrimp', energy: 148.5 },
      { name: '감자칩', code: null, energy: null },
    ]);
  },
);

test('independent menu photo: conflicting manufacturer and flavor remain unlinked after actual stored completion', async () => {
  const { rows } = await independentPhotoWorkflow({
    trigger: 'manual',
    reply:
      '포테도치 감자칩 [상표=다른회사]\n포테도치 조미새우맛 [상표=농심]\n새우깡',
  });
  expect(rows).toMatchObject([
    { name: '포테도치 감자칩', code: null, energy: null },
    { name: '포테도치 조미새우맛', code: null, energy: null },
    { name: '새우깡', code: 'shrimp' },
  ]);
});

test('independent menu photo: canonical same-food recognition must not append a typo beside an existing manual edit', async () => {
  const { result, manual, rows } = await independentPhotoWorkflow({
    trigger: 'manual',
    hasManual: true,
    reply: '포테도치 감자칩 [상표=농심]\n새우깡',
  });
  expect(result.meal.menuItems[0]).toEqual(manual);
  expect(rows).toMatchObject([
    {
      name: '포테토칩 오리지널',
      nameSource: 'manual',
      code: null,
      servingAmount: 27,
      portion: 0.5,
    },
    { name: '새우깡', nameSource: 'ai', code: 'shrimp' },
  ]);
});

test('independent menu photo: selection fence retiring during local catalog read prevents all AI persistence', async () => {
  const { outcome, result, manual } = await independentPhotoWorkflow({
    trigger: 'manual',
    hasManual: true,
    revokeDuringLookup: true,
    reply: '포테도치 감자칩 [상표=농심]\n새우깡',
  });
  expect(outcome).toMatchObject({ status: 'skipped', outcomes: [] });
  expect(result.menuRecognition).toBeNull();
  expect(result.meal.menuItems).toEqual([manual]);
});

test.each([
  ['새우깡 새우과자 [상표=농심]', '새우깡', 'shrimp'],
  ['새우깡 매운맛 [상표=농심]', '매운새우깡', 'shrimp-spicy'],
  ['포테도치 스위트콘맛 [상표=농심]', '포테토칩 스위트콘맛', 'wrong-flavor'],
  ['포테도치 감자칩 (트러플맛) [상표=농심]', '포테도치 감자칩', null],
  ['포테도치 감자칩 트러플맛 [상표=농심]', '포테도치 감자칩 트러플맛', null],
  ['포테도치 감자칩 (트러플-맛) [상표=농심]', '포테도치 감자칩', null],
  [
    '포테도치 감자칩 (스위트콘맛) [상표=농심]',
    '포테토칩 스위트콘맛',
    'wrong-flavor',
  ],
  [
    '포테도치 감자칩 (오리지널) [상표=농심]',
    '포테토칩 오리지널',
    'potato-original',
  ],
  [
    '포테도치 감자칩 (감자칩) [상표=농심]',
    '포테토칩 오리지널',
    'potato-original',
  ],
  ['포테도치 감자칩 (30g) [상표=농심]', '포테토칩 오리지널', 'potato-original'],
  [
    '포테도치 감자칩 (트러플맛) [상표=농심]\n포테도치 감자칩 [상표=농심]',
    '포테도치 감자칩',
    null,
  ],
  [
    '포테도치 감자칩 [상표=농심]\n포테도치 감자칩 (트러플맛)',
    '포테도치 감자칩',
    null,
  ],
  [
    '포테도치 감자칩 (스위트콘맛) [상표=농심]\n포테도치 감자칩 (오리지널) [상표=농심]\n포테도치 감자칩 [상표=농심]',
    '포테도치 감자칩',
    null,
  ],
  [
    '포테도치 감자칩 [상표=농심]\n포테도치 감자칩 [상표=다른회사]\n포테도치 감자칩 [상표=농심]',
    '포테도치 감자칩',
    null,
  ],
] as const)(
  'independent menu photo: %s keeps actual variants distinct from standalone category words',
  async (reply, name, code) => {
    const { rows } = await independentPhotoWorkflow({
      trigger: 'manual',
      reply,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name, code });
  },
);
