import '../testSupport/mockMealPhotoNative';
import { emptyMealNutrients } from '@orot/domain';
import {
  createCustomFood,
  markMealDeleted,
  readMeal,
  updateMeal,
} from '@orot/storage';
import type { ConversationPhotoReply } from '../../aiFeatures/integration/conversationModelPhotoInput';
import { nutritionReferenceFoodFromRow } from '../../nutritionReference/nutritionReferenceSearch';
import { mealFoodSnapshot } from '../mealFoodSnapshot';
import { renameMenuItem } from '../mealEdits';
import { mealPhotoNative } from '../mealPhotoNative';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { readMealMenuExamples } from '../mealMenuExamples';
import { runMealMenuRecognition } from '../mealMenuRecognition';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import { fakeNative } from '../testSupport/dietTestSupport';
import {
  fakePhotoInput,
  lookupFixture,
  lookupNow,
} from '../testSupport/mealMenuRecognitionTestSupport';
const food = (name: string, code: string) =>
  nutritionReferenceFoodFromRow(
    {
      name,
      code,
      kind: 0,
      tier: 0,
      serving_reference: '100g',
      nutrient_basis: '100g',
      energy_kcal: 8300,
    },
    'kr-food-2099-01-01',
  );
async function fixture() {
  const f = await lookupFixture();
  const known = food('계란김밥류', 'example-b');
  const ordinary = food('참치김밥류', 'example-a');
  const menu = {
    ...mealFoodSnapshot({ kind: 'public', food: known }),
    portion: 2,
  };
  const first = await f.addMeal('example-1', { menu: [menu] });
  const second = await f.addMeal('example-2', { menu: [menu] });
  await f.addMeal('ai', { menu: [{ ...menu, nameSource: 'ai' }] });
  await f.addMeal('multiple-photos', { menu: [menu], photos: 2 });
  await f.addMeal('multiple-menus', { menu: [menu, menu] });
  const target = await f.addMeal('target');
  const ids = [first.photos[0]!.id, second.photos[0]!.id];
  const match = jest.fn(async (_target: string, candidates: string[]) =>
    candidates.map(id => ({ id, distance: 0.1 })),
  );
  jest
    .mocked(mealPhotoNative)
    .mockReturnValue(fakeNative({ matchMealPhotoExamples: match }).native);
  // No direct All hit; exact saved titles must still verify independently.
  const search = jest.fn(async (query: string) => {
    if (query === known.name) return [known];
    if (query === ordinary.name) return [ordinary];
    if (query === '김밥류' || query.startsWith('합성')) return [];
    return [ordinary, known];
  });
  const resolveCatalog = createMealMenuCatalogResolver(async () => ({
    search,
  }));
  async function run(reply: ConversationPhotoReply) {
    const model = fakePhotoInput(() => reply);
    await f.consent.grant(recognitionTarget(model.input));
    await runMealMenuRecognition({
      mealIds: ['target'],
      photoInput: model.input,
      consent: f.consent,
      store: f.store,
      photos: f.photoSource,
      resolveCatalog,
      signal: new AbortController().signal,
      isCurrent: () => true,
      now: () => lookupNow,
    });
    return model;
  }
  return { ...f, known, ordinary, first, second, target, ids, match, run };
}
test.each(['없음', '김밥류'])(
  'uses two manual visual examples only after the normal responder (%s)',
  async text => {
    const f = await fixture();
    try {
      const model = await f.run({ status: 'text', text });
      expect(f.match.mock.calls).toEqual([
        [f.target.photos[0]!.id, expect.arrayContaining(f.ids)],
      ]);
      expect((await readMeal(f.database, 'target'))!.meal.menuItems).toEqual([
        expect.objectContaining({
          name: f.known.name,
          nameSource: 'ai',
          foodRef: expect.objectContaining({ code: f.known.code }),
          portion: 1,
        }),
      ]);
      expect(model.send).toHaveBeenCalledTimes(1);
      const [request] = model.send.mock.calls[0]!;
      expect(request.jpegBase64s).toHaveLength(1);
      expect(request.prompt).not.toContain(f.known.name);
      expect(request.prompt).not.toContain(f.ids[0]);
      expect(
        await readMealMenuExamples(f.database, 'other-meal', 'unused'),
      ).toHaveLength(2);
    } finally {
      f.close();
    }
  },
);
test('a correction or deletion while matching removes stale history at the write boundary', async () => {
  const f = await fixture();
  try {
    await createCustomFood(f.database, {
      id: '00000000-0000-4000-9000-000000000900',
      // An All hit suppresses visual history; keep this fixture on the no-hit path.
      name: '합성 독립 보리차',
      servingLabel: '100g',
      servingAmount: 100,
      servingUnit: 'g',
      nutrients: { ...emptyMealNutrients(), energyKcal: 250 },
      source: 'user_custom',
      estimatedBy: null,
      createdAt: lookupNow,
      updatedAt: lookupNow,
      lastUsedAt: null,
    });
    f.match.mockImplementationOnce(async () => {
      await updateMeal(f.database, { ...f.first.meal, menuItems: [] });
      await markMealDeleted(f.database, 'example-2', lookupNow);
      return f.ids.map(id => ({ id, distance: 0.1 }));
    });
    await f.run({ status: 'text', text: '김밥류' });
    expect(f.match).toHaveBeenCalledTimes(1);
    expect((await readMeal(f.database, 'target'))!.meal.menuItems).toEqual([
      expect.objectContaining({
        name: '김밥류',
        foodRef: null,
        nutrientsPerServing: expect.objectContaining({ energyKcal: null }),
      }),
    ]);
    expect(
      await readMealMenuExamples(f.database, 'other-meal', 'unused'),
    ).toHaveLength(0);
  } finally {
    f.close();
  }
});
test('never overrides an exact distinct result or rescues a provider refusal', async () => {
  const f = await fixture();
  try {
    await f.run({ status: 'failed', reason: 'refused' });
    expect(f.match).not.toHaveBeenCalled();
    const exact = f.ordinary.name;
    await f.run({ status: 'text', text: exact });
    expect((await readMeal(f.database, 'target'))!.meal.menuItems).toEqual([
      expect.objectContaining({
        name: exact,
        foodRef: expect.objectContaining({ code: f.ordinary.code }),
      }),
    ]);
  } finally {
    f.close();
  }
});
test.each([
  'renamed aliases',
  'conflicting canonical codes',
  'conflicting close alias',
  'far conflicting alias',
  'same-code alias is not a second vote',
] as const)(
  'uses ordinary recognition unless canonical votes agree without a nearby conflict: %s',
  async scenario => {
    const f = await fixture();
    try {
      if (scenario === 'renamed aliases') {
        for (const saved of [f.first, f.second]) {
          const renamed = renameMenuItem(
            saved.meal,
            0,
            '합성 수정 이름',
            lookupNow,
          );
          if (typeof renamed === 'string') throw new Error(renamed);
          expect(renamed.menuItems[0]?.foodRef).toEqual(
            saved.meal.menuItems[0]?.foodRef,
          );
          await updateMeal(f.database, renamed);
        }
      } else if (scenario === 'same-code alias is not a second vote') {
        const renamed = renameMenuItem(
          f.second.meal,
          0,
          '합성 같은 품목 별칭',
          lookupNow,
        );
        if (typeof renamed === 'string') throw new Error(renamed);
        await updateMeal(f.database, renamed);
      } else {
        const original = f.first.meal.menuItems[0]!;
        const conflicting = {
          ...original,
          name:
            scenario === 'conflicting canonical codes'
              ? original.name
              : '합성 다른 음식 별칭',
          foodRef: {
            kind: 'official_db' as const,
            code: f.ordinary.code,
            dataVersion: f.ordinary.dataVersion,
          },
        };
        const other = await f.addMeal('example-conflict', {
          menu: [conflicting],
        });
        expect(other.photos).toHaveLength(1);
      }
      const far = scenario === 'far conflicting alias';
      if (far)
        f.match.mockImplementationOnce(async (_target, ids) =>
          ids.map(id => ({ id, distance: f.ids.includes(id) ? 0.1 : 0.3 })),
        );
      await f.run({ status: 'text', text: '김밥류' });
      if (
        scenario === 'renamed aliases' ||
        scenario === 'same-code alias is not a second vote'
      )
        expect(f.match).not.toHaveBeenCalled();
      else expect(f.match).toHaveBeenCalledTimes(1);
      expect((await readMeal(f.database, 'target'))!.meal.menuItems).toEqual([
        expect.objectContaining({
          name: far ? f.known.name : '김밥류',
          foodRef: far ? expect.objectContaining({ code: f.known.code }) : null,
          ...(!far && {
            nutrientsPerServing: expect.objectContaining({ energyKcal: null }),
          }),
        }),
      ]);
    } finally {
      f.close();
    }
  },
);
