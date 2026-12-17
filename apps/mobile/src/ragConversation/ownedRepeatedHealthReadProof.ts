import type { EvidenceBatch, EvidenceItem } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';
import { readBoundPossibilityProjection } from './possibilityBoundMedicationNarrative';
import { isObject } from './taskHistory';

export function createOwnedRepeatedHealthReadProof(
  owns: (item: EvidenceItem) => boolean,
  resolve: LocalEvidenceIdentityResolver,
) {
  return (batch: EvidenceBatch): string | undefined => {
    const [coverage, extra] = batch.coverage;
    if (
      !batch.items.length ||
      batch.conflicts.length ||
      !coverage ||
      extra ||
      coverage.sourceKind !== 'personal_record' ||
      coverage.unavailable ||
      coverage.truncated ||
      coverage.gaps.length ||
      coverage.nextCursor !== undefined ||
      coverage.returnedCount !== batch.items.length ||
      stableJson(coverage.searchedSourceIds) !==
        stableJson(batch.items.map(item => item.sourceId))
    )
      return;
    let observed = false;
    const facts: unknown[] = [];
    for (const item of batch.items) {
      if (item.sourceKind !== 'personal_record' || !owns(item)) return;
      const original = resolve(item);
      if (
        original?.sourceKind !== 'personal_record' ||
        !original.sourceId.startsWith('health-context-') ||
        !original.sourceRevision ||
        !original.evidenceRevision
      )
        return;
      const scope = parseHealthContextScope(original.locator);
      const row = readBoundPossibilityProjection(
        item.content,
        'health_context: ',
      );
      if (!scope || !row || row.topic !== scope.topic) return;
      // Only a positive observed sample/symptom/sleep fact makes this
      // conservative stop eligible. Administrative or empty rows alone do not.
      observed ||=
        (Array.isArray(row.quantities) &&
          row.quantities.some(
            series =>
              isObject(series) &&
              Number.isSafeInteger(series.sampleCount) &&
              Number(series.sampleCount) > 0,
          )) ||
        (isObject(row.symptoms) &&
          Array.isArray(row.symptoms.latest) &&
          row.symptoms.latest.length > 0) ||
        (isObject(row.sleep) &&
          typeof row.sleep.observedAsleepSeconds === 'number' &&
          row.sleep.observedAsleepSeconds > 0);
      facts.push([original, item.content]);
    }
    if (!observed) return;
    const metadata = Object.fromEntries(
      Object.entries(coverage).filter(([key]) => key !== 'searchedSourceIds'),
    );
    return stableJson({ facts, metadata });
  };
}
