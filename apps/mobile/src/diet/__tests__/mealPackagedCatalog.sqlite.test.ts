import { readMeal } from '@orot/storage';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createNutritionReferenceSearch } from '../../nutritionReference/nutritionReferenceSearch';
import type { NutritionReferenceSqlValue } from '../../nutritionReference/nutritionReferenceQuery';
import { foodSearchName } from '../../nutritionReference/foodSearchName';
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

function localReference(spicyName = '매운새우깡') {
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => {
      exec(sql: string): void;
      close(): void;
      prepare(sql: string): {
        all(
          ...parameters: NutritionReferenceSqlValue[]
        ): Record<string, unknown>[];
        run(...parameters: NutritionReferenceSqlValue[]): void;
      };
    };
  };
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE metadata(key TEXT, value TEXT);
    INSERT INTO metadata VALUES ('schemaVersion','1'),('dataVersion','kr-food-2099-01-01'),('indexMode','trigram');
    CREATE TABLE label(id INTEGER PRIMARY KEY, text TEXT, search_text TEXT);
    INSERT INTO label VALUES (1,'(주)농심','농심'),(2,'100g',''),(3,'합성회사','합성회사'),(4,'다른회사','다른회사');
    CREATE TABLE food(
      id INTEGER PRIMARY KEY, code TEXT, kind INTEGER, name TEXT, search_name TEXT,
      serving_reference TEXT, food_weight TEXT, energy_kcal INTEGER, carbohydrate_g INTEGER,
      protein_g INTEGER, fat_g INTEGER, sugars_g INTEGER, dietary_fiber_g INTEGER,
      sodium_mg INTEGER, cholesterol_mg INTEGER, saturated_fat_g INTEGER,
      trans_fat_g INTEGER, created_on INTEGER, representative_id INTEGER,
      category_id INTEGER, manufacturer_id INTEGER, source_id INTEGER, nutrient_basis_id INTEGER
    );
    CREATE VIRTUAL TABLE food_trigram USING fts5(search_name,content='',tokenize='trigram',detail=none,columnsize=0);
  `);
  const rows = [
    ['wrong-flavor', '포테토칩 스위트콘맛', 1, 60500],
    ['potato-original', '포테토칩 오리지널', 1, 50000],
    ['shrimp-spicy', spicyName, 1, 58000],
    ['shrimp', '새우깡', 1, 49500],
    ['corn-branded', '콘스낵', 3, 47000],
    ['other-processed', '별빛크런치', 3, 40000],
    ['divided-first', '달빛크런치', 3, 30000],
    ['divided-other', '달빛크런치', 4, 50000],
  ] as const;
  for (const [code, name, manufacturer, kcal] of rows) {
    db.prepare(
      `INSERT INTO food
      (code,kind,name,search_name,manufacturer_id,nutrient_basis_id,serving_reference,food_weight,energy_kcal)
      VALUES (?,2,?,?,?,2,'30g','125g',?)`,
    ).run(code, name, foodSearchName(name), manufacturer, kcal);
  }
  db.exec(
    'INSERT INTO food_trigram(rowid,search_name) SELECT id,search_name FROM food',
  );
  return {
    open: () =>
      createNutritionReferenceSearch({
        execute: async (sql, parameters = []) => ({
          rows: db.prepare(sql).all(...parameters),
        }),
      }),
    close: () => db.close(),
  };
}

test.each(['registration', 'manual'] as const)(
  '%s persists canonical food identity through actual local Food Search and stored meal completion',
  async trigger => {
    const meals = await lookupFixture();
    const reference = localReference();
    try {
      await meals.addMeal('fixture', { photos: 3 });
      const photo = appleImageInputFixture({
        reply: async () => ({
          text: '포테도치\n포테토칩\n새우깡\n콘스낵\n별빛크런치\n달빛크런치',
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
  const reference = localReference();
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
    const reference = localReference(canonical);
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
  const reference = localReference();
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
