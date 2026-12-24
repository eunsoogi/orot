import '../../../test-support/mocks/navigationLeaveRegistration';
import '../../../test-support/mocks/safeArea';
import '../testSupport/mockMealPhotoNative';
import '../testSupport/mockMealSessionDate';
import { AppState, type AppStateStatus } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { createDietRepository } from '../dietRepository';
import { DietHomeScreen } from '../testSupport/dietHomeScreen';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import { MealCardMenuPills } from '../MealCardMenuPills';
import { MealDetailRoute } from '../MealDetailRoute';
import { MealReviewRoute } from '../MealReviewRoute';
import { agreeToMealMenuAutoAnalysis } from '../mealMenuAutoAnalysisSetting';
import { createMealMenuCatalogResolver } from '../mealMenuCatalog';
import { recognitionTarget } from '../mealMenuRecognitionGate';
import { mealPhotoNative } from '../mealPhotoNative';
import { suggestMealDrafts } from '../mealRegistration';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';
import { preparedPhoto, storedResult } from '../testSupport/dietTestSupport';
import { localPackagedFoodReference } from '../testSupport/localPackagedFoodReference';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

jest.mock('../dietPrompts', () => ({
  chooseAddPhotoSource: jest.fn(async () => 'album'),
  askForAnotherShot: jest.fn(async () => false),
  explainCameraDenied: jest.fn(async () => false),
  confirmMealDeletion: jest.fn(async () => true),
  announceMealsSaved: jest.fn(async () => undefined),
}));

const ramenName = '매콤 해물 라면 (합성 긴 메뉴 이름 테스트)';
const nullName = '영양 미등록 합성 국';
const rows = [
  ['entry-ramen', ramenName, null, 12000, 0, '400g', '400g'],
  ['entry-null', nullName, null, null, 0, '200g', '200g'],
] as const;

async function createHarness() {
  const ui = await dietScreenFixture('2026-12-07');
  ui.actions.push.mockImplementation(name => ({ name, key: name }));
  const meals = await lookupFixture();
  const catalog = localPackagedFoodReference(undefined, rows);
  jest.mocked(mealPhotoNative).mockReturnValue(ui.native);
  const reply = `${ramenName}\n${nullName}\n미연결 합성 라벨`;
  const photo = appleImageInputFixture({
    reply: async () => ({ text: reply }),
  });
  const input = await resolveFeaturePhotoInput(photo.onDevice);
  if (input.status !== 'supported') throw new Error(input.status);
  await agreeToMealMenuAutoAnalysis({
    store: meals.setting,
    consent: meals.consent,
    target: recognitionTarget(input),
  });
  const analysis = createDietMenuAnalysisPorts({
    resolveSelected: async () => photo.onDevice,
    setting: meals.setting,
    consent: meals.consent,
    store: meals.store,
    photos: meals.photoSource,
    resolveCatalog: createMealMenuCatalogResolver(catalog.open),
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
  const repository = createDietRepository(
    async () => meals.database,
    ui.native,
  );
  const wrap = (node: React.ReactElement) => (
    <DietProviders
      repository={repository}
      session={ui.session}
      analysis={analysis}
    >
      {node}
    </DietProviders>
  );
  const finish = async (view: Awaited<ReturnType<typeof render>>) => {
    await view.rerender(wrap(<DietMenuAnalysisRoute actions={ui.actions} />));
    await waitFor(() => expect(ui.actions.onBack).toHaveBeenCalled());
  };
  const close = () => {
    catalog.close();
    meals.close();
    ui.close();
  };
  return { ui, meals, repository, wrap, finish, close };
}

test('home, review, and detail entries save identical All-search snapshots', async () => {
  const runEntry = async (entry: 'home' | 'review' | 'detail') => {
    const h = await createHarness();
    try {
      let mealId: string;
      let view: Awaited<ReturnType<typeof render>>;
      if (entry === 'home') {
        view = await render(h.wrap(<DietHomeScreen actions={h.ui.actions} />));
        await screen.findByTestId('diet-empty');
        h.ui.enqueue([storedResult('a', '2026-12-07T08:10:00')]);
        await fireEvent.press(screen.getByTestId('diet-add'));
        await waitFor(() =>
          expect(h.ui.actions.push).toHaveBeenCalledWith('diet-meal'),
        );
        mealId = h.ui.session.getState().openMealId!;
        await view.rerender(h.wrap(<MealDetailRoute actions={h.ui.actions} />));
        await waitFor(() =>
          expect(h.ui.actions.push).toHaveBeenLastCalledWith(
            'diet-menu-analysis',
          ),
        );
      } else if (entry === 'review') {
        const photos = [
          preparedPhoto('b', '2026-12-07T03:00:00.000Z'),
          preparedPhoto('c', '2026-12-07T10:00:00.000Z'),
        ];
        h.ui.store(...photos.map(p => p.id));
        h.ui.session.update({
          review: {
            drafts: suggestMealDrafts(photos),
            registered: 0,
            failures: [],
          },
        });
        view = await render(h.wrap(<MealReviewRoute actions={h.ui.actions} />));
        await fireEvent.press(await screen.findByTestId('diet-review-save'));
        await waitFor(() =>
          expect(h.ui.actions.replace).toHaveBeenCalledWith(
            'diet-menu-analysis',
          ),
        );
        mealId = h.ui.session.getState().analysis!.mealIds[0]!;
      } else {
        mealId = 'detail-meal';
        await h.meals.addMeal(mealId, { photos: 1 });
        h.ui.session.update({ openMealId: mealId });
        view = await render(h.wrap(<MealDetailRoute actions={h.ui.actions} />));
        await fireEvent.press(await screen.findByTestId('diet-meal-ai-menu'));
        await waitFor(() =>
          expect(h.ui.actions.push).toHaveBeenCalledWith('diet-menu-analysis'),
        );
      }
      await h.finish(view);
      await view.unmount();
      return (await h.repository.readMeal(mealId))!.meal.menuItems;
    } finally {
      h.close();
    }
  };
  const [home, review, detail] = [
    await runEntry('home'),
    await runEntry('review'),
    await runEntry('detail'),
  ];
  expect(home).toEqual(review);
  expect(home).toEqual(detail);
  expect(home).toMatchObject([
    {
      foodRef: { kind: 'official_db', code: 'entry-ramen' },
      nutrientsPerServing: { energyKcal: 480 },
    },
    {
      foodRef: { kind: 'official_db', code: 'entry-null' },
      nutrientsPerServing: { energyKcal: null },
    },
    { foodRef: null, nutritionSource: null },
  ]);
});

test('keeps linked menus and accessibility labels across reopen and AppState changes', async () => {
  const listeners: ((state: AppStateStatus) => void)[] = [];
  const spy = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_t, l) => {
      listeners.push(l as (state: AppStateStatus) => void);
      return { remove: jest.fn() };
    });
  const h = await createHarness();
  const mealId = 'retained-meal';
  try {
    await h.meals.addMeal(mealId, { photos: 1 });
    h.ui.session.update({ openMealId: mealId });
    const view = await render(
      h.wrap(<MealDetailRoute actions={h.ui.actions} />),
    );
    await fireEvent.press(await screen.findByTestId('diet-meal-ai-menu'));
    await waitFor(() =>
      expect(h.ui.actions.push).toHaveBeenCalledWith('diet-menu-analysis'),
    );
    await h.finish(view);
    await view.rerender(h.wrap(<MealDetailRoute actions={h.ui.actions} />));
    expect(
      await screen.findByTestId('diet-meal-menu-item-0'),
    ).toHaveDisplayValue(ramenName);
    expect(
      screen.getByTestId('diet-meal-total-macro-energyKcal'),
    ).toHaveTextContent(/^열량\s*480 kcal$/);
    expect(screen.getByTestId('diet-meal-menu-link-food-2')).toHaveProp(
      'accessibilityLabel',
    );
    expect(screen.getByTestId('diet-meal-menu-serving-0')).toHaveProp(
      'accessibilityLabel',
    );
    await act(async () => {
      for (const next of ['inactive', 'background', 'active'] as const)
        listeners.forEach(listener => listener(next));
    });
    expect(screen.getByTestId('diet-meal-menu-item-0')).toHaveDisplayValue(
      ramenName,
    );
    expect(
      screen.getByTestId('diet-meal-total-macro-energyKcal'),
    ).toHaveTextContent(/^열량\s*480 kcal$/);
    await view.unmount();
    const saved = (await h.repository.readMeal(mealId))!.meal.menuItems;
    const pills = await render(<MealCardMenuPills items={saved} />);
    expect(pills.getByText(`${ramenName} 1인분`)).toBeVisible();
    expect(pills.getByText(`${nullName} 1인분`)).toBeVisible();
    await pills.unmount();
  } finally {
    spy.mockRestore();
    h.close();
  }
});
