import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { useRetainedRouteDataAccess } from '../useRetainedRouteDataAccess';

test('a parked presentation keeps its affordance, but old commands cannot regain authority', async () => {
  const originalPhase = AppState.currentState;
  const phaseListeners = new Set<(state: AppStateStatus) => void>();
  const subscribe = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_, listener) => {
      phaseListeners.add(listener);
      return {
        remove: () => {
          phaseListeners.delete(listener);
        },
      };
    });
  const change = async (state: AppStateStatus) => {
    await act(async () => {
      AppState.currentState = state;
      for (const listener of phaseListeners) listener(state);
    });
  };
  const invalidate = jest.fn();
  const retire = jest.fn();
  AppState.currentState = 'active';
  const hook = await renderHook(() =>
    useRetainedRouteDataAccess(true, undefined, invalidate, retire, () => true),
  );
  try {
    const original = hook.result.current.canActForCurrentRender;
    expect(original()).toBe(true);
    await change('inactive');
    expect(hook.result.current.canPresentAction()).toBe(true);
    expect(original()).toBe(false);
    await change('background');
    expect(hook.result.current.canPresentAction()).toBe(true);
    await change('active');
    expect(original()).toBe(false);
    expect(hook.result.current.canActForCurrentRender()).toBe(true);
    expect(invalidate).not.toHaveBeenCalled();
    expect(hook.result.current.accessVersion).toBe(0);
    await act(async () => notifyLocalDataCleared());
    expect(invalidate).toHaveBeenCalledTimes(1);
  } finally {
    await hook.unmount();
    subscribe.mockRestore();
    AppState.currentState = originalPhase;
  }
});
