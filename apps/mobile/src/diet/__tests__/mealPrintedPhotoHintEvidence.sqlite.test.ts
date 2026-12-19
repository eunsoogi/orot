import { packageLabelGroupsFixture } from '../testSupport/packageLabelGroupsFixture';
import { printedMeal } from '../testSupport/printedMealCatalogFixture';

const branded = '푸른샘 딸기 요구르트';
const other = '달빛뜰 딸기 요구르트';
const zero = '푸른샘 딸기 제로 요구르트';
const marker = ' [상표=푸른샘]';
const decoys = Array.from({ length: 8 }, (_, i) => '보관 안내 ' + i);

test.each([
  ['tagged first', branded + marker, [decoys, [other]]],
  ['tagged last', branded + marker, [[other], decoys]],
  ['bare recognized brand', branded, [[other]]],
  ['bare joined recognized brand', '푸른샘딸기요구르트', [[other]]],
  ['different sugar variant', zero + marker, [[branded]]],
  ['bare different sugar variant', zero, [[branded]]],
] as const)(
  'does not invent an official identity from %s',
  async (_case, reply, lines) => {
    const fixture = await printedMeal('manual', {
      reply,
      photos: lines.length,
      groups: async ids => packageLabelGroupsFixture(ids, lines),
    });
    try {
      await fixture.run();
      expect((await fixture.saved())?.meal.menuItems).toMatchObject([
        {
          name: reply.replace(marker, ''),
          foodRef: null,
          nutritionSource: null,
        },
      ]);
      expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
      expect(fixture.example).not.toHaveBeenCalled();
      expect(fixture.photo.requests).toHaveLength(1);
      expect(JSON.stringify(fixture.photo.requests)).not.toContain(other);
    } finally {
      fixture.close();
    }
  },
);

test('a conflicting model hint does not disable an independent unhinted menu', async () => {
  const fixture = await printedMeal('registration', {
    reply: branded + marker + '\n바나나',
    groups: async ids => packageLabelGroupsFixture(ids, [[other]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: null, nutritionSource: null },
      { name: '바나나' },
    ]);
    expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
  } finally {
    fixture.close();
  }
});

test('a real matching printed hint continues to use the exact official row', async () => {
  const fixture = await printedMeal('manual', {
    reply: branded + marker,
    groups: async ids => packageLabelGroupsFixture(ids, [[branded]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: { code: 'blue-spring-original' } },
    ]);
    expect(fixture.packageLabelGroups).toHaveBeenCalledTimes(1);
  } finally {
    fixture.close();
  }
});

test('unrelated generic catalog matches cannot crowd out a unique exact printed product', async () => {
  const alternatives = Array.from(
    { length: 40 },
    (_, index) =>
      [
        'other-package-' + index,
        '과일 ' + index + ' 요구르트',
        6,
        6000,
      ] as const,
  );
  const fixture = await printedMeal('manual', {
    extraProducts: alternatives,
    labels: async () => [branded],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: { code: 'blue-spring-original' } },
    ]);
  } finally {
    fixture.close();
  }
});

test('an exact hinted claim cannot select one labeled SKU if a rival is also present', async () => {
  const fixture = await printedMeal('manual', {
    reply: branded + marker,
    photos: 2,
    groups: async ids => packageLabelGroupsFixture(ids, [[branded], [other]]),
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('omitted inadmissible OCR evidence is not silent absence of a rival', async () => {
  const fixture = await printedMeal('manual', {
    reply: branded + marker,
    groups: async ids => [{ photoId: ids[0]!, lines: [], complete: false }],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: null, nutritionSource: null },
    ]);
  } finally {
    fixture.close();
  }
});

test('a transient catalog error does not turn contrary print into a guessed SKU on reopen', async () => {
  const fixture = await printedMeal('manual', {
    reply: branded + marker,
    failFirstReferenceOpen: true,
    labels: async () => [other],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: null, nutritionSource: null },
    ]);
    expect(fixture.openReference).toHaveBeenCalledTimes(1);
  } finally {
    fixture.close();
  }
});

test('a failed manufacturer check cannot reauthorize a bare brand through ordinary ranking', async () => {
  const fixture = await printedMeal('manual', {
    reply: branded,
    failFirstReferenceSearch: true,
    labels: async () => [other],
  });
  try {
    await fixture.run();
    expect((await fixture.saved())?.meal.menuItems).toMatchObject([
      { name: branded, foodRef: null, nutritionSource: null },
    ]);
    expect(fixture.openReference).toHaveBeenCalledTimes(1);
  } finally {
    fixture.close();
  }
});
