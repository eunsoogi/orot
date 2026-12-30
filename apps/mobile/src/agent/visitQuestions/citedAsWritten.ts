import type { VisitQuestionEvidence } from './evidence';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** A cited source as the question was written from it. `stored` is what the
 * same source holds now; a source that is gone keeps only its identity. */
export function citedAsWritten(
  item: VisitQuestionEvidenceItem,
  stored?: VisitQuestionEvidence,
): VisitQuestionEvidence {
  return {
    item,
    metadata: stored
      ? { ...stored.metadata, shownContents: [stored.item.content] }
      : {
          sourceRecordIds: [item.sourceId],
          sourceRecordRevisions: [],
          sourceDates: item.effectiveTime
            ? [{ sourceId: item.sourceId, date: item.effectiveTime }]
            : [],
        },
  };
}
