import '../../../test-support/mocks/safeArea';
import { waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { readMeal } from '@orot/storage';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import {
  renderAnalysisInNavigationStack,
  setupSixMealsBatchFixture,
  sixReplyApiAdapter,
} from '../testSupport/dietMenuAnalysisCompletionSupport';
import {
  mealPhotoAdapters,
  type MealPhotoAdapter,
} from '../testSupport/mealPhotoAdapters';

afterEach(() => {
  jest.restoreAllMocks();
});

test('completed 6/6 batch returns to Diet root once through real NavigationRouteAdapter', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => buttons?.[0]?.onPress?.());
    const { ports, input } = await f.agreedModel(
      mealPhotoAdapters['Apple on-device']!(),
    );
    const controller = createNavigationController<AppNavigationRoute>('root');
    const backSpy = jest.spyOn(controller, 'requestBack');

    controller.push('diet-review');
    f.session.update({
      analysis: {
        mealIds,
        trigger: 'registration',
        next: 'saved',
        homeNotice: 'deferred-notice',
        gate: { status: 'ready', input },
      },
    });
    controller.replace('diet-menu-analysis');

    const view = await renderAnalysisInNavigationStack(f, ports, controller);
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe('root'),
    );
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(f.session.getState().homeNotice).toBe('deferred-notice');
    for (const id of mealIds) {
      const stored = await readMeal(f.database, id);
      expect(stored?.meal.menuItems.map(m => m.name)).toEqual([
        '김치찌개',
        '계란말이',
      ]);
    }
    await view.unmount();
  } finally {
    f.end();
  }
});

test('single-meal detail flow returns to diet-meal once through real NavigationRouteAdapter', async () => {
  const { f, mealIds } = await setupSixMealsBatchFixture();
  try {
    const { ports, input } = await f.agreedModel(
      mealPhotoAdapters['Apple on-device']!(),
    );
    const controller = createNavigationController<AppNavigationRoute>('root');
    controller.push('diet-meal');
    f.session.update({
      openMealId: mealIds[0]!,
      analysis: {
        mealIds: [mealIds[0]!],
        trigger: 'manual',
        next: 'detail',
        gate: { status: 'ready', input },
      },
    });
    controller.push('diet-menu-analysis');

    const view = await renderAnalysisInNavigationStack(f, ports, controller);
    await waitFor(() =>
      expect(controller.getSnapshot().currentRoute.name).toBe('diet-meal'),
    );
    expect(f.session.getState().menuResult).toMatchObject({
      mealId: mealIds[0]!,
      added: 2,
      trigger: 'manual',
    });
    await view.unmount();
  } finally {
    f.end();
  }
});

test('all five model types complete 6/6 batch identically through real NavigationRouteAdapter', async () => {
  const adapters: Record<string, () => MealPhotoAdapter> = {
    'Apple on-device': () => mealPhotoAdapters['Apple on-device']!(),
    'Apple Private Cloud Compute': () =>
      mealPhotoAdapters['Apple Private Cloud Compute']!(),
    'ChatGPT Plan': () => mealPhotoAdapters['ChatGPT Plan']!(),
    'Claude API': () => sixReplyApiAdapter('anthropic-api'),
    'Gemini API': () => sixReplyApiAdapter('gemini-api'),
  };
  const results: Record<
    string,
    { title: string; summary?: string; route: string }
  > = {};
  for (const [name, create] of Object.entries(adapters)) {
    const { f, mealIds } = await setupSixMealsBatchFixture();
    try {
      let title = '';
      let summary: string | undefined;
      jest.spyOn(Alert, 'alert').mockImplementation((t, m, buttons) => {
        title = String(t);
        summary = m;
        buttons?.[0]?.onPress?.();
      });
      const { ports, input } = await f.agreedModel(create());
      const controller = createNavigationController<AppNavigationRoute>('root');
      controller.push('diet-review');
      f.session.update({
        analysis: {
          mealIds,
          trigger: 'registration',
          next: 'saved',
          gate: { status: 'ready', input },
        },
      });
      controller.replace('diet-menu-analysis');
      const view = await renderAnalysisInNavigationStack(f, ports, controller);
      await waitFor(() =>
        expect(controller.getSnapshot().currentRoute.name).toBe('root'),
      );
      results[name] = {
        title,
        summary,
        route: controller.getSnapshot().currentRoute.name,
      };
      await view.unmount();
    } finally {
      jest.restoreAllMocks();
      f.end();
    }
  }
  const expected = {
    title: '식사 6개를 저장했어요.',
    summary: '메뉴도 찾아 넣었어요. 맞는지 확인해 주세요.',
    route: 'root',
  };
  for (const name of Object.keys(adapters)) {
    expect(results[name]).toEqual(expected);
  }
});
