import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { watchSavedReportNativeProtection } from '../savedReportNativeProtection';

jest.mock('../../ragConversation/conversationExecutionNative');

test('native window retirement stops a settled witness during its in-flight foreground check', async () => {
  let phase: 'active' | 'inactive' | 'background' = 'active';
  let emit: ((event: ConversationExecutionEvent) => void) | undefined;
  let answer!: (value: boolean) => void;
  const off = jest.fn();
  const onLost = jest.fn();
  const nativeProbe = jest.fn(
    () => new Promise<boolean>(resolve => (answer = resolve)),
  );
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => phase,
    protectedDataAvailable: nativeProbe,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(callback) {
      emit = callback;
      return off;
    },
  });
  const signal = new AbortController().signal;
  const watch = watchSavedReportNativeProtection(
    signal,
    onLost,
    undefined,
    () => true,
  );
  expect(watch).toBeDefined();
  phase = 'inactive';
  emit?.({ kind: 'phase' });
  phase = 'active';
  emit?.({ kind: 'phase' });
  expect(onLost).not.toHaveBeenCalled();
  phase = 'background';
  emit?.({ kind: 'phase' });
  expect(onLost).not.toHaveBeenCalled();
  phase = 'active';
  emit?.({ kind: 'phase' });
  expect(onLost).not.toHaveBeenCalled();
  expect(nativeProbe).not.toHaveBeenCalled();
  const pending = watch!.confirm();
  expect(nativeProbe).toHaveBeenCalledTimes(1);
  emit?.({ kind: 'overview-scene-retired' });
  expect(onLost).toHaveBeenCalledTimes(1);
  expect(off).toHaveBeenCalledTimes(1);
  answer(true);
  await expect(pending).resolves.toBe(false);
  expect(onLost).toHaveBeenCalledTimes(1);
});

test('an explicit active protection probe revokes a settled watcher when it fails', async () => {
  const probe = jest.fn(async () => true);
  const onLost = jest.fn();
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: probe,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
  const watch = watchSavedReportNativeProtection(
    new AbortController().signal,
    onLost,
    undefined,
    () => true,
  )!;
  await expect(watch.confirm()).resolves.toBe(true);
  probe.mockRejectedValueOnce(new Error('Synthetic protection probe error'));
  await expect(watch.confirm()).resolves.toBe(false);
  expect(watch.current()).toBe(false);
  expect(onLost).toHaveBeenCalledTimes(1);
});
