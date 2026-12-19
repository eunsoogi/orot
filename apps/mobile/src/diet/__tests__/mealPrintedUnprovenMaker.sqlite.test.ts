import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const regular = ['regular', '빙그레 바나나맛 우유', 9, 8700] as const;
const noAdded = [
  'no-added-fixture',
  '빙그레 무가당 바나나맛우유',
  9,
  5300,
] as const;
const otherMaker = ['other-maker', '푸른샘 바나나맛 우유', 5, 6500] as const;

// Text retained from two public package images. The competing manufacturer
// and no-added catalog row below are only fixture data.
const cases = [
  ['manual', ['8빙그레', 'Snorst', '바나나맛우유']],
  ['registration', ['8빙그레', 'Snorst', '바나나맛우유']],
  ['manual', ['G빙그레 무가당', '바나나맛우유']],
  ['registration', ['G빙그레 무가당', '바나나맛우유']],
] as const;

test.each(cases)(
  '%s preserves the bare recognized title under unsupported separate maker text (%j)',
  async (trigger, lines) => {
    const fixture = await printedMeal(trigger, {
      reply: '바나나맛우유',
      extraProducts: [otherMaker, regular, noAdded],
      labels: async () => lines,
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: '바나나맛우유',
          nutritionSource: 'official_db',
          foodRef: { kind: 'official_db', code: otherMaker[0] },
          nutrientsPerServing: { energyKcal: 19.5 },
          servingAmount: 30,
          servingUnit: 'g',
          portion: 1,
        },
      ]);
      expect(fixture.example).not.toHaveBeenCalled();
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(lines[0]);
    } finally {
      fixture.close();
    }
  },
);

test.each([
  { badge: 'G빙그레 무가당', selected: 'regular' },
  { badge: '초록나라 옥수수', selected: 'regular' },
])(
  'a separate modifier cannot change the exact variant returned by All: $badge',
  async ({ badge, selected }) => {
    const fixture = await printedMeal('manual', {
      reply: '바나나맛우유',
      extraProducts: [regular, noAdded],
      labels: async () => [badge, '바나나맛우유'],
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: '바나나맛우유',
          foodRef: { kind: 'official_db', code: selected },
          nutritionSource: 'official_db',
          nutrientsPerServing: { energyKcal: 26.1 },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each([
  { alternative: otherMaker, selected: 'regular' },
  { alternative: noAdded, selected: 'regular' },
])(
  'separate photos never license a maker or transfer a modifier: $alternative',
  async ({ alternative, selected }) => {
    const fixture = await printedMeal('registration', {
      reply: '바나나맛우유',
      extraProducts: [regular, alternative],
      photos: 2,
      groups: async ids =>
        packageLabelGroupsFixture(ids, [['빙그레 무가당'], ['바나나맛우유']]),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: '바나나맛우유',
          foodRef: { kind: 'official_db', code: selected },
          nutrientsPerServing: { energyKcal: 26.1 },
        },
      ]);
    } finally {
      fixture.close();
    }
  },
);

test.each([0, 1, 2])(
  'an exact unbranded reference (kind %i) remains eligible despite competing maker names',
  async kind => {
    const fixture = await printedMeal('manual', {
      reply: '바나나맛우유',
      extraProducts: [
        regular,
        otherMaker,
        ['exact-unbranded', '바나나맛우유', null, 9100, kind],
      ],
      labels: async () => ['8빙그레', '바나나맛우유'],
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        { name: '바나나맛우유', foodRef: { code: 'exact-unbranded' } },
      ]);
    } finally {
      fixture.close();
    }
  },
);
