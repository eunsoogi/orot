import { localPackagedFoodReference } from '../../diet/testSupport/localPackagedFoodReference';
import { readManualNutritionLexicalAlias } from '../manualNutritionLexicalAlias';
import type { NutritionReferenceSqlValue } from '../nutritionReferenceQuery';

const original = '트러플 오징어젓갈';
const version = 'kr-food-2099-01-01';

test('the public exact spelling probe does not admit flattened marks or variants', async () => {
  const fixture = localPackagedFoodReference(undefined, [
    ['marked', '트러플 오징어젓+', null, 9700, 1],
    ['bracketed', '트러플 오징어젓 (제로)', null, 5500, 1],
    ['exact', '트러플   오징어젓', null, 8100, 1],
  ]);
  const execute = jest.fn(
    async (sql: string, parameters?: NutritionReferenceSqlValue[]) =>
      fixture.execute(sql, parameters),
  );
  try {
    const raw = await (await fixture.open()).search('트러플 오징어젓');
    expect(raw.slice(0, 3).map(row => row.code)).toEqual([
      'marked',
      'bracketed',
      'exact',
    ]);
    await expect(
      readManualNutritionLexicalAlias({ execute }, version, original),
    ).resolves.toMatchObject([
      {
        code: 'exact',
        name: '트러플   오징어젓',
        kind: 'raw',
        dataVersion: version,
        nutrients: { energyKcal: 81 },
      },
    ]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.stringContaining(
        'INDEXED BY food_search_name WHERE f.search_name = ?',
      ),
      ['트러플오징어젓'],
    );
  } finally {
    fixture.close();
  }
});

test.each([
  original + '+',
  '트러플 (오징어젓갈)',
  '트러플오징어젓갈',
  '트러플 오징어젓갈 오징어젓갈',
  '오징어젓갈맛 젤리',
  '아이스 커피',
])('does not make a supplemental query for %s', async input => {
  const execute = jest.fn(async () => ({ rows: [] }));
  await expect(
    readManualNutritionLexicalAlias({ execute }, version, input),
  ).resolves.toEqual([]);
  expect(execute).not.toHaveBeenCalled();
});

test('an optional database failure or a retired lifetime supplies no candidates', async () => {
  const unavailable = jest.fn(async () => {
    throw new Error('Synthetic optional read failure');
  });
  await expect(
    readManualNutritionLexicalAlias(
      { execute: unavailable },
      version,
      original,
    ),
  ).resolves.toEqual([]);
  expect(unavailable).toHaveBeenCalledTimes(1);

  const controller = new AbortController();
  const code = jest.fn(() => 'retired');
  const execute = jest.fn(async () => {
    controller.abort();
    return {
      rows: [
        {
          kind: 1,
          tier: 4,
          name: '트러플 오징어젓',
          get code() {
            return code();
          },
        },
      ],
    };
  });
  await expect(
    readManualNutritionLexicalAlias(
      { execute },
      version,
      original,
      controller.signal,
    ),
  ).resolves.toEqual([]);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(code).not.toHaveBeenCalled();
});
