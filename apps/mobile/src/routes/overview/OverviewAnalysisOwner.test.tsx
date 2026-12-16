import '../../../test-support/mocks/conversationExecution';
import { act, renderHook } from '@testing-library/react-native';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { useOverviewWidgetActionProgress } from './useOverviewWidgetActionProgress';

// Session ordinals restart with a new conversation store. Matching ordinals
// alone must never restore a previous store's in-flight analysis.
test.each(['possibilities'] as const)(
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
