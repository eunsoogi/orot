import { act, renderHook } from '@testing-library/react-native';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { captureDisplayTransitions } from '../../../test-support/displayTransitions';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { useDietDay } from '../useDietDay';
import type { DietDay, DietRepository } from '../dietRepository';

jest.mock('../mealMenuRecognitionStore', () => ({
  recoverMealMenuRecognitionOnce: jest.fn(async () => undefined),
}));

const date = '2026-12-15';
const first: DietDay = { meals: [], datesWithMeals: [], hasAnyMeal: false };
const next = { ...first, datesWithMeals: [date] };
test('a new revision keeps the published day while parked and replaces it in place; clear still withdraws it', async () => {
  const app = captureDisplayTransitions();
  const native = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => true,
  });
  const read = jest.fn(async () => first);
  const repository = {
    loadDay: read,
    recover: async () => {},
  } as unknown as DietRepository;
  const frames: string[] = [];
  try {
    const { result, rerender } = await renderHook(
      ({ revision }: { revision: number }) => {
        const { state } = useDietDay(repository, date, revision, {
          protectReady: true,
        });
        frames.push(state.status);
        return state;
      },
      { initialProps: { revision: 0 } },
    );
    await act(async () => {});
    expect(result.current).toMatchObject({ status: 'ready', day: first });
    frames.length = 0;
    await act(() => {
      app.move('inactive');
      app.move('background');
      app.lock();
    });
    await rerender({ revision: 1 });
    expect(result.current).toMatchObject({ status: 'ready', day: first });
    expect(read).toHaveBeenCalledTimes(1);
    let finish!: (day: DietDay) => void;
    read.mockReturnValueOnce(
      new Promise(resolve => {
        finish = resolve;
      }),
    );
    await act(() => {
      app.unlock();
      app.move('active');
    });
    expect(result.current).toMatchObject({ status: 'ready', day: first });
    await act(async () => finish(next));
    expect(result.current).toMatchObject({ status: 'ready', day: next });
    expect(new Set(frames)).toEqual(new Set(['ready']));
    expect(read).toHaveBeenCalledTimes(2);
    await act(() => {
      app.move('background');
      notifyLocalDataCleared();
    });
    expect(result.current.status).toBe('error');
  } finally {
    native.restore();
    app.restore();
  }
});
