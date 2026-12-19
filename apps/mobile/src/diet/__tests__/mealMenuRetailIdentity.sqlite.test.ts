import '../testSupport/mockMealPhotoNative';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';
import { parseMealMenuRecognitionReply } from '../mealMenuRecognitionResponse';

const maker = [17, 5000, 2, '200mL', '200mL', undefined, 15, null, 16] as const;
const brand = ['adj-brand', '광동제약 비타500 A.C.E', ...maker] as const;
const hyphen = ['adj-hyphen', '합성250 A-C', ...maker] as const;
const prettyHyphen = [
  'adj-zz-hyphen',
  '합성250 A‑C',
  4,
  5000,
  2,
  '200mL',
  '200mL',
  undefined,
  15,
  null,
  16,
] as const;
const jellyPack = [
  'adj-jelly-pack',
  '비타500 ACE 소프트 젤리 4개입',
  null,
  30000,
  2,
  '10g',
  '10g',
  undefined,
  18,
  null,
  2,
] as const;
const boxedJelly = [
  'adj-jelly-box',
  '비타500 ACE 소프트 젤리 [4개입]',
  null,
  30000,
  2,
  '10g',
  '10g',
  undefined,
  18,
  null,
  2,
] as const;
const multipliedJelly = [
  'adj-jelly-multipack',
  '비타500 ACE 젤리 10g × 4개입',
  null,
  30000,
  2,
  '10g',
  '10g',
  undefined,
  18,
  null,
  2,
] as const;
const ordinaryDrink = ['adj-plain-drink', '비타500A.C.E', ...maker] as const;
const zeroCarb = [
  'adj-distinct-facts',
  '합성250 A‑C',
  4,
  5001,
  2,
  '200mL',
  '200mL',
  undefined,
  15,
  null,
  16,
] as const;
const brandedJelly = [
  'adj-jelly-maker',
  '푸른샘 요구르트 소프트 젤리',
  5,
  30000,
  2,
  '10g',
  '10g',
  7,
  18,
  null,
  2,
] as const;

describe.each(['manual', 'registration'] as const)(
  '%s adjacent actual sqlite',
  flow => {
    test.each([
      [
        'compact attached brand',
        '광동제약 비타500 A.C.E [상표=광동제약]',
        [brand],
        ['광동제약 비타500 A.C.E 200mL'],
        brand[0],
      ],
      [
        'spaced equivalent brand, same compact code',
        '광동 제약 비타500 A.C.E [상표=광동 제약]',
        [brand],
        ['광동제약 비타500 A.C.E 200mL'],
        brand[0],
      ],
      [
        'spaced equivalent brand, terminal dotted initialism',
        '광동 제약 비타500 A. C. E. [상표=광동 제약]',
        [brand],
        ['광동제약 비타500 A.C.E 200mL'],
        brand[0],
      ],
      [
        'sole typographic hyphen is the same sign',
        '합성250 A-C',
        [prettyHyphen],
        ['합성250 A-C 200mL'],
        prettyHyphen[0],
      ],
      [
        'identical facts with ASCII and nonbreaking hyphen across makers',
        '합성250 A-C',
        [hyphen, prettyHyphen],
        ['합성250 A-C 200mL'],
        hyphen[0],
      ],
      [
        'a weak jelly multipack remains a real source',
        '비타500 ACE',
        [jellyPack],
        [],
        jellyPack[0],
      ],
      [
        'a returned wrapped jelly reference remains selectable',
        '비타500 ACE',
        [boxedJelly],
        [],
        boxedJelly[0],
      ],
      [
        'a returned multiplied jelly measure still describes its source',
        '비타500 ACE',
        [multipliedJelly],
        [],
        multipliedJelly[0],
      ],
      [
        'a lone drink source does not rewrite an explicit jelly title',
        '비타500 ACE 젤리',
        [ordinaryDrink],
        [],
        ordinaryDrink[0],
      ],
      [
        'a printed drink source remains eligible without replacing the novel title',
        '비타500 ACE 젤리',
        [ordinaryDrink],
        ['비타500A.C.E 200mL'],
        ordinaryDrink[0],
      ],
      [
        'compact explicit jelly remains eligible despite a drink hint',
        '비타500 ACE 소프트 젤리 (음료)',
        [jellyPack],
        [],
        jellyPack[0],
      ],
      [
        'conflicting facts at the same size and score retain source order',
        '합성250 A-C',
        [hyphen, zeroCarb],
        ['합성250 A-C 200mL'],
        hyphen[0],
      ],
      [
        'verified jelly multipack remains meaningful',
        '비타500 ACE 소프트 젤리 4개입',
        [jellyPack],
        [],
        jellyPack[0],
      ],
      [
        'the ordinary yogurt wins when a competing jelly merely has its alias',
        '요구르트',
        [brandedJelly],
        [],
        'blue-spring-original',
      ],
      [
        'an alternative in prose is not a detected product',
        '또는 비타500 A. C. E.',
        [brand],
        [],
        null,
      ],
    ] as const)(
      '%s',
      async (description, reply, extraProducts, printed, code) => {
        const f = await printedMeal(flow, {
          reply,
          extraProducts,
          labels: async () => printed,
        });
        try {
          await f.run();
          const item = (await f.saved())?.meal.menuItems.at(-1);
          if (
            description === 'an alternative in prose is not a detected product'
          ) {
            expect(item).toBeUndefined();
            return;
          }
          expect(item).toBeDefined();
          expect(
            item?.foodRef?.kind === 'official_db' ? item.foodRef.code : null,
          ).toBe(code);
          expect(item?.nutrientsPerServing.energyKcal).toBe(
            code === 'blue-spring-original'
              ? 27
              : code === boxedJelly[0] ||
                  code === multipliedJelly[0] ||
                  code === jellyPack[0]
                ? 30
                : 100,
          );
          expect(item?.enteredQuantity).toBeUndefined();
          if (code === ordinaryDrink[0]) expect(item?.name).toBe(reply);
        } finally {
          f.close();
        }
      },
    );
  },
);

test.each([
  '또는 비타500 A. C. E.',
  '예시 비타500 A. C. E.',
  '사진에서 비타500 A. C. E.',
  '예시로 비타500 A. C. E. [상표=예시로]',
  '다른 상표 비타500 A. C. E. [상표=광동 제약]',
])(
  'literal alternatives and references do not signal recognition: %s',
  reply => {
    expect(parseMealMenuRecognitionReply(reply).status).toBe('not_found');
  },
);
