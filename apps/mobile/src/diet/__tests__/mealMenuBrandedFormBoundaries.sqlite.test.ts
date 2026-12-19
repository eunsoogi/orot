import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { searchMealFoods } from '../mealFoodSearch';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';

const drink = [17, 5000, 2, '200mL', '200mL', undefined, 15, null, 16] as const;
const sweets = [null, 30000, 2, '10g', '10g', undefined, 18, null, 2] as const;
const independentBranded = [
  'branded-initials',
  '광동제약 비타500 A.C.E',
  ...drink,
] as const;
const independentPlus = ['literal-plus', '합성250 A+C', ...drink] as const;
const independentHyphen = ['literal-hyphen', '합성250 A-C', ...drink] as const;
const plusWithQualifier = [
  'qualified-plus',
  '합성250 A+C 음료',
  ...drink,
] as const;
const decimal = ['decimal-id', '합성250 P2.5', ...drink] as const;
const independentSoftJelly = [
  'soft-jelly',
  '비타500 ACE 소프트 젤리',
  ...sweets,
] as const;
const flavoredJelly = [
  'flavored-jelly',
  '비타500 ACE 소프트 젤리 딸기맛',
  ...sweets,
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s independent stock package boundary',
  trigger => {
    test.each([
      [
        'brand tagged compact initials (matched control)',
        '광동제약 비타500 A.C.E [상표=광동제약]',
        [independentBranded],
        ['광동제약 비타500 A.C.E 200mL'],
        independentBranded[0],
      ],
      [
        'brand tagged dotted initials (same exact catalog and printed label)',
        '광동제약 비타500 A. C. E. [상표=광동제약]',
        [independentBranded],
        ['광동제약 비타500 A.C.E 200mL'],
        independentBranded[0],
      ],
      [
        'brand in recognized name, no tag (actual package)',
        '광동제약 비타500 A. C. E.',
        [independentBranded],
        ['광동제약 비타500 A.C.E 200mL'],
        independentBranded[0],
      ],
      [
        'actual exact plus is an identity, not a prohibition',
        '합성250 A+C',
        [independentPlus],
        ['합성250 A+C 200mL'],
        independentPlus[0],
      ],
      [
        'a sole plus reference leaves a measured unsigned title intact',
        '합성250 AC',
        [independentPlus],
        ['합성250 AC 200mL'],
        independentPlus[0],
      ],
      [
        'a sole plus reference leaves a measured hyphenated title intact',
        '합성250 A-C',
        [independentPlus],
        ['합성250 A-C 200mL'],
        independentPlus[0],
      ],
      [
        'a sole decorated jelly reference does not rename a bare drink',
        '비타500 ACE',
        [independentSoftJelly],
        [],
        independentSoftJelly[0],
      ],
      [
        'an unsigned title remains unsigned without OCR',
        '합성250 AC',
        [independentPlus],
        [],
        independentPlus[0],
      ],
      [
        'a hyphenated title keeps its sign without OCR',
        '합성250 A-C',
        [independentPlus],
        [],
        independentPlus[0],
      ],
      [
        'literal hyphen remains a legitimate identity with spacing',
        '합성250 A - C',
        [independentHyphen],
        ['합성250 A-C 200mL'],
        independentHyphen[0],
      ],
      [
        'a returned jelly reference does not rewrite the drink label',
        '비타500 ACE (음료)',
        [independentSoftJelly],
        [],
        independentSoftJelly[0],
      ],
      [
        'a qualifier on a lone source does not rewrite an unsigned title',
        '합성250 AC',
        [plusWithQualifier],
        [],
        plusWithQualifier[0],
      ],
      [
        'a lone decimal source does not rewrite a digit-only code',
        '합성250 P25',
        [decimal],
        ['합성250 P25 200mL'],
        decimal[0],
      ],
      [
        'a flavored jelly source does not rename the drink',
        '비타500 ACE',
        [flavoredJelly],
        [],
        flavoredJelly[0],
      ],
      [
        'actual explicit jelly can bind its own source despite preparation wording',
        '비타500 ACE 소프트 젤리',
        [independentSoftJelly],
        [],
        independentSoftJelly[0],
      ],
    ] as const)('%s', async (_, reply, extraProducts, labels, expected) => {
      const fixture = await printedMeal(trigger, {
        reply,
        extraProducts,
        labels: async () => labels,
      });
      try {
        await fixture.run();
        const items = (await fixture.saved())?.meal.menuItems;
        const item = items?.at(-1);
        const observed = {
          present: item !== undefined,
          code:
            item?.foodRef?.kind === 'official_db' ? item.foodRef.code : null,
          entered: item?.enteredQuantity,
          kcal: item?.nutrientsPerServing.energyKcal ?? null,
        };
        expect(observed).toEqual({
          present: true,
          code: expected,
          entered: undefined,
          kcal:
            expected === independentSoftJelly[0] ||
            expected === flavoredJelly[0]
              ? 30
              : 100,
        });
        if (
          (expected === independentPlus[0] && reply !== independentPlus[1]) ||
          expected === plusWithQualifier[0] ||
          expected === decimal[0] ||
          expected === flavoredJelly[0] ||
          (expected === independentSoftJelly[0] && !reply.includes('젤리'))
        ) {
          const parsed = parseMealMenuRecognitionReply(reply);
          if (parsed.status !== 'names') throw Error('Missing detected title');
          expect(item?.name).toBe(parsed.names[0]);
        }
      } finally {
        fixture.close();
      }
    });
  },
);

test('manual lookup can still present distinct signed products together', async () => {
  const fixture = localPackagedFoodReference(undefined, [
    independentPlus,
    independentHyphen,
  ]);
  try {
    const rows = await searchMealFoods(
      { listCustomFoods: async () => [], openReference: fixture.open },
      '합성250 AC',
      'all',
    );
    const codes = rows.flatMap(row =>
      row.kind === 'public' ? [row.food.code] : [],
    );
    expect(codes).toEqual(
      expect.arrayContaining([independentPlus[0], independentHyphen[0]]),
    );
  } finally {
    fixture.close();
  }
});

test.each([
  '사진에서 비타500 A. C. E.',
  '사진에는 비타500 A. C. E.',
  '다음은 음식 목록입니다.',
])('does not accept a prose prefix as a maker: %s', reply =>
  expect(parseMealMenuRecognitionReply(reply).status).toBe('not_found'),
);

test('spaced product hyphens keep both letters before name ranking', () => {
  expect(parseMealMenuRecognitionReply('합성250 A - C')).toMatchObject({
    status: 'names',
    names: ['합성250 A-C'],
  });
});
