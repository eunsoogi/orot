import { reportHealthImportDiagnostic } from './healthImportDiagnostic';
import { autoSyncSelectionRevision } from './autoSyncSelectionRevision';
import type {
  RecordRepository,
  SqlExecutor,
  SyncCheckpoint,
} from '@orot/storage';
import { healthImportLease } from './healthImportRetirement';
import { healthKitAutoSyncRequestKey } from './automaticHealthMetadataKeys';
import { healthKitSampleChangesCheckpointKey } from './sampleChangesCheckpoint';
import { NativeHealthKitAnchorRejectedError } from './sampleChangesValidation';
import type {
  HealthKitSampleChangesQuery,
  HealthKitSampleChangesResult,
} from './types';

export type FeatureAnchorRecoverySelection = {
  readonly requestedAt: string;
  readonly current: () => boolean;
};

type Repository = Pick<RecordRepository, 'getSyncCheckpoint'>;
type Feature = Exclude<
  HealthKitSampleChangesQuery['feature'],
  'medications' | 'workouts'
>;
type Read = (
  query: HealthKitSampleChangesQuery,
) => Promise<HealthKitSampleChangesResult>;

/** One authorized recovery from an opaque anchor the native bridge could not
 * decode. New pages use in-memory anchors; the durable rejected anchor stays
 * until the complete replay can replace it in a guarded page transaction. */
export class FeatureAnchorRecovery {
  private rejected?: NativeHealthKitAnchorRejectedError;
  private issuedRevision?: object;
  private readonly seenCursors = new Set<string>();
  private readonly key: string;
  private readonly selection: string;
  private readonly requireUncleared = healthImportLease();

  constructor(
    private readonly repository: Repository,
    private readonly feature: Feature,
    private readonly saved: SyncCheckpoint | null,
    private readonly admitted?: FeatureAnchorRecoverySelection,
  ) {
    this.key = healthKitSampleChangesCheckpointKey(feature, feature);
    this.selection = healthKitAutoSyncRequestKey(feature);
  }

  get active() {
    return this.rejected !== undefined;
  }

  /** Every page commit of this import, recovered or not. */
  readonly requireCommitOwner = () => {
    this.requireUncleared();
    if (this.active) this.assertOwner();
  };

  async read(read: Read, query: HealthKitSampleChangesQuery, page: number) {
    if (this.active) return this.readReplay(read, query);
    // The initial failed native request owns precisely this preference
    // revision, not an opt-in committed while that request was in flight.
    const revision =
      this.admitted && autoSyncSelectionRevision(this.repository);
    const issued = revision?.stamp;
    const blockedBeforeRead = Boolean(revision?.pending.size);
    try {
      return { result: await read(query), cursor: query.cursor };
    } catch (error) {
      if (
        !(error instanceof NativeHealthKitAnchorRejectedError) ||
        !this.admitted ||
        blockedBeforeRead ||
        this.active ||
        page !== 0 ||
        query.feature !== this.feature ||
        query.sampleKind !== this.feature ||
        query.cursor === null ||
        query.cursor !== this.saved?.value ||
        error.feature !== this.feature
      )
        throw error;
      this.rejected = error;
      this.issuedRevision = issued;
      return this.readReplay(read, { ...query, cursor: null });
    }
  }

  /** Bound disjoint completion by actual native cursor progress, not by an
   * arbitrary total page cap. A repeated continuation would otherwise replay
   * the same protected history forever on a single sync attempt. */
  private async readReplay(read: Read, query: HealthKitSampleChangesQuery) {
    await this.confirmDispatch();
    const result = await read(query);
    if (result.status === 'completed') {
      const next = result.cursor;
      const duplicate = next !== null && this.seenCursors.has(next);
      const changed =
        result.addedSamples.length > 0 || result.deletedSampleIds.length > 0;
      if (
        (result.hasMore &&
          (next === null || duplicate || next === query.cursor)) ||
        (!result.hasMore && duplicate && (next !== query.cursor || changed))
      ) {
        reportHealthImportDiagnostic('anchor_recovery_stalled');
        throw this.rejected;
      }
      if (result.hasMore && next !== null) this.seenCursors.add(next);
    }
    return { result, cursor: query.cursor };
  }

  /** Open-ended history with no new anchor is not progress; leave the old
   * position intact rather than reporting recovery we cannot resume from. */
  cursorForCommit(next: string | null, hasMore: boolean): string | null {
    if (hasMore) return null;
    if (!next || next === this.saved?.value) throw this.rejected;
    return next;
  }

  assertOwner() {
    const error = this.rejected;
    if (!error) return;
    const revision = autoSyncSelectionRevision(this.repository);
    if (
      !this.admitted?.current() ||
      revision?.pending.size ||
      revision?.stamp !== this.issuedRevision
    )
      throw error;
  }

  private async confirmDispatch() {
    await this.assertCurrent();
    this.assertOwner();
  }

  async assertCurrent(sql?: SqlExecutor) {
    const error = this.rejected;
    if (!error) return;
    this.assertOwner();
    const read = async (key: string) => {
      if (!sql) return this.repository.getSyncCheckpoint(key);
      const rows = await sql.execute(
        'SELECT value, updated_at AS updatedAt FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
        [key],
      );
      return rows.rows[0];
    };
    const selection = await read(this.selection);
    const cursor = await read(this.key);
    this.assertOwner();
    if (
      selection?.value !== 'requested' ||
      selection.updatedAt !== this.admitted?.requestedAt ||
      cursor?.value !== this.saved?.value ||
      cursor?.updatedAt !== this.saved?.updatedAt
    )
      throw error;
  }

  async assertInTransaction(sql?: SqlExecutor) {
    // Only the exact production transaction can prove the opt-in and cursor
    // remained unchanged after the next native replay page was requested.
    if (this.rejected && !sql) throw this.rejected;
    await this.assertCurrent(sql);
  }
}
