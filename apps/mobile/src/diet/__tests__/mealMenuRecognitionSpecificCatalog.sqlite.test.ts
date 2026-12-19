import { officialDish } from '../testSupport/officialDish';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { searchMealFoods } from '../mealFoodSearch';
import {
  mealRecognitionRunner,
  text,
} from '../testSupport/mealMenuRecognitionRunner';
import { readMeal } from '@orot/storage';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { matchesMealProductLabel } from '../mealMenuCatalogLabel';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
  cleanJpeg,
  fakePhotoInput,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
const catalogs: ReturnType<typeof localPackagedFoodReference>[] = [];
const localCatalog = (
  rows: NonNullable<Parameters<typeof localPackagedFoodReference>[1]>,
) => {
  const reference = localPackagedFoodReference(undefined, rows);
  catalogs.push(reference);
  return reference;
};
beforeEach(async () => {
  f = await lookupFixture();
});
afterEach(() => {
  for (const catalog of catalogs.splice(0)) catalog.close();
  f.close();
});

const run = mealRecognitionRunner(() => f);
const agree = (photo: ReturnType<typeof fakePhotoInput>) =>
  f.consent.grant(recognitionTarget(photo.input));
const stored = async (id: string) => (await readMeal(f.database, id))!;

test('distinct dishes and legible products link after the authorized photo response', async () => {
  await f.addMeal('specific', { photos: 4 });
  const reference = localCatalog([
    ['soup', '두부 된장국', null, 3100, 1, '180g', '180g'],
    ['rice', '맛있는 오뚜기밥', 3, 14500, 2, '210g', '210g'],
    ['squid', '양념 오징어젓', null, 6000, 1, '25g', '25g'],
    [
      'pepsi-fizz',
      '펩시엑스트라피즈',
      4,
      3000,
      2,
      '500mL',
      '355mL',
      undefined,
      15,
      null,
      16,
    ],
    ['yogurt', '가상브랜드 플레인 요거트', 5, 8000, 2, '100g', '100g'],
    ['too-broad-soup', '국', null, 1000, 1],
    ['too-broad-rice', '밥', null, 15000, 1],
    ['different-cup', '오뚜기 컵밥', 3, 15000],
    ['different-side', '김치', null, 4500, 1],
    ['different-cola', '펩시 콜라', 4, 4000],
    ['different-zero', '펩시 제로 슈거', 4, 0],
    ['different-yogurt', '다른브랜드 플레인 요거트', 6, 8500],
  ]);
  const photo = fakePhotoInput(() =>
    text(
      [
        '된장국',
        '오뚜기밥 [상표=오뚜기]',
        '오징어젓갈',
        'Pepsi Extra Fizz 500 mL [상표=Pepsi]',
        '가상브랜드 플레인 요거트 [상표=가상브랜드]',
        '펩시 제로 체리 [상표=펩시]',
      ].join('\n'),
    ),
  );
  await agree(photo);
  const choices = (query: string) =>
    searchMealFoods(
      { listCustomFoods: async () => [], openReference: reference.open },
      query,
      'all',
    );
  await expect(choices('된장국')).resolves.toMatchObject([
    { kind: 'public', food: { code: 'soup' } },
  ]);
  await expect(choices('오뚜기밥')).resolves.toMatchObject([
    { kind: 'public', food: { code: 'rice' } },
  ]);
  await expect(choices('오징어젓갈')).resolves.toEqual([]);
  await expect(choices('오징어젓')).resolves.toMatchObject([
    { kind: 'public', food: { code: 'squid' } },
  ]);
  await expect(choices('Pepsi Extra Fizz')).resolves.toMatchObject([
    { kind: 'public', food: { code: 'pepsi-fizz' } },
  ]);
  await expect(choices('펩시 제로 체리')).resolves.toEqual([]);
  const resolveCatalog = createMealMenuCatalogResolver(reference.open);
  await expect(
    run(photo, ['specific'], { resolveCatalog }),
  ).resolves.toMatchObject({
    outcomes: [{ status: 'found', added: 6 }],
  });
  expect(photo.send).toHaveBeenCalledTimes(1);
  const sent = photo.send.mock.calls[0]![0];
  expect(sent.jpegBase64s).toEqual([cleanJpeg(0), cleanJpeg(1), cleanJpeg(2)]);
  expect(sent.prompt).toContain('국·반찬·음료 대신');
  expect(sent.prompt).toContain('브랜드·제품명');
  expect(sent.prompt).toContain('추측하지 마세요');
  const items = (await stored('specific')).meal.menuItems;
  expect(
    items.map(({ name, foodRef }) => [
      name,
      foodRef?.kind === 'official_db' ? foodRef.code : (foodRef?.kind ?? null),
    ]),
  ).toEqual([
    ['두부 된장국', 'soup'],
    ['맛있는 오뚜기밥', 'rice'],
    ['양념 오징어젓', 'squid'],
    ['펩시엑스트라피즈', 'pepsi-fizz'],
    ['가상브랜드 플레인 요거트', 'yogurt'],
    ['펩시 제로 체리', null],
  ]);
  expect(items[3]).toMatchObject({
    servingAmount: 355,
    servingUnit: 'ml',
    portion: 1,
    nutrientsPerServing: { energyKcal: 106.5 },
  });
  expect(items[5]?.nutritionSource).toBeNull();
});

test('shared label matching rejects prefixes and caffeine variants without discarding exact printed product', () => {
  const prefix = officialDish('다온푸드 플레인 요거트', '100g', '100g', 80, {
    manufacturer: '다온푸드',
  });
  expect(
    matchesMealProductLabel('다온푸드 플레인 요거트', '다온', prefix),
  ).toBe(false);
  const fizz = officialDish('펩시엑스트라피즈', '100ml', '100ml', 30, {
    manufacturer: '롯데칠성음료',
  });
  const lime = officialDish('펩시제로슈거라임향', '100ml', '100ml', 0);
  expect(matchesMealProductLabel('펩시 제로 슈거 라임', '펩시', lime)).toBe(
    true,
  );
  const caffeineFree = officialDish(
    '펩시 제로 라임 디카페인',
    '100ml',
    '100ml',
    0,
  );
  expect(matchesMealProductLabel('다온 플레인 요거트', '다온', prefix)).toBe(
    false,
  );
  expect(matchesMealProductLabel('Pepsi Extra Fizz', 'Pepsi', fizz)).toBe(true);
  expect(matchesMealProductLabel('펩시 제로 라임 무카페인', '펩시', lime)).toBe(
    false,
  );
  expect(
    matchesMealProductLabel('펩시 제로 라임 무카페인', '펩시', caffeineFree),
  ).toBe(true);
});

test('raw model text may not forge a local product hint', () => {
  expect(parseMealMenuRecognitionReply('요거트\u001f다른브랜드')).toEqual({
    status: 'invalid_response',
  });
});

test('a real All result links without borrowing a prior vote or trusting contradictory model tags', async () => {
  await f.addMeal('printed-product');
  await f.addMeal('ordinary-food');
  const printed = fakePhotoInput(() =>
    text(
      'Pepsi Extra Fizz\npepsi extra fizz [상표=Pepsi]\nPepsi Extra Fizz [상표=펩시]',
    ),
  );
  const conflicted = fakePhotoInput(() =>
    text(
      'Pepsi Extra Fizz\nPepsi Extra Fizz [상표=Pepsi]\nPepsi Extra Fizz [상표=다른브랜드]',
    ),
  );
  await f.addMeal('conflicting-labels');
  await agree(conflicted);
  const ordinary = fakePhotoInput(() => text('된장국'));
  await agree(printed);
  await agree(ordinary);
  const reference = localCatalog([
    [
      'current-fizz',
      '펩시엑스트라피즈',
      4,
      3000,
      2,
      '500mL',
      '200mL',
      undefined,
      15,
      null,
      16,
    ],
  ]);
  const example = jest.fn(async () => undefined);
  const store = { ...f.store, example };
  const resolveCatalog = createMealMenuCatalogResolver(reference.open);
  await expect(
    run(printed, ['printed-product'], { store, resolveCatalog }),
  ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 1 }] });
  expect(example).not.toHaveBeenCalled();
  expect((await stored('printed-product')).meal.menuItems[0]).toMatchObject({
    name: '펩시엑스트라피즈',
    nameSource: 'ai',
    foodRef: { code: 'current-fizz' },
    servingAmount: 200,
  });
  await run(conflicted, ['conflicting-labels'], { store, resolveCatalog });
  expect(example).not.toHaveBeenCalled();
  expect((await stored('conflicting-labels')).meal.menuItems[0]).toMatchObject({
    name: '펩시엑스트라피즈',
    nutritionSource: 'official_db',
    foodRef: { code: 'current-fizz' },
  });
  await run(ordinary, ['ordinary-food'], { store, resolveCatalog });
  expect(example).toHaveBeenCalledTimes(1);
});
