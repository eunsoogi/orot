import { officialDish } from '../testSupport/officialDish';
import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import { readMeal } from '@orot/storage';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { manualMenuItem } from '../mealEdits';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
  fakePhotoInput,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  f.close();
});

const run = mealRecognitionRunner(() => f);
const agree = (photo: ReturnType<typeof fakePhotoInput>) =>
  f.consent.grant(recognitionTarget(photo.input));
const stored = async (id: string) => (await readMeal(f.database, id))!;

test('the shared All result supplies the original reference serving without inventing a recorded amount', async () => {
  const existing = { ...manualMenuItem('기존 메뉴'), portion: 0.5 };
  await f.addMeal('catalog', { menu: [existing] });
  // These same-title rows declare different units; neither the photo nor a
  // typed serving supplies a reliable unit tie-break. Preserve the winner's
  // own catalog unit without inferring what the person actually ate.
  const roll = officialDish('김밥', '100g', '230g', 100, {
    code: 'D101-synthetic',
  });
  const coffee = officialDish('커피', '100ml', '240ml', 5, {
    code: 'liquid-synthetic',
    kind: 2,
    representative: '액상커피',
    category: '음료류',
  });
  const powdered = officialDish('커피(타먹는커피)', '100ml', '100ml', 140);
  const dessert = officialDish(
    '커피남홈코코넛스위튼아이스',
    '100ml',
    '330ml',
    180,
    {
      kind: 2,
      representative: '빙과',
      category: '빙과류',
    },
  );
  const branded = { ...coffee, manufacturer: '합성 브랜드' };
  const photo = fakePhotoInput(() =>
    text('김밥\n아이스 커피\n샐러드\n기존메뉴'),
  );
  await agree(photo);
  const search = jest.fn(async (name: string, options?: { kind?: string }) => {
    if (name === '김밥')
      return [
        officialDish('김밥', '100ml', '168.32ml', 160, {
          code: 'D501-synthetic',
        }),
        roll,
        officialDish('김밥', '100ml', '330ml', 150, { code: 'D701-synthetic' }),
      ];
    if (name === '커피')
      return options?.kind === 'processed'
        ? [branded, dessert, coffee]
        : [powdered];
    if (name === '아이스 커피')
      return [
        officialDish('아이스아메리카노', '100ml', '300ml', 5),
        branded,
        dessert,
      ];
    if (name === '샐러드')
      return [officialDish('샐러드 (소스별도)', '100g', '150g', 20)];
    return [];
  });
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
    servingAmount: 168.32,
    servingUnit: 'ml',
    foodRef: {
      kind: 'official_db',
      code: 'D501-synthetic',
      dataVersion: roll.dataVersion,
    },
    nutrientsPerServing: { energyKcal: 269.31, fatG: 0, proteinG: null },
  });
  expect(items[2]).toMatchObject({
    name: '아이스아메리카노',
    nameSource: 'ai',
    servingAmount: 300,
    servingUnit: 'ml',
    foodRef: { kind: 'official_db', code: 'synthetic-아이스아메리카노' },
    nutrientsPerServing: { energyKcal: 15 },
  });
  expect(items[3]).toMatchObject({
    name: '샐러드 (소스별도)',
    nameSource: 'ai',
    nutritionSource: 'official_db',
    nutrientsPerServing: { energyKcal: 30 },
  });
  expect(items.slice(1).every(item => item.enteredQuantity === undefined)).toBe(
    true,
  );
  expect(search).toHaveBeenCalledWith('김밥', { limit: 30 });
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

test('an empty real cold-coffee result stays unlinked and a lexical fallback can use a generic drink', async () => {
  await f.addMeal('unmatched');
  await f.addMeal('qualified');
  const generic = officialDish('커피', '100ml', '240ml', 5, {
    kind: 2,
    representative: '액상커피',
    category: '음료류',
  });
  const reference = localPackagedFoodReference(undefined, [
    ['unrelated-powder', '타먹는 가루 커피', null, 14000, 2, '300g', '30g'],
    ['unrelated-dessert', '카페향 얼음과자', 3, 18000, 2, '100g', '30g'],
  ]);
  const photo = fakePhotoInput(() => text('아이스 커피'));
  try {
    await agree(photo);
    await run(photo, ['unmatched'], {
      resolveCatalog: createMealMenuCatalogResolver(reference.open),
    });
    expect((await stored('unmatched')).meal.menuItems).toEqual([
      { ...manualMenuItem('아이스 커피'), nameSource: 'ai' },
    ]);
  } finally {
    reference.close();
  }
  const narrowed = fakePhotoInput(() => text('아이스 커피 (바닐라)'));
  await agree(narrowed);
  const openReference = jest.fn(async () => ({
    search: async () => [generic],
  }));
  await run(narrowed, ['qualified'], {
    resolveCatalog: createMealMenuCatalogResolver(openReference),
  });
  expect(openReference).toHaveBeenCalledTimes(1);
  expect((await stored('qualified')).meal.menuItems[0]).toMatchObject({
    name: '아이스 커피',
    foodRef: { code: generic.code },
    nutrientsPerServing: { energyKcal: 12 },
  });
});
