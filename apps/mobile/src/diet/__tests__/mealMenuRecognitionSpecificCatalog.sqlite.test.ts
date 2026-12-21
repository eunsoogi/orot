import { officialDish } from '../testSupport/officialDish';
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

test('recognized menus link the highest-ranked All search result while keeping prompt and photo limits', async () => {
  await f.addMeal('specific', { photos: 4 });
  const rows = {
    된장국: officialDish('두부 된장국', '100g', '180g', 31, { code: 'soup' }),
    오뚜기밥: officialDish('맛있는 오뚜기밥', '100g', '210g', 145, {
      code: 'rice',
      kind: 2,
      manufacturer: '(주)오뚜기',
    }),
    'Pepsi Extra Fizz': officialDish('펩시엑스트라피즈', '100ml', '355ml', 30, {
      code: 'pepsi-fizz',
      kind: 2,
      manufacturer: '롯데칠성음료',
    }),
    '가상브랜드 플레인 요거트': officialDish(
      '가상브랜드 플레인 요거트',
      '100g',
      '100g',
      80,
      { code: 'yogurt', kind: 2, manufacturer: '(주)합성유업' },
    ),
  };
  const photo = fakePhotoInput(() =>
    text(
      [
        '된장국',
        '오뚜기밥 [상표=오뚜기]',
        'Pepsi Extra Fizz 500 mL [상표=Pepsi]',
        '가상브랜드 플레인 요거트 [상표=가상브랜드]',
        '미등록 합성 메뉴',
      ].join('\n'),
    ),
  );
  await agree(photo);
  const resolveCatalog = createMealMenuCatalogResolver(async () => ({
    search: async query => {
      const hit = rows[query as keyof typeof rows];
      return hit ? [hit] : [];
    },
  }));
  await expect(
    run(photo, ['specific'], { resolveCatalog }),
  ).resolves.toMatchObject({
    outcomes: [{ status: 'found', added: 5 }],
  });
  expect(photo.send).toHaveBeenCalledTimes(1);
  const sent = photo.send.mock.calls[0]![0];
  expect(sent.jpegBase64s).toEqual([cleanJpeg(0), cleanJpeg(1), cleanJpeg(2)]);
  expect(sent.prompt).toContain('국·반찬·음료 대신');
  const items = (await stored('specific')).meal.menuItems;
  expect(
    items.map(({ name, foodRef }) => [
      name,
      foodRef?.kind === 'official_db' ? foodRef.code : (foodRef?.kind ?? null),
    ]),
  ).toEqual([
    ['두부 된장국', 'soup'],
    ['맛있는 오뚜기밥', 'rice'],
    ['펩시엑스트라피즈', 'pepsi-fizz'],
    ['가상브랜드 플레인 요거트', 'yogurt'],
    ['미등록 합성 메뉴', null],
  ]);
  expect(items[2]).toMatchObject({
    servingAmount: 355,
    servingUnit: 'ml',
    portion: 1,
    nutrientsPerServing: { energyKcal: 106.5 },
  });
  expect(items[4]?.nutritionSource).toBeNull();
});

test('manual label helper preserves prefixes and caffeine variants', () => {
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
  const caffeineFree = officialDish(
    '펩시 제로 라임 디카페인',
    '100ml',
    '100ml',
    0,
  );
  expect(matchesMealProductLabel('Pepsi Extra Fizz', 'Pepsi', fizz)).toBe(true);
  expect(matchesMealProductLabel('펩시 제로 슈거 라임', '펩시', lime)).toBe(
    true,
  );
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

test('a matched catalog result skips owned visual example lookups', async () => {
  await f.addMeal('matched-product');
  await f.addMeal('unmatched-food');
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
  const matched = fakePhotoInput(() => text('펩시엑스트라피즈'));
  const unmatched = fakePhotoInput(() => text('미확인음식'));
  await agree(matched);
  await agree(unmatched);
  await expect(
    run(matched, ['matched-product'], { store, resolveCatalog }),
  ).resolves.toMatchObject({ outcomes: [{ status: 'found', added: 1 }] });
  expect(example).not.toHaveBeenCalled();
  expect((await stored('matched-product')).meal.menuItems[0]).toMatchObject({
    name: '펩시엑스트라피즈',
    nameSource: 'ai',
    foodRef: { code: 'current-fizz' },
    servingAmount: 200,
  });
  await run(unmatched, ['unmatched-food'], { store, resolveCatalog });
  expect(example).toHaveBeenCalledTimes(1);
});
