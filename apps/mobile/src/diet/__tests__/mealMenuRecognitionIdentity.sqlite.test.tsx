import { render } from '@testing-library/react-native';
import { readMeal } from '@orot/storage';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { MealCardMenuPills } from '../MealCardMenuPills';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';
import {
  fakePhotoInput,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

jest.mock('../../aiFeatures/integration/featurePhotoInput', () => ({
  resolveFeaturePhotoInput: jest.fn(),
}));

const food = (name: string, code: string, measure = '180g', kind = 0) =>
  nutritionReferenceFoodFromRow(
    {
      code,
      name,
      kind,
      tier: 0,
      serving_reference: measure,
      nutrient_basis: measure.endsWith('ml') ? '100ml' : '100g',
      energy_kcal: 3000,
    },
    'kr-food-2099-01-01',
  );

const annotated = [
  '감자찌개, 감자, 마늘, 소금',
  '고추, 파, 마늘, 후추',
  '오이 무침',
  '무국',
  '콜라',
  '아이스 아메리카노',
  '탄산수 & 칼로리 감소 30% 다운',
  '가상 [상표=가상]',
  '별나라 콜라 (무설탕) & 당류 감소 30% 다운 [상표=별나라]',
].join('\n');

test.each(['registration', 'manual'] as const)(
  'uses the shared protected food lookup for complete meals and package identities: %s',
  async trigger => {
    const f = await lookupFixture();
    try {
      await f.addMeal('identity');
      const photo = fakePhotoInput(() => ({ status: 'text', text: annotated }));
      jest.mocked(resolveFeaturePhotoInput).mockResolvedValue(photo.input);
      const soup = food('두부 감자국', 'soup');
      const sameDish = food('뭇국', 'radish-soup');
      const variantCola = food('콜라 제로', 'returned-zero-cola', '355ml', 2);
      const decaf = food(
        '디카페인 아이스 아메리카노',
        'returned-decaf',
        '300ml',
        2,
      );
      const differentRecipe = food('두부 감자찌개', 'different-recipe');
      const unrelated = food('감자', 'ingredient');
      const side = food('오이 무침', 'side', '35g');
      const water = food('탄산수', 'water', '200ml', 2);
      const cola = food('가상콜라', 'cola', '355ml', 2);
      const variant = food('가상콜라제로', 'variant', '355ml', 2);
      const standard = food('별나라 콜라', 'standard', '355ml', 2);
      const zero = food('별나라 콜라 제로', 'zero', '355ml', 2);
      const reference = createMealMenuCatalogResolver(async () => ({
        search: async query => {
          if (query === '감자') return [unrelated, soup, differentRecipe];
          if (query === '오이 무침') return [side];
          if (query === '무국') return [sameDish];
          if (query === '콜라') return [variantCola];
          if (query === '아이스 아메리카노') return [decaf];
          if (query === '탄산수') return [cola, water];
          if (query === '가상') return [variant, cola];
          if (query === '별나라 콜라 무설탕') return [standard, zero];
          return [];
        },
      }));
      const ports = createDietMenuAnalysisPorts({
        resolveSelected: async () => ({ status: 'unavailable' }),
        setting: f.setting,
        consent: f.consent,
        store: f.store,
        resolveCatalog: reference,
        photos: f.photoSource,
        fence: () => () => true,
        subscribeModel: () => () => {},
      });
      const review = await ports.check('manual');
      if (review.status !== 'consent_required')
        throw new Error('Expected owned consent review');
      expect(await ports.agree(review.input)).toBe(true);
      const gate = await ports.check(trigger);
      if (gate.status !== 'ready')
        throw new Error('Expected authorized analysis');
      await ports.run({
        mealIds: ['identity'],
        photoInput: gate.input,
        signal: new AbortController().signal,
      });
      const menu = (await readMeal(f.database, 'identity'))?.meal.menuItems;
      expect(menu?.map(item => [item.name, item.foodRef])).toEqual([
        ['감자찌개', null],
        ['오이 무침', expect.objectContaining({ code: 'side' })],
        ['뭇국', expect.objectContaining({ code: 'radish-soup' })],
        ['콜라', expect.objectContaining({ code: 'returned-zero-cola' })],
        [
          '아이스 아메리카노',
          expect.objectContaining({ code: 'returned-decaf' }),
        ],
        ['탄산수', expect.objectContaining({ code: 'water' })],
        ['가상콜라', expect.objectContaining({ code: 'cola' })],
        ['별나라 콜라 제로', expect.objectContaining({ code: 'zero' })],
      ]);
      expect(
        menu?.every(
          item =>
            item.portion === 1 &&
            (item.foodRef
              ? item.nutritionSource === 'official_db'
              : Object.values(item.nutrientsPerServing).every(
                  value => value === null,
                )),
        ),
      ).toBe(true);
      // A returned treated variant does not become the text seen on a saved pill.
      expect(menu?.[4]?.enteredQuantity).toBeUndefined();
      expect(menu?.[5]?.enteredQuantity).toBeUndefined();
      expect(menu?.[6]?.servingUnit).toBe('ml');
      expect(menu?.[6]?.servingAmount).toBe(355);
      if (!menu) throw new Error('Missing saved meal');
      const card = await render(<MealCardMenuPills items={menu} />);
      for (const name of [
        '감자찌개',
        '오이 무침',
        '뭇국',
        '콜라',
        '아이스 아메리카노',
        '탄산수',
        '가상콜라',
        '별나라 콜라 제로',
      ]) {
        expect(card.getByText(`${name} 1인분`)).toBeVisible();
      }
      await card.unmount();
    } finally {
      f.close();
    }
  },
);

test('recipe hints cannot attach a plausible ingredient to an unrelated dish', async () => {
  const leaf = food('잎채소', 'ingredient');
  const dish = food('잎채소 무침', 'prepared');
  const search = createMealMenuCatalogResolver(async () => ({
    search: async () => [leaf, dish],
  }));
  expect(
    (
      await search(['샐러드'], () => true, {
        샐러드: '샐러드 잎채소',
      })
    ).has('샐러드'),
  ).toBe(false);
  expect(parseMealMenuRecognitionReply('김치찌개, 멸치볶음')).toEqual({
    status: 'invalid_response',
  });
});

test('literal product qualifiers survive while conflicting standard nutrition never attaches', async () => {
  expect(
    parseMealMenuRecognitionReply(
      '두부 김치찌개\n가상 콜라 - 무설탕\n백반，고춧가루，마늘',
    ),
  ).toMatchObject({
    status: 'names',
    names: ['두부 김치찌개', '가상 콜라 무설탕'],
  });
  const regular = food('가상 콜라', 'standard', '355ml', 2);
  const resolve = createMealMenuCatalogResolver(async () => ({
    search: async () => [regular],
  }));
  expect((await resolve(['가상 콜라 무설탕'], () => true)).size).toBe(0);
});

test('an ingredient by itself is not a fallback for a named soup', async () => {
  const resolve = createMealMenuCatalogResolver(async () => ({
    search: async () => [food('감자', 'ingredient')],
  }));
  expect((await resolve(['감자찌개'], () => true)).size).toBe(0);
  expect(
    parseMealMenuRecognitionReply('탄산수 칼로리 감소 30% 다운'),
  ).toMatchObject({
    status: 'names',
    names: ['탄산수'],
  });
});
