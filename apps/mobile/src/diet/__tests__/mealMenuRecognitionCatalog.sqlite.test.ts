import { readMeal } from '@orot/storage';
import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { manualMenuItem } from '../mealEdits';
import {
  runMealMenuRecognition,
  type MealMenuRecognitionInput,
} from '../mealMenuRecognition';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import {
  fakePhotoInput,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';

type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  f.close();
});

const text = (value: string): ConversationPhotoReply => ({
  status: 'text',
  text: value,
});

async function run(
  photo: ReturnType<typeof fakePhotoInput>,
  mealIds: string[],
  overrides: Partial<MealMenuRecognitionInput> = {},
) {
  return runMealMenuRecognition({
    mealIds,
    photoInput: photo.input,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    signal: new AbortController().signal,
    isCurrent: () => true,
    now: () => lookupNow,
    ...overrides,
  });
}

const agree = (photo: ReturnType<typeof fakePhotoInput>) =>
  f.consent.grant(recognitionTarget(photo.input));
const stored = async (id: string) => (await readMeal(f.database, id))!;

function officialDish(
  name: string,
  basis: string,
  serving: string,
  kcal: number,
) {
  return nutritionReferenceFoodFromRow(
    {
      code: 'synthetic-' + name,
      name,
      kind: 0,
      tier: 0,
      serving_reference: serving,
      nutrient_basis: basis,
      energy_kcal: kcal * 100,
      fat_g: 0,
    },
    'kr-food-2099-01-01',
  );
}

test('new photo menu rows save verified catalog servings while ambiguous names and edits stay untouched', async () => {
  const existing = { ...manualMenuItem('기존 메뉴'), portion: 0.5 };
  await f.addMeal('catalog', { menu: [existing] });
  const roll = officialDish('김밥', '100g', '200g', 100);
  const coffee = officialDish('아이스커피', '100ml', '300ml', 2);
  const photo = fakePhotoInput(() =>
    text('김밥\n아이스 커피\n샐러드\n기존메뉴'),
  );
  await agree(photo);
  const search = jest.fn(async (name: string) =>
    name === '김밥'
      ? [roll]
      : name === '아이스 커피'
        ? [coffee]
        : name === '샐러드'
          ? [
              officialDish(name, '100g', '150g', 20),
              officialDish(name, '100g', '100g', 30),
            ]
          : [],
  );
  const resolveCatalog = createMealMenuCatalogResolver(async () => ({
    search,
  }));
  await expect(
    run(photo, ['catalog'], { resolveCatalog }),
  ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 3 }] });
  const items = (await stored('catalog')).meal.menuItems;
  expect(items[0]).toEqual(existing);
  expect(items[1]).toMatchObject({
    name: '김밥',
    nameSource: 'ai',
    nutritionSource: 'official_db',
    portion: 1,
    servingAmount: 200,
    servingUnit: 'g',
    foodRef: {
      kind: 'official_db',
      code: roll.code,
      dataVersion: roll.dataVersion,
    },
    nutrientsPerServing: { energyKcal: 200, fatG: 0, proteinG: null },
  });
  expect(items[2]).toMatchObject({
    name: '아이스 커피',
    nameSource: 'ai',
    servingAmount: 300,
    servingUnit: 'ml',
    foodRef: { kind: 'official_db', code: coffee.code },
    nutrientsPerServing: { energyKcal: 6 },
  });
  expect(items[3]).toEqual({ ...manualMenuItem('샐러드'), nameSource: 'ai' });
  expect(search).toHaveBeenCalledWith('김밥', {
    kind: 'dish',
    exactUnbranded: true,
    limit: 2,
  });
  await expect(
    run(photo, ['catalog'], { resolveCatalog }),
  ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 0 }] });
  expect((await stored('catalog')).meal.menuItems).toEqual(items);
});

test('cancelling a pending catalog lookup leaves the menu and recognition state unchanged', async () => {
  await f.addMeal('retired');
  const photo = fakePhotoInput(() => text('김밥'));
  await agree(photo);
  const abort = new AbortController();
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>(resolve => {
    entered = resolve;
  });
  const pending = new Promise<void>(resolve => {
    release = resolve;
  });
  const resolveCatalog = createMealMenuCatalogResolver(async () => ({
    async search() {
      entered();
      await pending;
      return [officialDish('김밥', '100g', '200g', 100)];
    },
  }));
  const result = run(photo, ['retired'], {
    signal: abort.signal,
    resolveCatalog,
  });
  try {
    expect(
      await Promise.race([
        started.then(() => 'catalog'),
        result.then(completion => completion.status),
      ]),
    ).toBe('catalog');
    abort.abort();
  } finally {
    release();
  }
  await expect(result).resolves.toEqual({ status: 'skipped', outcomes: [] });
  expect((await stored('retired')).meal.menuItems).toEqual([]);
  expect((await stored('retired')).menuRecognition).toBeNull();
});
