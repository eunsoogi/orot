import { AppState } from 'react-native';
import { openAcceptedPhotoExecution } from './openAcceptedPhotoExecution';
import { appLeft } from './photoReplySave';

type Lease = Awaited<ReturnType<typeof openAcceptedPhotoExecution>>;

/** Opens the optional background time of one photo transfer in front. An app that
 * was left meanwhile, also only for the app switcher, tries again on return.
 * Resolves to false when the transfer must not start. */
export async function preparePhotoTransfer({
  single,
  untilFront,
  opened,
  ...execution
}: Parameters<typeof openAcceptedPhotoExecution>[0] & {
  /** A photo group confirms the protection itself. */
  readonly single: boolean;
  readonly untilFront: () => Promise<void>;
  readonly opened: (lease: Lease) => void;
}): Promise<boolean> {
  const { adapter, signal } = execution;
  for (;;) {
    const lease = await openAcceptedPhotoExecution(execution);
    if (!appLeft() || !adapter?.bridgeAvailable) {
      opened(lease);
      if (!single || !adapter?.bridgeAvailable) return true;
      const safe = lease
        ? await lease.recheck()
        : await adapter.protectedDataAvailable().catch(() => false);
      if (!safe || signal.aborted) return false;
      if (!appLeft())
        return (
          AppState.currentState === 'active' &&
          (adapter.currentPhase?.() ?? 'active') === 'active'
        );
    }
    // An app transition during either proof restarts admission on return.
    lease?.close();
    await untilFront();
    if (signal.aborted) return false;
  }
}
