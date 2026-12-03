import type { SqlDatabase } from '@orot/storage';
import type { OverviewReportSceneReceipt } from './overviewReportSceneReceipt';
import { confirmRetainedNativeForeground } from '../navigation/confirmRetainedNativeForeground';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';
import { watchSavedReportNativeProtection } from './savedReportNativeProtection';

type Input = {
  readonly database: SqlDatabase;
  readonly signal: AbortSignal;
  readonly scene: OverviewReportSceneReceipt;
  /** Exact protected database/session/selection/route, independent of foreground. */
  readonly owns: () => boolean;
  readonly retire: (reason: 'writer' | 'protection') => void;
};

/** Keep only an admitted report under the same DB generation while covered.
 * This opens no SQLite reader and never grants action permission. */
export function holdOverviewSavedReportContinuity({
  database,
  signal,
  scene,
  owns,
  retire,
}: Input) {
  if (signal.aborted || !owns()) return;
  const epoch = acquireIndependentReadEpoch(database);
  if (!epoch) return;
  const controller = new AbortController();
  let admitted = false;
  let unsubscribe: (() => void) | undefined;
  const current = () =>
    !signal.aborted && !controller.signal.aborted && owns() && epoch.current();
  const dispose = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    admitted = false;
    unsubscribe?.();
    epoch.dispose();
    signal.removeEventListener('abort', dispose);
  };
  const lost = (reason: 'writer' | 'protection') => {
    if (controller.signal.aborted) return;
    dispose();
    retire(reason);
  };
  signal.addEventListener('abort', dispose, { once: true });
  unsubscribe = epoch.beforeDispatch(() => lost('writer'));
  const native = watchSavedReportNativeProtection(
    controller.signal,
    () => lost('protection'),
    undefined,
    () => admitted && current(),
  );
  if (!native || !unsubscribe || !current()) {
    dispose();
    return;
  }
  const confirm = async () =>
    current() &&
    (await native.confirm()) &&
    (await scene.confirmRead()) &&
    current();
  return {
    current: () => current() && native.current(),
    isRetained: () => admitted && current(),
    confirm,
    /** Call only after the exact original is admitted and ready to publish. */
    async admit() {
      if (!(await confirm())) return false;
      admitted = true;
      return true;
    },
    async confirmForeground() {
      return (
        admitted &&
        confirmRetainedNativeForeground(
          conversationExecutionNative(),
          controller.signal,
          async () =>
            admitted &&
            current() &&
            (await native.confirm('retained')) &&
            (await scene.confirmRetained(() => lost('protection'))) &&
            admitted &&
            current(),
        )
      );
    },
    dispose,
  };
}
