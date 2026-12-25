import type { SqlDatabase } from '@orot/storage';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';
import { holdOverviewSavedReportContinuity } from './overviewSavedReportContinuity';

export type SelectedPossibilityAdmission = Readonly<{
  isCurrentDatabase: (owner: SqlDatabase) => boolean;
  retireSelection: (reason: 'protection' | 'writer') => void;
  readonly parkSettledBody?: () => boolean;
  /** The caller compares the exact original again before every use. */
  readonly comparesOnEveryUse?: true;
  readonly overviewContinuity?: {
    readonly owns: (database: SqlDatabase) => boolean;
  };
}>;

/** Keep the exact opened view under route and SQL authority through paint. */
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
  // Only a real write or owner change retires the view; lock and lifecycle do not.
  unsubscribe = epoch.beforeDispatch(() => retire('writer'));
  if (!unsubscribe) {
    dispose();
    return;
  }
  const current = () =>
    !signal.aborted &&
    !controller.signal.aborted &&
    admission.isCurrentDatabase(database) &&
    epoch.current();
  return {
    current,
    renderCurrent: () => positive && current(),
    async confirm() {
      await null;
      if (!current()) return false;
      positive = true;
      return true;
    },
    dispose,
    retain: async () => true,
  };
}

/** At a Glance display owner. It answers only whether the exact database
 * and session selection still own the widget. It holds no read epoch and
 * subscribes to no writes: a committed write is not a read failure, and
 * deletions reach the widget through the explicit local deletion, clear and
 * conversation visibility events instead of a per-write re-read. */
export function holdOverviewPossibilityDisplayOwner(
  database: SqlDatabase,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission & {
    readonly overviewContinuity: { owns: (database: SqlDatabase) => boolean };
  },
) {
  const owns = () =>
    !signal.aborted &&
    admission.overviewContinuity.owns(database) &&
    admission.isCurrentDatabase(database);
  if (!owns()) return;
  return {
    current: owns,
    renderCurrent: owns,
    confirm: async () => owns(),
    dispose: () => {},
    retain: async () => owns(),
  };
}
