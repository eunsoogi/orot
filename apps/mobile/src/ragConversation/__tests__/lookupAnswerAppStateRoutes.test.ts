import { AppState, type AppStateStatus } from 'react-native';
import { registerLookupAnswerActivity } from '@orot/agent-runtime';
import { appStateLookupAnswerActivity } from '../lookupAnswerAppActivity';
import { invoke, routes } from '../testSupport/lookupAnswerRouteTable';

/** App state through the shipping adapter. Leaving the app only pauses the
 * limits: a return never stops a reply that was already on screen. */
const handlers = new Set<(state: AppStateStatus) => void>();
const move = (state: AppStateStatus) => {
  (AppState as { currentState: AppStateStatus }).currentState = state;
  for (const handler of [...handlers]) handler(state);
};
let restore: () => void;
const advance = (ms: number) => jest.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  jest.useFakeTimers();
  handlers.clear();
  (AppState as { currentState: AppStateStatus }).currentState = 'active';
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_type, handler) => {
      handlers.add(handler);
      return { remove: () => handlers.delete(handler) } as never;
    });
  restore = registerLookupAnswerActivity(appStateLookupAnswerActivity());
});
afterEach(() => {
  restore();
  jest.restoreAllMocks();
  (AppState as { currentState: AppStateStatus }).currentState = 'active';
  jest.useRealTimers();
});

const away: readonly [string, readonly AppStateStatus[]][] = [
  ['background', ['inactive', 'background']],
  ['the app switcher', ['inactive']],
];

describe.each(routes)('%s', (_name, create, limits) => {
  test.each(away)(
    'a shown draft survives %s past every limit; the queued delta after return keeps it',
    async (_away, states) => {
      const route = create();
      const { outcome, done } = invoke(route);
      await advance(1_000);
      route.progress(route.kinds[0]!);
      // Leave just before the gap ends: the return still gets its grace.
      await advance(limits.progressGapMs - 200);
      for (const state of states) move(state);
      await advance(limits.firstProgressMs * 3);
      expect(route.cancelled()).toBe(0);
      expect(outcome).toEqual({});
      move('active');
      await advance(0);
      // The delta that queued while the app was away arrives right after the return.
      route.progress(route.kinds[0]!);
      await advance(limits.progressGapMs - 1);
      expect(route.cancelled()).toBe(0);
      route.complete('final');
      await advance(1);
      await done;
      expect(outcome).toEqual({ value: expect.stringContaining('final') });
      expect(route.started()).toBe(1);
      expect(route.cancelled()).toBe(0);
      expect(handlers.size).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  test.each(away)(
    'after %s with no progress, the rest of the gap still stops the reply',
    async (_away, states) => {
      const route = create();
      const { outcome, done } = invoke(route);
      await advance(1_000);
      route.progress(route.kinds[0]!);
      await advance(10_000);
      for (const state of states) move(state);
      await advance(limits.firstProgressMs * 3);
      move('active');
      // Only active time counts: 10 s were used before leaving.
      await advance(limits.progressGapMs - 10_000 - 1);
      expect(route.cancelled()).toBe(0);
      expect(outcome).toEqual({});
      await advance(1);
      await done;
      expect(outcome.code).toBe('response_stalled');
      expect(route.cancelled()).toBe(1);
      expect(handlers.size).toBe(0);
    },
  );
});
