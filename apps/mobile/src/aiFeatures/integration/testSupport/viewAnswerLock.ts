import { createNativeProtectedDataWitness } from '../../../storage/nativeProtectedData';
import { optionalConversationExecutionModule } from '../../../ragConversation/conversationExecutionNativeModule';
import type { viewConversation } from './viewAnswerFixture';

/** Lets storage see the lock of the device: its state, and its event for what
 * listens for it then. */
export function viewAnswerLock({
  device,
}: Pick<Awaited<ReturnType<typeof viewConversation>>, 'device'>) {
  const losses = new Set<() => void>();
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    ...createNativeProtectedDataWitness()!,
    // The synthetic module names no generation while the device is locked.
    confirmAvailable: async () =>
      typeof (await optionalConversationExecutionModule()?.encounterProtectedDataGeneration?.()) ===
      'string',
    subscribeToLoss(onLoss) {
      losses.add(onLoss);
      return () => losses.delete(onLoss);
    },
  });
  return {
    losses,
    lock() {
      device.lock();
      for (const lose of [...losses]) lose();
    },
  };
}
