import '../../../test-support/mocks/safeArea';
import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { AppState } from 'react-native';
import { deferred } from '../../../test-support/deferred';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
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
import { AppRetainedConversationTab } from '../AppRetainedConversationTab';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { useRootTabPresentation } from '../RetainedRootTabPresentation';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));

let app: ReturnType<typeof captureDisplayTransitions>;
beforeEach(() => {
  app = captureDisplayTransitions();
});
afterEach(() => app.restore());

/** The meal detail is a nested route, so the retained Diet root does not wrap it. */
async function openFind() {
  const check = deferred<MealMenuRecognitionGate>();
  const analysis = fakeDietMenuAnalysis({ gate: passedGate() });
  const session = createDietSession('2026-12-07');
  const push = jest.fn((): unknown => ({
    name: 'diet-menu-analysis',
    key: 'analysis',
  }));
  const actions = {
    route: { name: 'diet-meal', key: 'meal' },
    push,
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
  const settle = (gate: MealMenuRecognitionGate) =>
    act(async () => check.resolve(gate));
  return { analysis, session, push, view, settle, finding };
}

test('menu find opens the analysis once after every phase and lock', async () => {
  const f = await openFind();
  await exerciseDisplayTransitions(app, () => {});
  await f.settle(passedGate());
  await act(async () => f.finding);
  expect(f.push.mock.calls).toEqual([['diet-menu-analysis']]);
  expect(f.session.getState().analysis).not.toBeNull();
});

test('menu find answered while the app is inactive opens on return', async () => {
  const f = await openFind();
  await act(async () => app.move('inactive'));
  await f.settle(passedGate());
  expect(f.view.result.current.opening).toBe(true);
  await act(async () => app.move('active'));
  await act(async () => f.finding);
  expect(f.push).toHaveBeenCalledTimes(1);
});

test('a model check that the background broke is repeated instead of dropping the press', async () => {
  const f = await openFind();
  await act(async () => app.move('background'));
  await f.settle({ status: 'unavailable' });
  expect(f.view.result.current.state.status).toBe('available');
  await act(async () => app.move('active'));
  await act(async () => f.finding);
  expect(f.push).toHaveBeenCalledTimes(1);
});

test('a refused analysis screen leaves no request behind', async () => {
  const f = await openFind();
  f.push.mockReturnValueOnce(null);
  await f.settle(passedGate());
  await act(async () => f.finding);
  expect(f.session.getState().analysis).toBeNull();
  expect(f.view.result.current.opening).toBe(false);
});
