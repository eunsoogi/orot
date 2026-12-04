import type { SqlDatabase } from '@orot/storage';
import { readLatestOwnedPossibility } from '../../generatedReports/readLatestOwnedPossibility';
import type { SelectedPossibilityAdmission } from '../../generatedReports/selectedPossibilityAdmission';
import { awaitIndependentReadSettlement } from '../../storage/protectedReadEpoch';
import { readOverviewPredecessorPossibility } from './readOverviewPredecessorPossibility';

type Input = SelectedPossibilityAdmission & {
  readonly database: SqlDatabase;
  readonly activeLease: Readonly<{ id: string; version: number }>;
  readonly signal: AbortSignal;
  readonly stamp:
    Readonly<{ artifactId: string; createdAt: string }> | undefined;
  readonly observeExactOriginal?: Parameters<
    typeof readLatestOwnedPossibility
  >[5];
  /** The session and artifact actually displayed, own or predecessor. */
  readonly observeShown?: (sessionId: string, artifactId: string) => void;
};

/** A local write may retire a scoped report without changing its original.
 * Resume through the exact same protected read, not cached text or a new generation. */
export async function readOverviewPossibilitySelection({
  database,
  activeLease,
  signal,
  stamp,
  observeExactOriginal,
  observeShown,
  ...admission
}: Input) {
  if (
    !admission.isCurrentDatabase(database) ||
    !(await awaitIndependentReadSettlement(database, undefined, signal)) ||
    !admission.isCurrentDatabase(database)
  )
    throw new Error('Report database owner is unavailable.');
  const detail = await readLatestOwnedPossibility(
    database,
    activeLease,
    signal,
    admission,
    stamp,
    (raw, exact) => {
      observeExactOriginal?.(raw, exact);
      observeShown?.(activeLease.id, exact.artifactId);
    },
    'overview',
  );
  return detail || stamp || !admission.isCurrentDatabase(database)
    ? detail
    : readOverviewPredecessorPossibility(
        database,
        activeLease,
        signal,
        admission,
        observeShown,
      );
}

type ReproofInput = Omit<Input, 'retireSelection'> & {
  readonly current: () => boolean;
  readonly waiting: () => void;
  readonly retire: () => void;
  readonly publish: (
    detail: Awaited<ReturnType<typeof readOverviewPossibilitySelection>>,
  ) => void;
};

/** A dispatched write retires even the first read before paint. Start only a
 * new exact same-owner proof, and never let the retired result settle it. */
export function loadOverviewPossibilityFollowingWriters(input: ReproofInput) {
  let generation = 0;
  const load = async () => {
    const attempt = ++generation;
    const current = () => attempt === generation && input.current();
    const currentDatabase = (candidate: SqlDatabase) =>
      current() && input.isCurrentDatabase(candidate);
    try {
      const detail = await readOverviewPossibilitySelection({
        ...input,
        isCurrentDatabase: currentDatabase,
        retireSelection: reason => {
          if (attempt !== generation || input.signal.aborted) return;
          if (!input.current()) {
            input.retire();
            return;
          }
          if (reason !== 'writer' || !currentDatabase(input.database)) {
            input.retire();
            return;
          }
          input.waiting();
          // Admission still waits for definitive settlement; permission loss
          // or an unconfirmed writer must not be retried or painted.
          load();
        },
      });
      if (!current()) return;
      if (detail?.possibilityOriginalCurrent?.() === false) {
        input.retire();
        return;
      }
      input.publish(detail);
    } catch {
      if (current()) input.retire();
    }
  };
  return load();
}
