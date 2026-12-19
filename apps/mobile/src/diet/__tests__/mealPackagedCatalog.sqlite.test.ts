import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { readMeal } from '@orot/storage';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { productLabelHintSeparator } from '../mealMenuCatalogLabel';
import {
  menuNameKey,
  parseMealMenuRecognitionReply,
} from '../mealMenuRecognitionResponse';
import {
  checkMealMenuRecognition,
  recognitionTarget,
} from '../mealMenuRecognitionGate';
import { agreeToMealMenuAutoAnalysis } from '../mealMenuAutoAnalysisSetting';
import { runMealMenuRecognition } from '../mealMenuRecognition';
import {
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';

test.each([
  ['registration', '포테도치'],
  ['manual', '포테도치'],
  ['manual', '포테도치 [상표=포테도치]'],
  ['manual', '포테도치 (농심)'],
  ['manual', '포테도치 (감자칩)'],
] as const)(
  '%s persists canonical food identity for %s through local Food Search and stored completion',
  async (trigger, observed) => {
    const meals = await lookupFixture();
    const reference = localPackagedFoodReference();
    try {
      await meals.addMeal('fixture', { photos: 3 });
      const photo = appleImageInputFixture({
        reply: async () => ({
          text: [
            observed,
            ...(observed === '포테도치' ? ['포테토칩'] : []),
            '새우깡',
            '콘스낵',
            '별빛크런치',
            '달빛크런치',
          ].join('\n'),
        }),
      });
      const photoInput = await resolveFeaturePhotoInput(photo.onDevice);
      if (photoInput.status !== 'supported') throw new Error(photoInput.status);
      const target = recognitionTarget(photoInput);
      if (trigger === 'registration')
        await agreeToMealMenuAutoAnalysis({
          store: meals.setting,
          consent: meals.consent,
          target,
        });
      else await meals.consent.grant(target);
      const referenceSearch = await reference.open();
      expect(await referenceSearch.search('포테도치')).toEqual([]);
      expect(
        (await referenceSearch.search('포테토칩 오리지널')).map(x => x.code),
      ).toEqual(['potato-original']);
      expect(
        await referenceSearch.search('새우깡', { exactUnbranded: true }),
      ).toEqual([]);
      expect(
        await checkMealMenuRecognition({
          trigger,
          setting: meals.setting,
          consent: meals.consent,
          resolveSelected: async () => photo.onDevice,
        }),
      ).toMatchObject({ status: 'ready' });
      await expect(
        runMealMenuRecognition({
          mealIds: ['fixture'],
          photoInput,
          consent: meals.consent,
          store: meals.store,
          photos: meals.photoSource,
          resolveCatalog: createMealMenuCatalogResolver(reference.open),
          signal: new AbortController().signal,
          isCurrent: () => true,
          now: () => lookupNow,
        }),
      ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 5 }] });
      expect(photo.requests).toHaveLength(1);
      const saved = await readMeal(meals.database, 'fixture');
      expect(
        saved?.meal.menuItems.map(({ name, foodRef }) => [
          name,
          foodRef?.kind === 'official_db' ? foodRef.code : null,
        ]),
      ).toEqual([
        ['포테토칩 오리지널', 'potato-original'],
        ['새우깡', 'shrimp'],
        ['콘스낵', null],
        ['별빛크런치', 'other-processed'],
        ['달빛크런치', null],
      ]);
      // Same title/quantity and equal rank do not establish the manufacturer.
      // The two reference rows disagree on nutrition, so keep the item only.
      expect(
        saved?.meal.menuItems.find(item => item.name === '달빛크런치'),
      ).toMatchObject({
        foodRef: null,
        nutrientsPerServing: { energyKcal: null },
      });
      expect(saved?.meal.menuItems[0]).toMatchObject({
        nameSource: 'ai',
        nutritionSource: 'official_db',
        servingAmount: 30,
        servingUnit: 'g',
        portion: 1,
        nutrientsPerServing: { energyKcal: 150, sodiumMg: null },
      });
    } finally {
      meals.close();
      reference.close();
    }
  },
);

test('catalog evidence selects the stated flavor or manufacturer, never a similar substitute', async () => {
  const reference = localPackagedFoodReference();
  const resolve = createMealMenuCatalogResolver(reference.open);
  try {
    const linked = await resolve(
      [
        '포테도치 스위트콘맛',
        '포테도치 트러플맛',
        '매운새우깡',
        '현미새우깡',
        '콘스낵',
      ],
      () => true,
      { 콘스낵: ['콘스낵', '합성회사'].join(productLabelHintSeparator) },
    );
    expect(
      linked.get(menuNameKey('포테도치 스위트콘맛'))?.foodRef,
    ).toMatchObject({
      code: 'wrong-flavor',
    });
    expect(linked.has(menuNameKey('포테도치 트러플맛'))).toBe(false);
    expect(linked.has(menuNameKey('현미새우깡'))).toBe(false);
    expect(linked.get(menuNameKey('매운새우깡'))?.foodRef).toMatchObject({
      code: 'shrimp-spicy',
    });
    expect(linked.get(menuNameKey('콘스낵'))?.foodRef).toMatchObject({
      code: 'corn-branded',
    });
  } finally {
    reference.close();
  }
});

test.each([
  ['새우깡 매운맛', '매운새우깡'],
  ['새우깡 (매운맛)', '매운새우깡'],
  ['새우깡 (매운맛) [상표=농심]', '매운새우깡'],
  ['새우깡 매운맛', '새우깡매운맛'],
])(
  'an emitted %s label identifies the same catalog variant %s, not ordinary 새우깡',
  async (raw, canonical) => {
    const reference = localPackagedFoodReference(canonical);
    try {
      const parsed = parseMealMenuRecognitionReply(raw);
      if (parsed.status !== 'names') throw new Error(parsed.status);
      const matches = await createMealMenuCatalogResolver(reference.open)(
        parsed.names,
        () => true,
        parsed.catalogHints,
      );
      expect([...matches.values()]).toMatchObject([
        { name: canonical, foodRef: { code: 'shrimp-spicy' } },
      ]);
    } finally {
      reference.close();
    }
  },
);

test('an explicit original variant is not replaced by a weaker conflicting catalog hint', async () => {
  const reference = localPackagedFoodReference();
  const observed = '포테토칩 오리지널';
  try {
    const matches = await createMealMenuCatalogResolver(reference.open)(
      [observed],
      () => true,
      {
        [observed]: ['포테토칩 스위트콘맛', '농심'].join(
          productLabelHintSeparator,
        ),
      },
    );
    expect([...matches.values()]).toMatchObject([
      { name: observed, foodRef: { code: 'potato-original' } },
    ]);
  } finally {
    reference.close();
  }
});

test.each([
  '포테도치 [상표=다른회사]',
  '포테도치 [상표=새우깡]',
  '포테도치 (감자칩 트러플맛)',
  '포테도치 (농심 신맛)',
  '포테도치 (다른회사)',
] as const)(
  'keeps conflicting or incomplete package evidence unlinked: %s',
  async raw => {
    const reference = localPackagedFoodReference();
    try {
      const parsed = parseMealMenuRecognitionReply(raw);
      if (parsed.status !== 'names') throw new Error(parsed.status);
      const matches = await createMealMenuCatalogResolver(reference.open)(
        parsed.names,
        () => true,
        parsed.catalogHints,
      );
      expect(matches.size).toBe(0);
    } finally {
      reference.close();
    }
  },
);
