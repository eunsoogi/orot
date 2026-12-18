import type { JsonObject } from '@orot/model-runtime';
import type { EvidenceBatch, EvidenceReference } from './contracts';
import { comparePreciseTimestamps, isOrderedTimestampRange } from './timestamps';

/** The protected adapter may own exact private dates behind opaque public
 * coverage. This receipt is ephemeral; it never enters model/tool messages. */
export interface AuditedOwnerPeriodProof {
  readonly kind: 'owned_local_period';
  readonly sources: readonly (Pick<
    EvidenceReference,
    'sourceId' | 'sourceRevision' | 'evidenceId' | 'evidenceRevision'
  > & {
    readonly fromInclusive: string;
    readonly toExclusive: string;
  })[];
}
type Scope =
  | { readonly kind: 'explicit' }
  | { readonly kind: 'owner_period'; readonly sourceIds: ReadonlySet<string> };

function relativePeriod(input: JsonObject) {
  const raw = input.period;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const period = raw as JsonObject;
  return (
    !Object.hasOwn(input, 'numeric') &&
    Object.keys(period).length === 2 &&
    period.mode === 'relative' &&
    typeof period.days === 'number' &&
    Number.isSafeInteger(period.days) &&
    period.days > 0
  );
}

function completesExplicitRead(row: EvidenceBatch['coverage'][number]) {
  const { requestedTimeRange: request, coveredTimeRange: covered } = row;
  if (!request || !covered || !isOrderedTimestampRange(request.fromInclusive, request.toExclusive))
    return false;
  const start = comparePreciseTimestamps(covered.fromInclusive, request.fromInclusive);
  const end = comparePreciseTimestamps(covered.toExclusive, request.toExclusive);
  return start !== undefined && start <= 0 && end !== undefined && end >= 0;
}

/** A complete explicit interval remains the default. A relative local
 * receipt may be range-free only when the app supplies exact owned bounds. */
export function auditedKnownReadScope(
  normalizedInput: JsonObject,
  batch: EvidenceBatch,
  currentEvidence: EvidenceBatch,
): Scope | undefined {
  const { coverage } = batch;
  const knownSources = new Set(
    currentEvidence.items
      .filter((item) => item.sourceKind === 'personal_record')
      .map((item) => item.sourceId),
  );
  if (
    !coverage.length ||
    !coverage.every(
      (row) =>
        row.sourceKind === 'personal_record' &&
        row.returnedCount === 0 &&
        row.searchedSourceIds.length > 0 &&
        row.searchedSourceIds.every((id) => knownSources.has(id)) &&
        !row.unavailable &&
        !row.truncated &&
        !row.gaps.length &&
        !row.nextCursor &&
        !row.selectionMethod,
    )
  )
    return;
  if (coverage.every(completesExplicitRead)) return { kind: 'explicit' };
  if (
    relativePeriod(normalizedInput) &&
    coverage.every(
      (row) => !Object.hasOwn(row, 'requestedTimeRange') && !Object.hasOwn(row, 'coveredTimeRange'),
    )
  )
    return {
      kind: 'owner_period',
      sourceIds: new Set(coverage.flatMap((row) => row.searchedSourceIds)),
    };
}

/** A boolean cannot prove an undisclosed period. Every adapter-owned bound
 * must still name exactly one accepted source and its unchanged revisions. */
export function provesAuditedKnownReadScope(
  scope: Scope,
  proof: boolean | AuditedOwnerPeriodProof,
  currentEvidence: EvidenceBatch,
) {
  if (scope.kind === 'explicit') return proof === true;
  if (!proof || proof === true || proof.kind !== 'owned_local_period' || !proof.sources.length)
    return false;
  const seen = new Set<string>();
  const confirmed = new Set<string>();
  for (const source of proof.sources) {
    if (
      !scope.sourceIds.has(source.sourceId) ||
      seen.has(source.evidenceId) ||
      !isOrderedTimestampRange(source.fromInclusive, source.toExclusive) ||
      currentEvidence.items.filter(
        (item) =>
          item.sourceKind === 'personal_record' &&
          item.sourceId === source.sourceId &&
          item.sourceRevision === source.sourceRevision &&
          item.evidenceId === source.evidenceId &&
          item.evidenceRevision === source.evidenceRevision,
      ).length !== 1
    )
      return false;
    seen.add(source.evidenceId);
    confirmed.add(source.sourceId);
  }
  return confirmed.size === scope.sourceIds.size;
}
