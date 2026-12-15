import { readMeal } from '@orot/storage';
import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { matchesMealProductLabel } from '../mealMenuCatalogLabel';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';
import {
  runMealMenuRecognition,
  type MealMenuRecognitionInput,
} from '../mealMenuRecognition';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import {
  cleanJpeg,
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
  overrides: Readonly<Record<string, unknown>> = {},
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
      ...overrides,
    },
    'kr-food-2099-01-01',
  );
}

test('distinct dishes and legible products link after the authorized photo response', async () => {
  await f.addMeal('specific', { photos: 4 });
  const rows = [
    officialDish('두부 된장국', '100g', '180g', 31, { code: 'soup' }),
    officialDish('맛있는 오뚜기밥', '100g', '210g', 145, {
      code: 'rice',
      kind: 2,
      manufacturer: '(주)오뚜기',
    }),
    officialDish('양념 오징어젓', '100g', '25g', 60, { code: 'squid' }),
    officialDish('펩시엑스트라피즈', '100ml', '355ml', 30, {
      code: 'pepsi-fizz',
      kind: 2,
      manufacturer: '롯데칠성음료',
    }),
    officialDish('가상브랜드 플레인 요거트', '100g', '100g', 80, {
      code: 'yogurt',
      kind: 2,
      manufacturer: '(주)합성유업',
    }),
  ];
  const alternatives = [
    officialDish('국', '100g', '180g', 10),
    officialDish('밥', '100g', '210g', 150),
    officialDish('오뚜기 컵밥', '100g', '210g', 150),
    officialDish('김치', '100g', '25g', 45),
    officialDish('펩시 콜라', '100ml', '500ml', 40),
    officialDish('펩시 제로 슈거', '100ml', '500ml', 0),
    officialDish('다른 콜라 엑스트라 피즈', '100ml', '500ml', 36),
    officialDish('다른브랜드 플레인 요거트', '100g', '100g', 85),
  ];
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
  const searched = new Map<string, readonly ReturnType<typeof officialDish>[]>([
    ['된장국', [alternatives[0]!, rows[0]!]],
    ['오뚜기밥', [alternatives[1]!, alternatives[2]!, rows[1]!]],
    ['오징어젓', [alternatives[3]!, rows[2]!]],
    ['펩시엑스트라피즈', [...alternatives.slice(4, 7), rows[3]!]],
    ['가상브랜드 플레인 요거트', [alternatives[7]!, rows[4]!]],
    ['펩시', [...alternatives.slice(4, 7), rows[3]!]],
  ]);
  const resolveCatalog = createMealMenuCatalogResolver(async () => ({
    search: async query => [...(searched.get(query) ?? [])],
  }));
  await expect(
    run(photo, ['specific'], { resolveCatalog }),
  ).resolves.toMatchObject({
    outcomes: [{ status: 'found', added: 6 }],
  });
  expect(photo.send).toHaveBeenCalledTimes(1);
  const sent = photo.send.mock.calls[0]![0];
  expect(sent.jpegBase64s).toEqual([cleanJpeg(0), cleanJpeg(1), cleanJpeg(2)]);
  expect(sent.prompt).toContain('완성된 음식 또는 포장 제품');
  expect(sent.prompt).toContain('브랜드·제품명');
  expect(sent.prompt).toContain('추측하지 마세요');
  const items = (await stored('specific')).meal.menuItems;
  expect(
    items.map(({ name, foodRef }) => [
      name,
      foodRef?.kind === 'official_db' ? foodRef.code : (foodRef?.kind ?? null),
    ]),
  ).toEqual([
    ['된장국', 'soup'],
    ['오뚜기밥', 'rice'],
    ['오징어젓갈', 'squid'],
    ['Pepsi Extra Fizz', 'pepsi-fizz'],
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

test('a single printed product keeps its observed label without consulting an older vote', async () => {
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
  const fizz = officialDish('펩시엑스트라피즈', '100ml', '200ml', 30, {
    code: 'current-fizz',
    kind: 2,
    manufacturer: '롯데칠성음료',
  });
  const example = jest.fn(async () => undefined);
  const store = { ...f.store, example };
  const resolveCatalog = createMealMenuCatalogResolver(async () => ({
    search: async query => (query === '펩시엑스트라피즈' ? [fizz] : []),
  }));
  await expect(
    run(printed, ['printed-product'], { store, resolveCatalog }),
  ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 1 }] });
  expect(example).not.toHaveBeenCalled();
  expect((await stored('printed-product')).meal.menuItems[0]).toMatchObject({
    name: 'Pepsi Extra Fizz',
    nameSource: 'ai',
    foodRef: { code: 'current-fizz' },
    servingAmount: 200,
  });
  await run(conflicted, ['conflicting-labels'], { store, resolveCatalog });
  expect(example).not.toHaveBeenCalled();
  expect((await stored('conflicting-labels')).meal.menuItems[0]).toMatchObject({
    name: 'Pepsi Extra Fizz',
    nutritionSource: null,
    foodRef: null,
  });
  await run(ordinary, ['ordinary-food'], { store, resolveCatalog });
  expect(example).toHaveBeenCalledTimes(1);
});
