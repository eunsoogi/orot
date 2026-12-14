import { reportOverviewRead } from '../../storage/overviewReadDiagnostics';
import { traceOverviewCard } from '../../storage/overviewCardTrace';
import type { SqlDatabase } from '@orot/storage';
import {
  locateLatestOverviewPossibilitySession,
  readLatestOwnedPossibility,
} from '../../generatedReports/readLatestOwnedPossibility';
import type { SelectedPossibilityAdmission } from '../../generatedReports/selectedPossibilityAdmission';
import { awaitIndependentReadSettlement } from '../../storage/protectedReadEpoch';
import { readOverviewEarlierSessionPossibility } from './readOverviewEarlierSessionPossibility';

type Input = SelectedPossibilityAdmission & {
  readonly database: SqlDatabase;
  readonly activeLease: Readonly<{ id: string; version: number }>;
  readonly signal: AbortSignal;
  readonly stamp:
    Readonly<{ artifactId: string; createdAt: string }> | undefined;
  readonly observeExactOriginal?: Parameters<
    typeof readLatestOwnedPossibility
  >[5];
  /** The session and artifact actually displayed, own or earlier. */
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
  // Unstamped display can select and decode the global winner once under
  // the exact existing display owner. Never reuse an unprotected locator result.
  if (!stamp && admission.overviewContinuity)
    return readLatestOwnedPossibility(
      database,
      activeLease,
      signal,
      admission,
      undefined,
      observeExactOriginal,
      'overview',
      {
        observeShown: (owner, exact) =>
          observeShown?.(owner.id, exact.artifactId),
      },
    );
  // The latest saved report wins whichever model's conversation saved it,
  // also when the active conversation has an older report of its own.
  const latest = await locateLatestOverviewPossibilitySession(database);
  if (!admission.isCurrentDatabase(database))
    throw new Error('Report database owner is unavailable.');
  if (latest && latest.id !== activeLease.id)
    return readOverviewEarlierSessionPossibility(
      database,
      latest,
      signal,
      admission,
      observeShown,
    );
  return readLatestOwnedPossibility(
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
    // #3260: a dropped read of the latest attempt fails instead of hanging.
    const fail = () => {
      if (attempt === generation && !input.signal.aborted) input.retire();
    };
    const trace = traceOverviewCard('possibility', 'live');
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
      if (!current()) return fail();
      if (detail?.possibilityOriginalCurrent?.() === false) {
        trace.settle('unavailable', 'original_retired', input.database);
        input.retire();
        return;
      }
      trace.settle(detail ? 'shown' : 'empty', undefined, input.database);
      input.publish(detail);
    } catch (error) {
      reportOverviewRead('possibility_selection', { error });
      trace.fail(error, input.database);
      fail();
    }
  };
  return load();
}
