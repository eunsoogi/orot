import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  SavedPeriodSummarySource,
  SavedRecordSummarySource,
} from '../../diseaseHypotheses/savedSummaries';
import {
  healthContextRevision,
  type HealthContextScope,
} from '../../healthEvidence/healthContext/scope';
import type { HealthContextReport } from '../../healthEvidence/healthContext/types';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { measurementKindsFromReport } from '../../storage/measurementPeriodTopic';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { EvidenceSourceDocument } from './evidenceSourceDocument';
import { fingerprint } from './evidenceUtils';

/** What a saved answer keeps of a source, taken from the material that the
 * answer was built from. Saving never reads the source again, so a record that
 * changed or was deleted meanwhile does not stop it. */
export type RetainedMaterial =
  | Pick<SavedRecordSummarySource, 'records'>
  | { readonly period: Omit<SavedPeriodSummarySource, 'kind' | 'reference'> }
  /** An older generated summary does not name all of its inputs. */
  | { readonly incompleteLineage: true };

const resolvedFrom = new WeakMap<EvidenceReference, RetainedMaterial>();
/** A resolved reference still knows what was read for it. */
export function resolvedReference(
  original: EvidenceReference,
  retained: RetainedMaterial | undefined,
): EvidenceReference {
  const reference = { ...original };
  if (retained) resolvedFrom.set(reference, retained);
  return reference;
}
/** The period as it was read for this resolved reference. */
export function periodReadFor(reference: EvidenceReference | undefined) {
  const retained = reference && resolvedFrom.get(reference);
  return retained && 'period' in retained ? retained.period : undefined;
}

export const retainedRecords = (
  entries: readonly LocalHealthEvidenceRecord[],
): RetainedMaterial => ({
  records: entries.map(({ kind, record }) => ({
    kind,
    id: record.id,
    revision: fingerprint(record),
  })),
});

export const retainedMemory = ({
  id,
  text,
  meta,
}: PersistedMemoryRecord): RetainedMaterial => ({
  records: [
    { kind: 'reviewed_memory', id, revision: fingerprint({ text, meta }) },
  ],
});

export function retainedPeriod(
  scope: HealthContextScope,
  report: HealthContextReport,
): RetainedMaterial {
  const measurementKinds = measurementKindsFromReport(scope, report);
  return {
    period: {
      scope,
      revision: healthContextRevision(scope, report),
      deletionGeneration: report.deletionGeneration,
      mutationGeneration: report.mutationGeneration,
      ...(measurementKinds !== undefined ? { measurementKinds } : {}),
    },
  };
}

/** The records of several sources that one compound source sums up. */
export function retainedMembers(
  registry: LocalEvidenceReferenceRegistry,
  members: readonly EvidenceReference[],
): RetainedMaterial | undefined {
  const records = new Map<
    string,
    SavedRecordSummarySource['records'][number]
  >();
  for (const member of members) {
    const retained = registry.retained(member);
    if (!retained || !('records' in retained)) return undefined;
    for (const record of retained.records)
      records.set(`${record.kind}:${record.id}`, record);
  }
  return { records: [...records.values()] };
}

export function retainedDocument(
  document: EvidenceSourceDocument,
): RetainedMaterial | undefined {
  switch (document.sourceKind) {
    case 'personal_record':
      return retainedRecords(document.records);
    case 'reviewed_memory':
      return retainedMemory(document.record);
    case 'health_context_period':
      return retainedPeriod(document.scope, document.report);
    default:
      return undefined;
  }
}
