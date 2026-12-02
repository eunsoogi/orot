import type { EncounterCandidate, EncounterPending } from '@orot/agent-runtime';
import type { RecordRepository, SqlDatabase } from '@orot/storage';
import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';
import { openEncounterReviewSessions } from './openSessions';
import { proveLongEncounterPending } from './proveLongEncounterPending';
import type { watchEncounterNativeAdmission } from './nativeAdmission';

/** Prepare the original session before the caller's final provider-specific
 * presentation check. No result can bypass the session and revision proof. */
export async function prepareLongEncounterPending(input: {
  sourceId: string;
  database: SqlDatabase;
  repository: RecordRepository;
  result: {
    candidates: EncounterCandidate[];
    segments: EncounterPending['segments'];
  };
  lease: NonNullable<ReturnType<typeof watchEncounterNativeAdmission>>;
  signal: AbortSignal;
  current: () => boolean;
}) {
  const { sourceId, database, repository, result, lease, signal, current } =
    input;
  const { discovery } = await openEncounterReviewSessions(sourceId);
  if (!(await lease.confirm()) || signal.aborted) return undefined;
  const session = await discovery.begin(lease.signal);
  const epoch = acquireIndependentReadEpoch(database);
  if (!epoch) return undefined;
  let pending: EncounterPending;
  try {
    const dataVersion = async () =>
      (await database.execute('PRAGMA data_version')).rows[0]?.data_version;
    const version = await dataVersion();
    if (typeof version !== 'number') return undefined;
    pending = await proveLongEncounterPending(
      repository,
      {
        threadId: session.threadId,
        sourceId,
        segments: result.segments,
        candidates: result.candidates,
        conflicts: [],
      },
      lease.signal,
    );
    if (
      (await discovery.read())?.threadId !== pending.threadId ||
      !(await lease.confirm()) ||
      signal.aborted
    )
      return undefined;
    if (
      (await dataVersion()) !== version ||
      !epoch.current() ||
      !current() ||
      lease.signal.aborted
    )
      return undefined;
  } finally {
    epoch.dispose();
  }
  return pending;
}
