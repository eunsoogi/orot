import { act, renderHook } from '@testing-library/react-native';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { installProtection } from './testSupport/overviewPossibilityFixture';
import { useOverviewWidgetActionProgress } from './useOverviewWidgetActionProgress';
import { useOverviewHealthSummaryGeneration } from './useOverviewHealthSummaryGeneration';

jest.mock('../../ragConversation/conversationExecutionNative');

test('a pending summary admission cannot block or settle a replacement owner', async () => {
  const store = createConversationSessions();
  const { probe } = installProtection(true);
  const send = jest.fn();
  const waits: Array<(allowed: boolean) => void> = [];
  probe.mockImplementation(
    () =>
      new Promise<boolean>(resolve => {
        waits.push(resolve);
      }),
  );
  const hook = await renderHook(() => {
    const { activeId, sessions } = store.getSnapshot();
    return useOverviewHealthSummaryGeneration({
      current: () => store.getSnapshot().activeId === activeId,
      canPresentAction: () => true,
      store,
      session: sessions.find(row => row.id === activeId),
      activeId,
      key: String(activeId),
      send,
    });
  });
  const operations: Promise<void>[] = [];
  try {
    await act(async () => {
      operations.push(hook.result.current.create());
    });
    expect(hook.result.current.busy).toBe(true);
    store.create();
    await hook.rerender({});
    expect(hook.result.current.busy).toBe(false);
    expect(hook.result.current.disabled).toBe(false);
    await act(async () => {
      operations.push(hook.result.current.create());
    });
    expect(waits).toHaveLength(2);
    await act(async () => waits[0]!(true));
    expect(hook.result.current.busy).toBe(true);
    expect(hook.result.current.notice).toBeUndefined();
    await act(async () => waits[1]!(false));
    expect(hook.result.current.busy).toBe(false);
    expect(send).not.toHaveBeenCalled();
    expect(hook.result.current.notice).toMatch(/잠금을 해제/);
    const previous = store.getSnapshot().activeId;
    store.create();
    await hook.rerender({});
    expect(hook.result.current.notice).toBeUndefined();
    store.select(previous);
    await hook.rerender({});
    expect(hook.result.current.notice).toBeUndefined();
  } finally {
    waits.forEach(resolve => resolve(false));
    await Promise.all(operations);
    await hook.unmount();
    store.dispose();
    jest.restoreAllMocks();
  }
});

// Session ordinals restart with a new conversation store. Matching ordinals
// alone must never restore a previous store's in-flight analysis.
test.each(['possibilities', 'health-summary'] as const)(
  'isolates pending %s across conversation stores and sessions',
  async kind => {
    const original = createConversationSessions();
    const replacement = createConversationSessions();
    const owner = original.getSnapshot().activeId;
    expect(replacement.getSnapshot().activeId).toBe(owner);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => {
      finish = resolve;
    });
    const hook = await renderHook(
      ({ store }: { store: typeof original }) =>
        useOverviewWidgetActionProgress(
          store,
          store.getSnapshot().activeId,
          kind,
        ),
      { initialProps: { store: original } },
    );
    try {
      await act(async () => hook.result.current.observe(owner, pending));
      expect(hook.result.current.busy).toBe(true);
      await hook.rerender({ store: replacement });
      expect(hook.result.current.busy).toBe(false);
      original.create();
      await hook.rerender({ store: original });
      expect(hook.result.current.busy).toBe(false);
      original.select(owner);
      await hook.rerender({ store: original });
      expect(hook.result.current.busy).toBe(true);
      await act(async () => finish());
      expect(hook.result.current.busy).toBe(false);
    } finally {
      await hook.unmount();
      finish();
      original.dispose();
      replacement.dispose();
    }
  },
);
