import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { searchMealFoods } from '../mealFoodSearch';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';

function food(
  code: string,
  name: string,
  maker: number,
  kcal = 5000,
  serving = '200mL',
  category = 15,
  basis = 16,
) {
  return [
    code,
    name,
    maker,
    kcal,
    2,
    serving,
    serving,
    undefined,
    category,
    null,
    basis,
  ] as const;
}
const detected = '비타500 A.C.E';
const strongest = food('test-reference-ace', '비타500A.C.E', 17);
const approximate = food('test-qualifier-ace', '비타500 ACE 음료', 4, 6000);
const alternate = food('test-zz-alternate', '비타500 ACE', 4);
const capacity = food('test-other-package', '비타500 A.C.E', 4, 4000, '250mL');
const conflicting = food('test-zz-facts', '비타500 ACE', 4, 5200);
const jelly = food(
  'test-derived-jelly',
  '비타500 ACE 젤리',
  4,
  30000,
  '10g',
  18,
  2,
);
const zero = food('test-derived-zero', '비타500 ZERO', 4, 0);
const apostrophe = food('test-apostrophe-ace', "O'Rott500A.C.E", 17);
const apostropheAlternate = food('test-zz-apostrophe', 'ORott500 ACE', 4);
const signedTitle = food('test-sign-ace', '합성250A+C', 17);
const unsignedTitle = food('test-no-sign-ace', '합성250 AC', 4);

const matrix = [
  [
    'default strongest wins across makers',
    detected,
    [approximate, jelly, zero, strongest],
    [],
    strongest[0],
    100,
  ],
  [
    'spaced initialism is not prose',
    '비타500 A. C. E.',
    [strongest, approximate],
    [],
    strongest[0],
    100,
  ],
  [
    'apostrophe and dotted initials can be real product syntax',
    'O’Rott500 A. C. E.',
    [apostropheAlternate, apostrophe],
    ["O'Rott500 A.C.E 200mL"],
    apostrophe[0],
    100,
  ],
  [
    'partial strongest remains eligible',
    detected,
    [approximate],
    [],
    approximate[0],
    120,
  ],
  [
    'bare exact photo echo uses equivalent official facts',
    detected,
    [alternate, strongest],
    [detected],
    strongest[0],
    100,
  ],
  [
    'measured bare photo echo uses equivalent official facts',
    detected,
    [alternate, strongest],
    [detected + ' 200 mL'],
    strongest[0],
    100,
  ],
  [
    'no OCR cannot choose a package size from model text',
    detected + ' 200mL',
    [capacity, strongest],
    [],
    null,
    null,
  ],
  [
    'owned measured OCR may choose the exact physical package',
    detected,
    [capacity, strongest],
    [detected + ' 200mL'],
    strongest[0],
    100,
  ],
  [
    'package signs are identity rather than initials punctuation',
    '합성250 AC',
    [signedTitle, unsignedTitle],
    ['합성250 AC 200mL'],
    null,
    null,
  ],
  [
    'matching OCR size retains genuine fact conflicts',
    detected,
    [conflicting, strongest],
    [detected + ' 200mL'],
    null,
    null,
  ],
  [
    'plain title cannot use only the jelly variant',
    detected,
    [jelly],
    [],
    null,
    null,
  ],
  [
    'an explicit drink hint cannot use jelly',
    detected + ' (음료)',
    [jelly],
    [],
    null,
    null,
  ],
  [
    'a recognized jelly remains eligible',
    '비타500 ACE 젤리',
    [jelly],
    [],
    jelly[0],
    30,
  ],
  ['different ZERO variant remains withheld', detected, [zero], [], null, null],
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s shared nutrition completion',
  trigger => {
    test.each(matrix)(
      '%s',
      async (_label, reply, extraProducts, labels, expectedCode, kcal) => {
        const fixture = await printedMeal(trigger, {
          reply,
          extraProducts,
          labels: async () => labels,
        });
        try {
          await fixture.run();
          const item = (await fixture.saved())?.meal.menuItems.at(-1);
          expect(item).toBeDefined();
          expect(
            item?.foodRef?.kind === 'official_db' ? item.foodRef.code : null,
          ).toBe(expectedCode);
          expect(item?.nutrientsPerServing.energyKcal).toBe(kcal);
          expect(item?.enteredQuantity).toBeUndefined();
          if (expectedCode) {
            expect(item?.servingAmount).toBe(
              expectedCode === jelly[0] ? 10 : 200,
            );
            expect(item?.servingUnit).toBe(
              expectedCode === jelly[0] ? 'g' : 'ml',
            );
          }
        } finally {
          fixture.close();
        }
      },
    );
  },
);

test.each([
  '사진에서 본 음식 이름을 정리했습니다.',
  '목록을 보여 드립니다 A. C. E.',
  '참고 A. C. E.',
  'This is not a menu A. C. E.',
])('initials do not turn genuine prose into a menu: %s', reply => {
  expect(parseMealMenuRecognitionReply(reply).status).toBe('not_found');
});

test('manual Food Search still offers both forms and accepts punctuation', async () => {
  const fixture = localPackagedFoodReference(undefined, [
    strongest,
    approximate,
    alternate,
    jelly,
    zero,
  ]);
  try {
    const results = await searchMealFoods(
      { listCustomFoods: async () => [], openReference: fixture.open },
      '비타500 A. C. E.',
      'all',
    );
    const codes = results.flatMap(row =>
      row.kind === 'public' ? [row.food.code] : [],
    );
    expect(codes).toEqual(expect.arrayContaining([strongest[0], jelly[0]]));
  } finally {
    fixture.close();
  }
});
