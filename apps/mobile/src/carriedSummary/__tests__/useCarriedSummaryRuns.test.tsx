import { AppState, type AppStateStatus } from 'react-native';
import { renderHook } from '@testing-library/react-native';
import * as runs from '../carriedSummaryRuns';
import { useCarriedSummaryRuns } from '../useCarriedSummaryRuns';

test('requests may start only while the started app is in front', async () => {
  const remove = jest.fn();
  let change: (state: AppStateStatus) => void = () => {};
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    change = listener as typeof change;
    return { remove };
  });
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  const close = jest.fn();
  const open = jest
    .spyOn(runs, 'openCarriedSummaryRuns')
    .mockReturnValue(close);
  const consent = { authorize: jest.fn() };
  const hook = await renderHook(
    ({ enabled }: { enabled: boolean }) =>
      useCarriedSummaryRuns(consent, enabled),
    { initialProps: { enabled: false } },
  );
  expect(open).not.toHaveBeenCalled();
  await hook.rerender({ enabled: true });
  expect(open).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledWith({ consent });
  change('inactive');
  change('background');
  expect(close).toHaveBeenCalledTimes(1);
  change('active');
  expect(open).toHaveBeenCalledTimes(2);
  await hook.unmount();
  expect(close).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(1);
});
