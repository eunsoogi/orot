import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { prepareDietDayOffer, recordDietDayOwner } from '../dietDayHandoff';
import type { DietRepository } from '../dietRepository';
import { createDietSession } from '../dietSession';
import { useDietDay } from '../useDietDay';

jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../mealMenuRecognitionStore', () => ({
  recoverMealMenuRecognitionOnce: jest.fn(async () => undefined),
}));

test('an adopted day survives ordinary inactivity but not protected-data loss', async () => {
  const date = '2026-12-14';
  const session = createDietSession(date);
  const day = { meals: [], hasAnyMeal: false, datesWithMeals: [] };
  const loadDay = jest.fn(async () => day);
  const repository = {
    loadDay,
    recover: jest.fn(async () => undefined),
  } as unknown as DietRepository;
  const original = AppState.currentState;
  const listeners = new Set<(state: AppStateStatus) => void>();
  const protectionLoss = new Set<() => void>();
  const phase = (state: AppStateStatus) => {
    AppState.currentState = state;
    for (const listener of [...listeners]) listener(state);
  };
  const observe = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => AppState.currentState === 'active',
    confirmAvailable: async () => true,
    readAvailability: async () => true,
    subscribeToLoss(listener, foregroundOnly = true) {
      protectionLoss.add(listener);
      const watcher = foregroundOnly
        ? AppState.addEventListener('change', state => {
            if (state !== 'active') listener();
          })
        : undefined;
      return () => {
        protectionLoss.delete(listener);
        watcher?.remove();
      };
    },
  });
  let unmount: (() => void | Promise<void>) | undefined;
  try {
    AppState.currentState = 'active';
    recordDietDayOwner(day, () => true);
    const offer = prepareDietDayOffer(session, repository, date, 0);
    expect(offer).toBeDefined();
    offer!.publish(day);
    await Promise.resolve();
    const view = await renderHook(
      (_pulse: number) =>
        useDietDay(repository, date, 0, {
          adopt: session,
          canPresent: () => AppState.currentState === 'active',
        }),
      { initialProps: 0 },
    );
    unmount = () => view.unmount();
    expect(view.result.current.state.status).toBe('ready');
    expect(loadDay).not.toHaveBeenCalled();
    await act(() => phase('inactive'));
    await view.rerender(1);
    expect(view.result.current.state.status).toBe('loading');
    await act(() => phase('active'));
    await view.rerender(2);
    expect(view.result.current.state.status).toBe('ready');
    expect(loadDay).not.toHaveBeenCalled();

    await act(() => {
      for (const notify of [...protectionLoss]) notify();
    });
    expect(view.result.current.state.status).toBe('error');
    expect(loadDay).not.toHaveBeenCalled();
  } finally {
    await unmount?.();
    observe.mockRestore();
    AppState.currentState = original;
  }
});
