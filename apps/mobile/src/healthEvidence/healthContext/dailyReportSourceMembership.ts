import type { RecordKind, SqlValue } from '@orot/storage';
import { candidateMembershipCondition } from '../evidenceCandidateMembership';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';

/** A local cohort selected by one actual snapshot read. Content cohorts
 * invalidate on OLD or NEW membership; count cohorts invalidate on changes
 * to membership, not edits of the unread payload. No row bodies are retained. */
export interface DailyReadMembership {
  readonly kind: RecordKind;
  readonly mode: 'content' | 'count';
  readonly sql: string;
  readonly parameters: readonly SqlValue[];
}

export interface DailySnapshotMembership {
  readonly read: (membership: DailyReadMembership) => void;
  /** A segment outside the day can change the current revision or the
   * untranscribed-recording count. Preserve both actual family cohorts. */
  readonly transcriptFamilies: (
    kind: 'revision' | 'recording-count',
    scope: EvidenceCandidateScope,
    predicate: string,
    parameters: readonly SqlValue[],
  ) => void;
  /** Exact typed row identities already admitted by the reader, including
   * support rows and historical lineage; no payload or presentation text. */
  readonly retainedRows: (
    rows: readonly { kind: RecordKind; id: string }[],
  ) => void;
  readonly parentIds: (ids: readonly string[]) => void;
}

/** Stable cohort syntax is shared by the read metadata and cross-table event rules. */
export function dailyEventCohort(
  kind: RecordKind,
  scope: EvidenceCandidateScope,
) {
  const cohort = candidateMembershipCondition(kind, scope);
  return {
    sql: `${cohort.clauses.length ? cohort.clauses.join(' AND ') : '1 = 1'} ${cohort.observation}`.trim(),
    parameters: cohort.parameters,
  };
}

/** Retain the same query predicates and bound values used by the reader,
 * excluding the current visibility checks only for event classification.
 * The latter must be watched separately against the original cohort. */
export function recordDailyReadMembership(
  collector: DailySnapshotMembership | undefined,
  kind: RecordKind,
  scope: EvidenceCandidateScope,
  suffix: string,
  parameters: readonly SqlValue[],
  mode: DailyReadMembership['mode'] = 'content',
) {
  if (!collector) return;
  const cohort = dailyEventCohort(kind, scope);
  collector.read({
    kind,
    mode,
    sql: `${cohort.sql} ${suffix}`.trim(),
    parameters: [...cohort.parameters, ...parameters],
  });
}
