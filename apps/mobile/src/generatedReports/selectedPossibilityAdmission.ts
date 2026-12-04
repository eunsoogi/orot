import type { SqlDatabase } from '@orot/storage';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';
import { holdOverviewSavedReportContinuity } from './overviewSavedReportContinuity';
import { watchSavedReportNativeProtection } from './savedReportNativeProtection';

export type SelectedPossibilityAdmission = Readonly<{
  isCurrentDatabase: (owner: SqlDatabase) => boolean;
  retireSelection: (reason: 'protection' | 'writer') => void;
  readonly parkSettledBody?: () => boolean;
  readonly overviewContinuity?: {
    readonly owns: (database: SqlDatabase) => boolean;
  };
}>;

/** Keep the exact opened view under native, route and SQL authority through paint. */
export function holdSelectedPossibilityAdmission(
  database: SqlDatabase,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission | undefined,
) {
  if (signal.aborted || !admission?.isCurrentDatabase(database)) return;
  const continuity = admission.overviewContinuity;
  if (continuity) {
    const proof = holdOverviewSavedReportContinuity({
      database,
      signal,
      owns: () => continuity.owns(database),
      retire: admission.retireSelection,
    });
    if (!proof) return;
    return {
      current: () => proof.current() && admission.isCurrentDatabase(database),
      renderCurrent: () =>
        proof.current() && admission.isCurrentDatabase(database),
      confirm: proof.confirm,
      dispose: proof.dispose,
      retain: proof.admit,
    };
  }
  const epoch = acquireIndependentReadEpoch(database);
  if (!epoch) return;
  const controller = new AbortController();
  let positive = false;
  let unsubscribe: (() => void) | undefined;
  const dispose = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    signal.removeEventListener('abort', dispose);
    unsubscribe?.();
    epoch.dispose();
  };
  const retire = (reason: 'protection' | 'writer') => {
    if (controller.signal.aborted) return;
    dispose();
    admission.retireSelection(reason);
  };
  signal.addEventListener('abort', dispose, { once: true });
  const native = watchSavedReportNativeProtection(
    controller.signal,
    () => retire('protection'),
    undefined,
    admission.parkSettledBody,
  );
  unsubscribe = epoch.beforeDispatch(() => retire('writer'));
  if (!native || !unsubscribe) {
    dispose();
    return;
  }
  const current = () =>
    !signal.aborted &&
    !controller.signal.aborted &&
    native.current() &&
    admission.isCurrentDatabase(database) &&
    epoch.current();
  return {
    current,
    renderCurrent: () =>
      positive &&
      (current() ||
        (!controller.signal.aborted &&
          !signal.aborted &&
          admission.isCurrentDatabase(database) &&
          epoch.current() &&
          admission.parkSettledBody?.() === true)),
    async confirm() {
      if (!current() || !(await native.confirm()) || !current()) return false;
      positive = true;
      return true;
    },
    dispose,
    retain: async () => true,
  };
}
