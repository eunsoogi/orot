import '../../../test-support/mocks/conversationExecution';
import { act, renderHook } from '@testing-library/react-native';
import { AppState, AccessibilityInfo } from 'react-native';
import {
  createDailyReportIdentity,
  type DailyReportIdentity,
} from '@orot/domain';
import { deferred } from '../../../test-support/deferred';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { notifyExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { useDailyAnalysisPress } from './useDailyAnalysisPress';

const identity = createDailyReportIdentity('2035-01-01', 'UTC');
const revision = 'synthetic-run-and-revision';
const refusalText =
  '이 날짜에 사용할 기록을 찾지 못했어요. 건강 기록을 확인하거나 가져온 뒤 다시 시도해 주세요.';

function setup() {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  let available = true;
  const native = installOverviewNativeSceneFixture({
    protectedDataAvailable: async () => available,
  });
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  return {
    protect(next: boolean) {
      available = next;
      if (next) native.unlock();
      else native.lock();
    },
    announced: () =>
      announce.mock.calls.filter(([text]) => text === refusalText).length,
    restore() {
      announce.mockRestore();
      app.restore();
      native.restore();
      AppState.currentState = original;
    },
  };
}

// Keep the old source admissible: a same-revision appearance or service owner
// can be replaced independently of the old read's own current() predicate.
test.each(['presentation', 'service'] as const)(
  'a held positive read cannot clear the refusal after the %s owner changes',
  async changed => {
    const f = setup();
    const old = deferred<DailyRecordPresence>();
    const owner = {};
    const initial = {
      owner,
      identity,
      current: () => true,
      check: jest.fn(
        (_day: DailyReportIdentity, _signal: AbortSignal) => old.promise,
      ),
    };
    const replaceCheck = jest.fn(
      async (
        _day: DailyReportIdentity,
        _signal: AbortSignal,
      ): Promise<DailyRecordPresence> => 'today',
    );
    const replacement = {
      ...initial,
      owner: changed === 'presentation' ? {} : owner,
      check: changed === 'service' ? replaceCheck : initial.check,
    };
    const rerendered = await renderHook(
      ({ read: currentRead }: { read: typeof initial }) =>
        useDailyAnalysisPress(() => 'none', revision, currentRead),
      { initialProps: { read: initial } },
    );
    try {
      const { result } = rerendered;
      await act(async () => result.current.press(() => true, jest.fn()));
      expect(result.current.refused).toBe(1);
      expect(f.announced()).toBe(1);
      await act(async () => notifyExplicitHealthDataRefresh());
      expect(initial.check).toHaveBeenCalledTimes(1);
      const retired = initial.check.mock.calls[0]![1];
      await rerendered.rerender({ read: replacement });
      expect(retired.aborted).toBe(true);
      await act(async () => old.resolve('today'));
      expect(result.current.refused).toBe(1);
      expect(f.announced()).toBe(1);
      await act(async () => notifyExplicitHealthDataRefresh());
      expect(result.current.refused).toBe(0);
      expect(f.announced()).toBe(1);
    } finally {
      await rerendered.unmount();
      f.restore();
    }
  },
);

test('a committed record while locked waits, and a cancelled old positive cannot clear the notice', async () => {
  const f = setup();
  const answers = [
    deferred<DailyRecordPresence>(),
    deferred<DailyRecordPresence>(),
  ];
  let next = 0;
  const check = jest.fn(
    (_day: DailyReportIdentity, _signal: AbortSignal) =>
      answers[next++]!.promise,
  );
  const read = { owner: {}, identity, current: () => true, check };
  const view = await renderHook(() =>
    useDailyAnalysisPress(() => 'other-day', revision, read),
  );
  try {
    await act(async () => view.result.current.press(() => true, jest.fn()));
    expect(view.result.current.refused).toBe(1);
    await act(async () => f.protect(false));
    await act(async () => notifyExplicitHealthDataRefresh());
    expect(check).not.toHaveBeenCalled();
    expect(view.result.current.refused).toBe(1);
    await act(async () => f.protect(true));
    expect(check).toHaveBeenCalledTimes(1);
    const retired = check.mock.calls[0]![1];
    await act(async () => f.protect(false));
    expect(retired.aborted).toBe(true);
    await act(async () => answers[0]!.resolve('today'));
    expect(view.result.current.refused).toBe(1);
    expect(f.announced()).toBe(1);
    await act(async () => f.protect(true));
    expect(check).toHaveBeenCalledTimes(2);
    await act(async () => answers[1]!.resolve('today'));
    expect(view.result.current.refused).toBe(0);
    expect(f.announced()).toBe(1);
  } finally {
    await view.unmount();
    f.restore();
  }
});

test('an ordinary rerender with the same presentation and service keeps the pending read', async () => {
  const f = setup();
  const answer = deferred<DailyRecordPresence>();
  const check = jest.fn(
    (_day: DailyReportIdentity, _signal: AbortSignal) => answer.promise,
  );
  const read = { owner: {}, identity, check, current: () => true };
  const view = await renderHook(
    ({ read: currentRead }: { read: typeof read }) =>
      useDailyAnalysisPress(() => 'none', revision, currentRead),
    { initialProps: { read } },
  );
  try {
    await act(async () => view.result.current.press(() => true, jest.fn()));
    await act(async () => notifyExplicitHealthDataRefresh());
    expect(check).toHaveBeenCalledTimes(1);
    const signal = check.mock.calls[0]![1];
    await view.rerender({ read: { ...read, current: () => true } });
    expect(signal.aborted).toBe(false);
    await act(async () => answer.resolve('today'));
    expect(view.result.current.refused).toBe(0);
    expect(f.announced()).toBe(1);
  } finally {
    await view.unmount();
    f.restore();
  }
});

test('a held press belonging to a replaced presentation does not announce a refusal', async () => {
  const f = setup();
  const outcome = deferred<DailyRecordPresence>();
  const read = {
    owner: {},
    identity,
    current: () => true,
    check: jest.fn(async (): Promise<DailyRecordPresence> => 'none'),
  };
  const view = await renderHook(
    ({ read: currentRead }: { read: typeof read }) =>
      useDailyAnalysisPress(() => outcome.promise, revision, currentRead),
    { initialProps: { read } },
  );
  try {
    await act(async () => view.result.current.press(() => true, jest.fn()));
    await view.rerender({ read: { ...read, owner: {} } });
    await act(async () => outcome.resolve('none'));
    expect(view.result.current.refused).toBe(0);
    expect(f.announced()).toBe(0);
  } finally {
    await view.unmount();
    f.restore();
  }
});

test.each([
  ['presentation', 'today'],
  ['service', 'today'],
  ['presentation', undefined],
  ['service', undefined],
] as const)(
  'a held press from a replaced %s cannot clear the notice or start with %s',
  async (changed, returned) => {
    const f = setup();
    const held = deferred<DailyRecordPresence | undefined>();
    const ask = jest.fn(
      (): DailyRecordPresence | Promise<DailyRecordPresence | undefined> =>
        'none',
    );
    const check = jest.fn(async (): Promise<DailyRecordPresence> => 'none');
    const owner = {};
    const read = { owner, identity, check, current: () => true };
    const newer = {
      ...read,
      owner: changed === 'presentation' ? {} : owner,
      check:
        changed === 'service'
          ? jest.fn(async (): Promise<DailyRecordPresence> => 'none')
          : check,
    };
    const view = await renderHook(
      ({ read: currentRead }: { read: typeof read }) =>
        useDailyAnalysisPress(ask, revision, currentRead),
      { initialProps: { read } },
    );
    const start = jest.fn();
    try {
      await act(async () => view.result.current.press(() => true, start));
      expect(view.result.current.refused).toBe(1);
      expect(f.announced()).toBe(1);
      ask.mockReturnValue(held.promise);
      await act(async () => view.result.current.press(() => true, start));
      await view.rerender({ read: newer });
      await act(async () => held.resolve(returned));
      expect(view.result.current.refused).toBe(1);
      expect(start).not.toHaveBeenCalled();
      expect(f.announced()).toBe(1);
    } finally {
      await view.unmount();
      f.restore();
    }
  },
);
