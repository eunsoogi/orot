import type { SqlDatabase } from '@orot/storage';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';

type Input = {
  readonly database: SqlDatabase;
  readonly signal: AbortSignal;
  /** Exact protected database/session/selection/route, independent of foreground. */
  readonly owns: () => boolean;
  readonly retire: (reason: 'writer') => void;
};

/** Track committed-data ownership independently of window and app lifecycle.
 * This opens no SQLite reader and never grants action permission. */
export function holdOverviewSavedReportContinuity({
  database,
  signal,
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
  const lost = () => {
    if (controller.signal.aborted) return;
    dispose();
    retire('writer');
  };
  signal.addEventListener('abort', dispose, { once: true });
  unsubscribe = epoch.beforeDispatch(lost);
  if (!unsubscribe || !current()) {
    dispose();
    return;
  }
  return {
    current,
    isRetained: () => admitted && current(),
    confirm: async () => current(),
    /** Call only after the exact original is admitted and ready to publish. */
    async admit() {
      if (!current()) return false;
      admitted = true;
      return true;
    },
    dispose,
  };
}
