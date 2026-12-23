import '../../../test-support/mocks/safeArea';
import { act, render, renderHook, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import {
  displayTransitions,
  installDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { DietMenuAnalysisContext } from '../../diet/dietMenuAnalysisPorts';
import { createDietSession } from '../../diet/dietSession';
import type { MealMenuRecognitionGate } from '../../diet/mealMenuRecognitionGate';
import {
  fakeDietMenuAnalysis,
  passedGate,
} from '../../diet/testSupport/dietMenuAnalysisSupport';
import { useDietMenuFind } from '../../diet/useDietMenuFind';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { AppRetainedConversationTab } from '../AppRetainedConversationTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { useRootTabPresentation } from '../RetainedRootTabPresentation';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('an opened Diet tab ignores a failing protection proof through every phase and lock', async () => {
  const f = await createHarness();
  const commits = monitorDisplayCommits(f.root('diet'));
  const view = await render(commits.tree);
  try {
    const card = `diet-meal-card-meal-${f.photo.id}`;
    const before = await screen.findByTestId(card);
    f.confirmAvailable.mockResolvedValue(false);
    const check = () => {
      expect(screen.getByTestId(card)).toBe(before);
      expect(screen.queryByRole('alert')).toBeNull();
    };
    commits.watch(check);
    for (const step of displayTransitions) {
      await act(async () => {
        if (step === 'lock' || step === 'unlock') f[step]();
        else f.phase(step);
      });
      check();
    }
    expect(commits.stop()).toBeGreaterThan(0);
    expect(f.days).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a failed proof right after a data clear shows Retry and recovers on return by itself', async () => {
  const f = await createHarness();
  const view = await render(f.root('diet'));
  try {
    await screen.findByTestId('diet-meals');
    f.confirmAvailable.mockResolvedValueOnce(false);
    await act(async () => notifyLocalDataCleared());
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByTestId('diet-screen')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(1);
    await act(async () => f.phase('inactive'));
    await act(async () => f.phase('active'));
    expect(await screen.findByTestId('diet-screen')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
    f.close();
  }
});

describe('menu find on the nested meal detail', () => {
  const transitions = installDisplayTransitions();

  test('it is outside the retained root, so phases and locks do not refuse its push', async () => {
    const check = deferred<MealMenuRecognitionGate>();
    const analysis = fakeDietMenuAnalysis({ gate: passedGate() });
    const session = createDietSession('2026-12-07');
    const actions = {
      route: { name: 'diet-meal', key: 'meal' },
      push: jest.fn(() => ({ name: 'diet-menu-analysis', key: 'analysis' })),
      registerLeaveState: () => () => {},
      ownership: { isCurrent: () => true, subscribe: () => () => {} },
    } as unknown as NavigationRouteActions<AppNavigationRoute>;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <DietMenuAnalysisContext.Provider value={() => analysis}>
        <AppRetainedConversationTab
          actions={actions}
          activeTab="diet"
          isRootDietCurrent={() => AppState.currentState === 'active'}
          renderConversation={(_, body) => body}
        >
          {children}
        </AppRetainedConversationTab>
      </DietMenuAnalysisContext.Provider>
    );
    const view = await renderHook(
      () =>
        useDietMenuFind({
          mealId: 'meal',
          session,
          actions: useRootTabPresentation(actions).actions,
        }),
      { wrapper },
    );
    expect(view.result.current.state.status).toBe('available');
    analysis.check.mockReturnValueOnce(check.promise);
    let finding!: Promise<void>;
    await act(async () => {
      finding = view.result.current.find();
    });
    await transitions(() => {});
    await act(async () => {
      check.resolve(passedGate());
      await finding;
    });
    expect(actions.push).toHaveBeenCalledTimes(1);
    expect(actions.push).toHaveBeenCalledWith('diet-menu-analysis');
  });
});
