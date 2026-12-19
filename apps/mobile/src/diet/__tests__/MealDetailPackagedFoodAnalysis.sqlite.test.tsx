import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietRepository } from '../dietRepository';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import { MealDetailRoute } from '../MealDetailRoute';
import { manualMenuItem } from '../mealEdits';
import { mealPhotoNative } from '../mealPhotoNative';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

test.each([
  ['onDevice', 'on-device', '포테도치 (농심 감자칩)'],
  ['privateCloud', 'private-cloud-compute', '포테도치 [상표=포테도치]'],
] as const)(
  'existing meal detail persists canonical public nutrition through %s native-shaped analysis',
  async (selected, expectedRoute, raw) => {
    const ui = await dietScreenFixture();
    const meals = await lookupFixture();
    const catalog = localPackagedFoodReference();
    const manual = manualMenuItem('기존 수기 메뉴');
    const mealId = 'synthetic-existing-meal';
    await meals.addMeal(mealId, { photos: 3, menu: [manual] });
    jest.mocked(mealPhotoNative).mockReturnValue(ui.native);
    ui.session.update({ openMealId: mealId });
    const photo = appleImageInputFixture({
      reply: async () => ({ text: `${raw}\n새우깡\n콘스낵` }),
    });
    const selectedAi = photo[selected];
    const input = await resolveFeaturePhotoInput(selectedAi);
    if (input.status !== 'supported') throw new Error(input.status);
    await meals.consent.grant(recognitionTarget(input));
    const analysis = createDietMenuAnalysisPorts({
      resolveSelected: async () => selectedAi,
      setting: meals.setting,
      consent: meals.consent,
      store: meals.store,
      photos: meals.photoSource,
      fence: () => () => true,
      subscribeModel: () => () => undefined,
      resolveCatalog: createMealMenuCatalogResolver(catalog.open),
    });
    const repository = createDietRepository(
      async () => meals.database,
      ui.native,
    );
    const page = (run = false) => (
      <DietProviders
        repository={repository}
        session={ui.session}
        analysis={analysis}
      >
        {run ? (
          <DietMenuAnalysisRoute actions={ui.actions} />
        ) : (
          <MealDetailRoute actions={ui.actions} />
        )}
      </DietProviders>
    );
    const view = await render(page());
    try {
      await fireEvent.press(await screen.findByTestId('diet-meal-ai-menu'));
      await waitFor(() =>
        expect(ui.actions.push).toHaveBeenCalledWith('diet-menu-analysis'),
      );
      expect(ui.session.getState().analysis).toMatchObject({
        trigger: 'manual',
        next: 'detail',
        gate: { status: 'ready' },
      });
      await view.rerender(page(true));
      await waitFor(() => expect(ui.actions.onBack).toHaveBeenCalledTimes(1));
      await view.rerender(page());
      expect(await screen.findByTestId('diet-menu-result')).toHaveTextContent(
        /메뉴 3개/u,
      );
      expect(photo.requests).toHaveLength(1);
      expect(photo.requests[0]?.route).toBe(expectedRoute);
      const items = (await repository.readMeal(mealId))?.meal.menuItems;
      expect(items).toEqual([
        manual,
        expect.objectContaining({
          name: '포테토칩 오리지널',
          nutritionSource: 'official_db',
          foodRef: expect.objectContaining({ code: 'potato-original' }),
          nutrientsPerServing: expect.objectContaining({ energyKcal: 150 }),
        }),
        expect.objectContaining({
          name: '새우깡',
          nutritionSource: 'official_db',
        }),
        expect.objectContaining({
          name: '콘스낵',
          foodRef: expect.objectContaining({
            kind: 'official_db',
            code: 'corn-branded',
          }),
          nutritionSource: 'official_db',
          servingAmount: 30,
          servingUnit: 'g',
          portion: 1,
          nutrientsPerServing: expect.objectContaining({ energyKcal: 141 }),
        }),
      ]);
      expect(items?.[3]?.enteredQuantity).toBeUndefined();
    } finally {
      await view.unmount();
      catalog.close();
      meals.close();
      ui.close();
    }
  },
);
