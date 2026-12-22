import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import {
  subscribeToAppStateChanges,
  subscribeToMemoryWarnings,
  useAppForeground,
  useAppForegroundTransitions,
} from '../appForeground';

const removed = jest.fn();
let events: Set<{ listener: (status: AppStateStatus) => void }>;

beforeEach(() => {
  events = new Set();
  removed.mockClear();
  AppState.currentState = 'active';
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((type, listener) => {
      expect(type).toBe('change');
      const entry = { listener: listener as (status: AppStateStatus) => void };
      events.add(entry);
      return {
        remove() {
          if (events.delete(entry)) removed();
        },
      };
    });
});

afterEach(() => jest.restoreAllMocks());

function emit(status: AppStateStatus) {
  AppState.currentState = status;
  // Mirrors React Native EventEmitter's snapshot on emit.
  for (const { listener } of [...events]) listener(status);
}

test('forwards each native registration without emitting an initial event', () => {
  const listener = jest.fn();
  const first = subscribeToAppStateChanges(listener);
  const second = subscribeToAppStateChanges(listener);
  expect(AppState.addEventListener).toHaveBeenNthCalledWith(
    1,
    'change',
    listener,
  );
  expect(AppState.addEventListener).toHaveBeenNthCalledWith(
    2,
    'change',
    listener,
  );
  expect(listener).not.toHaveBeenCalled();
  emit('background');
  expect(listener.mock.calls).toEqual([['background'], ['background']]);
  first.remove();
  first.remove();
  emit('active');
  expect(listener.mock.calls).toEqual([
    ['background'],
    ['background'],
    ['active'],
  ]);
  second.remove();
  emit('inactive');
  expect(listener).toHaveBeenCalledTimes(3);
  expect(removed).toHaveBeenCalledTimes(2);
});

test('preserves mixed native order and the in-flight dispatch snapshot', () => {
  const seen: string[] = [];
  let late: { remove(): void } | undefined;
  const first = subscribeToAppStateChanges(() => {
    seen.push('first');
    second.remove();
    late ??= subscribeToAppStateChanges(() => seen.push('late'));
  });
  const direct = AppState.addEventListener('change', () => seen.push('direct'));
  const second = subscribeToAppStateChanges(() => seen.push('second'));
  emit('inactive');
  expect(seen).toEqual(['first', 'direct', 'second']);
  emit('background');
  expect(seen).toEqual([
    'first',
    'direct',
    'second',
    'first',
    'direct',
    'late',
  ]);
  first.remove();
  direct.remove();
  late?.remove();
  expect(removed).toHaveBeenCalledTimes(4);
});

test('hooks observe native state, ignore duplicate edges and unmount cleanly', async () => {
  const enter = jest.fn();
  const leave = jest.fn();
  const laterEnter = jest.fn();
  const foreground = await renderHook(useAppForeground);
  const transitions = await renderHook(
    ({ onEnter }: { onEnter: () => void }) =>
      useAppForegroundTransitions(onEnter, leave),
    { initialProps: { onEnter: enter } },
  );
  expect(foreground.result.current).toBe(true);
  expect(events.size).toBe(2);
  expect(enter).not.toHaveBeenCalled();
  expect(leave).not.toHaveBeenCalled();
  await act(async () => emit('inactive'));
  expect(foreground.result.current).toBe(false);
  expect(leave).toHaveBeenCalledTimes(1);
  await act(async () => emit('background'));
  expect(leave).toHaveBeenCalledTimes(1);
  await transitions.rerender({ onEnter: laterEnter });
  await act(async () => emit('active'));
  expect(foreground.result.current).toBe(true);
  expect(enter).not.toHaveBeenCalled();
  expect(laterEnter).toHaveBeenCalledTimes(1);
  await transitions.unmount();
  expect(removed).toHaveBeenCalledTimes(1);
  await act(async () => emit('background'));
  expect(leave).toHaveBeenCalledTimes(1);
  await foreground.unmount();
  expect(removed).toHaveBeenCalledTimes(2);
});

test('the first event establishes a previously unknown state without replaying entry', async () => {
  AppState.currentState = null as unknown as AppStateStatus;
  const enter = jest.fn();
  const leave = jest.fn();
  const view = await renderHook(() =>
    useAppForegroundTransitions(enter, leave),
  );
  await act(async () => emit('active'));
  expect(enter).not.toHaveBeenCalled();
  await act(async () => emit('background'));
  await act(async () => emit('active'));
  expect(enter).toHaveBeenCalledTimes(1);
  expect(leave).toHaveBeenCalledTimes(1);
  await view.unmount();
});

test('memory warnings use their own native event and removal', () => {
  const remove = jest.fn();
  const add = jest.spyOn(AppState, 'addEventListener');
  add.mockClear().mockReturnValue({ remove });
  const trim = jest.fn();
  const subscription = subscribeToMemoryWarnings(trim);
  expect(add.mock.calls).toEqual([['memoryWarning', trim]]);
  expect(trim).not.toHaveBeenCalled();
  subscription.remove();
  expect(remove).toHaveBeenCalledTimes(1);
});
