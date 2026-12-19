import {
  markMealDeleted,
  moveMealPhoto,
  readMeal,
  removeMealPhoto,
  setMealMenuRecognition,
} from '@orot/storage';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { manualMenuItem } from '../mealEdits';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

type Edit =
  'remove-sent' | 'remove-unsent' | 'reorder' | 'delete-meal' | 'newer-run';
const later = '2099-08-01T00:00:00.000Z';

async function whileReadingPackage(
  trigger: 'manual' | 'registration',
  edit: Edit,
) {
  const meals = await lookupFixture();
  const reference = localPackagedFoodReference();
  let startedReading!: () => void;
  let finishReading!: (lines: readonly string[]) => void;
  const reading = new Promise<void>(resolve => {
    startedReading = resolve;
  });
  const lines = new Promise<readonly string[]>(resolve => {
    finishReading = resolve;
  });
  const manual = manualMenuItem('직접 기록한 식사');
  const mealId = 'updated-meal-while-reading';
  try {
    const created = await meals.addMeal(mealId, { photos: 4, menu: [manual] });
    const provider = appleImageInputFixture({
      reply: async () => ({ text: '요구르트' }),
    });
    const ports = createDietMenuAnalysisPorts({
      resolveSelected: async () => provider.onDevice,
      setting: meals.setting,
      consent: meals.consent,
      store: meals.store,
      photos: {
        ...meals.photoSource,
        packageLabelGroups: async ids => {
          expect(ids).toEqual(
            created.photos.slice(0, 3).map(photo => photo.id),
          );
          startedReading();
          return packageLabelGroupsFixture(ids, [await lines]);
        },
      },
      resolveCatalog: createMealMenuCatalogResolver(reference.open),
      fence: () => () => true,
      subscribeModel: () => () => undefined,
    });
    const ask = await ports.check('manual');
    if (ask.status !== 'consent_required') throw Error(ask.status);
    await expect(ports.agree(ask.input)).resolves.toBe(true);
    const gate = await ports.check(trigger);
    if (gate.status !== 'ready') throw Error(gate.status);
    const result = ports.run({
      mealIds: [mealId],
      photoInput: gate.input,
      signal: new AbortController().signal,
    });
    await expect(
      Promise.race([
        reading.then(() => 'reading'),
        result.then(() => 'finished'),
      ]),
    ).resolves.toBe('reading');
    if (edit === 'reorder')
      await moveMealPhoto(meals.database, mealId, created.photos[0]!.id, 3);
    else if (edit === 'delete-meal')
      await markMealDeleted(meals.database, mealId, later);
    else if (edit === 'newer-run')
      await setMealMenuRecognition(meals.database, mealId, {
        status: 'running',
        startedAt: later,
      });
    else
      await removeMealPhoto(
        meals.database,
        mealId,
        created.photos[edit === 'remove-sent' ? 0 : 3]!.id,
      );
    finishReading(['푸른샘 딸기 요구르트']);
    const run = await result;
    const saved = await readMeal(meals.database, mealId, {
      includePendingDeletion: true,
    });
    return { run, saved, manual, created, requests: provider.requests };
  } finally {
    finishReading([]);
    meals.close();
    reference.close();
  }
}

test.each(['registration', 'manual'] as const)(
  '%s leaves the user edit and retires menu recognition if a sent photo is removed during OCR',
  async trigger => {
    const { run, saved, manual, created, requests } = await whileReadingPackage(
      trigger,
      'remove-sent',
    );
    expect(requests).toHaveLength(1);
    expect(saved?.photos.map(photo => photo.id)).not.toContain(
      created.photos[0]!.id,
    );
    expect(saved?.meal.menuItems).toEqual([manual]);
    expect(saved?.menuRecognition).toBeNull();
    expect(run).toEqual({ status: 'skipped', outcomes: [] });
  },
);

test.each(['remove-unsent', 'reorder'] as const)(
  'editing photo membership does not block valid receipt when sent pixels are still owned: %s',
  async edit => {
    const { run, saved, manual, requests } = await whileReadingPackage(
      'manual',
      edit,
    );
    expect(requests).toHaveLength(1);
    expect(run).toMatchObject({ outcomes: [{ status: 'found', added: 1 }] });
    expect(saved?.meal.menuItems[0]).toEqual(manual);
    expect(saved?.meal.menuItems[1]).toMatchObject({
      name: '푸른샘 딸기 요구르트',
      foodRef: { code: 'blue-spring-original' },
    });
  },
);

test.each(['delete-meal', 'newer-run'] as const)(
  'a late OCR receipt never writes to a deleted meal or clears a newer run: %s',
  async edit => {
    const { run, saved, manual, requests } = await whileReadingPackage(
      'manual',
      edit,
    );
    expect(requests).toHaveLength(1);
    expect(run).toEqual({ status: 'skipped', outcomes: [] });
    expect(saved?.meal.menuItems).toEqual([manual]);
    if (edit === 'delete-meal') expect(saved?.deletedAt).toBe(later);
    else
      expect(saved?.menuRecognition).toEqual({
        status: 'running',
        startedAt: later,
      });
  },
);
