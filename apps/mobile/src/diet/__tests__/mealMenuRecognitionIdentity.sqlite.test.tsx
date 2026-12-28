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
  consentTo,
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
  '탄산수 & 칼로리 감소 30% 다운',
  '가상 [상표=가상]',
  '별나라 콜라 (무설탕) & 당류 감소 30% 다운 [상표=별나라]',
].join('\n');

test.each(['registration', 'manual'] as const)(
  'uses All search ranking for parsed meal names and renders pills: %s',
  async trigger => {
    const f = await lookupFixture();
    try {
      await f.addMeal('identity');
      const photo = fakePhotoInput(() => ({ status: 'text', text: annotated }));
      jest.mocked(resolveFeaturePhotoInput).mockResolvedValue(photo.input);
      const rows: Record<string, ReturnType<typeof food>> = {
        '오이 무침': food('오이 무침', 'side', '35g'),
        무국: food('뭇국', 'radish-soup'),
        탄산수: food('탄산수', 'water', '200ml', 2),
        가상: food('가상콜라', 'cola', '355ml', 2),
        '별나라 콜라 무설탕': food('별나라 콜라 제로', 'zero', '355ml', 2),
      };
      const reference = createMealMenuCatalogResolver(async () => ({
        search: async query => (rows[query] ? [rows[query]!] : []),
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
      expect(await consentTo(f.consent, review.input)).not.toBeNull();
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
        ['탄산수', expect.objectContaining({ code: 'water' })],
        ['가상콜라', expect.objectContaining({ code: 'cola' })],
        ['별나라 콜라 제로', expect.objectContaining({ code: 'zero' })],
      ]);
      expect(menu?.[4]?.servingUnit).toBe('ml');
      expect(menu?.[4]?.servingAmount).toBe(355);
      if (!menu) throw new Error('Missing saved meal');
      const card = await render(<MealCardMenuPills items={menu} />);
      for (const name of [
        '감자찌개',
        '오이 무침',
        '뭇국',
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

test('reply parser handles prose prefixes, spaced initials, spaced hyphens, and promotion copy', () => {
  expect(parseMealMenuRecognitionReply('김치찌개, 멸치볶음')).toEqual({
    status: 'invalid_response',
  });
  expect(
    parseMealMenuRecognitionReply('두부 김치찌개\n가상 콜라 - 무설탕'),
  ).toMatchObject({
    status: 'names',
    names: ['두부 김치찌개', '가상 콜라 무설탕'],
  });
  expect(
    parseMealMenuRecognitionReply('탄산수 칼로리 감소 30% 다운'),
  ).toMatchObject({ status: 'names', names: ['탄산수'] });
  expect(parseMealMenuRecognitionReply('합성250 A - C')).toMatchObject({
    status: 'names',
    names: ['합성250 A-C'],
  });
  expect(parseMealMenuRecognitionReply('비타500 A. C. E.')).toMatchObject({
    status: 'names',
    names: ['비타500 A. C. E'],
  });
  for (const prose of [
    '또는 비타500 A. C. E.',
    '예시 비타500 A. C. E.',
    '사진에서 비타500 A. C. E.',
    '다음은 음식 목록입니다.',
  ])
    expect(parseMealMenuRecognitionReply(prose).status).toBe('not_found');
});
