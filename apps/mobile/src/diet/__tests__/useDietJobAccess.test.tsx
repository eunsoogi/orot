import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { deferred } from '../../../test-support/deferred';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import type { RetainedRouteActionAuthority } from '../../navigation/navigationRouteContracts';
import { RootTabPresentationAction } from '../../routes/RetainedRootTabPresentation';
import type { DietRouteActions } from '../dietRouteActions';
import { useDietJobAccess } from '../useDietJobAccess';

installDisplayTransitions();

function routeActions(isCurrent = () => true) {
  const listeners = new Set<() => void>();
  const actions = {
    push: jest.fn(),
    replace: jest.fn(),
    onBack: jest.fn(),
    onHome: jest.fn(),
    ownership: {
      isCurrent,
      isRouteActive: () => true,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
  } satisfies DietRouteActions;
  return { actions, notify: () => listeners.forEach(listener => listener()) };
}

test('a job waits through a stale render and acts once with the latest one', async () => {
  let authority: RetainedRouteActionAuthority = Object.assign(() => false, {
    presentationCurrent: () => true,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RootTabPresentationAction.Provider value={authority}>
      {children}
    </RootTabPresentationAction.Provider>
  );
  const first = routeActions().actions;
  const second = routeActions().actions;
  const end = jest.fn();
  const view = await renderHook(
    ({ actions }: { actions: DietRouteActions }) =>
      useDietJobAccess(actions, end),
    { wrapper, initialProps: { actions: first } },
  );
  const action = jest.fn();
  const opened = view.result.current.open(new AbortController().signal, action);
  await act(async () => {});
  expect(action).not.toHaveBeenCalled();
  authority = Object.assign(() => true, { presentationCurrent: () => true });
  await view.rerender({ actions: second });
  await act(async () => opened);
  expect(action.mock.calls).toEqual([[second]]);
  expect(end).not.toHaveBeenCalled();
});

test('a tab visit that ended retires its job even when the same tab is current again', async () => {
  let visit = 1;
  const authority = () => {
    const captured = visit;
    return Object.assign(() => true, {
      presentationCurrent: () => visit === captured,
    });
  };
  let value = authority();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <RootTabPresentationAction.Provider value={value}>
      {children}
    </RootTabPresentationAction.Provider>
  );
  const end = jest.fn();
  const { actions } = routeActions();
  const view = await renderHook(() => useDietJobAccess(actions, end), {
    wrapper,
  });
  const pressed = view.result.current;
  visit = 2;
  value = authority();
  await view.rerender({});
  const action = jest.fn();
  await pressed.open(new AbortController().signal, action);
  expect(action).not.toHaveBeenCalled();
  expect(end).toHaveBeenCalledTimes(1);
});

test('a covering route defers opening until its transition ends, and an abort releases the wait', async () => {
  let current = false;
  const route = routeActions(() => current);
  const view = await renderHook(() =>
    useDietJobAccess(route.actions, jest.fn()),
  );
  const action = jest.fn();
  const opened = view.result.current.open(new AbortController().signal, action);
  await act(async () => {});
  expect(action).not.toHaveBeenCalled();
  current = true;
  await act(async () => route.notify());
  await opened;
  expect(action).toHaveBeenCalledTimes(1);

  current = false;
  const job = new AbortController();
  const aborted = view.result.current.open(job.signal, action);
  await act(async () => {});
  job.abort();
  await aborted;
  expect(action).toHaveBeenCalledTimes(1);
});

test('a failure without an interruption is reported once and never repeated', async () => {
  const { actions } = routeActions();
  const view = await renderHook(() => useDietJobAccess(actions, jest.fn()));
  const held = deferred();
  const task = jest.fn(async () => {
    await held.promise;
    throw new Error('Unavailable');
  });
  const run = view.result.current.run(new AbortController().signal, task);
  held.resolve();
  await expect(run).rejects.toThrow('Unavailable');
  expect(task).toHaveBeenCalledTimes(1);
});
