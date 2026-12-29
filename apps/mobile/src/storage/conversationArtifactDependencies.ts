import type { SqlExecutor } from '@orot/storage';
import { isPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import type { ConversationArtifact } from './conversationArtifactCodec';
import { assertPlannedPeriodNotRemoved } from './boundPeriodRemovalPlan';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { recordMarkedDeleted } from './typedDeletionMarkers';
import {
  isGeneratedSummarySource,
  isGeneratedConversationSource,
  isGeneratedResearchSource,
  isConversationPhotoSource,
  isVisitConversationSource,
} from '../conversationTools/conversationArtifactSources';

/** Logical tombstones fence retained results even before a physical record is removed. */
export async function assertConversationSourcesNotRemoved(
  tx: SqlExecutor,
  value: Pick<ConversationArtifact, 'sources'>,
) {
  const identities: [string, string | null][] = [];
  for (const source of value.sources) {
    if (isConversationPhotoSource(source)) continue;
    if (isVisitConversationSource(source)) {
      if (source.kind === 'visit_meal_record') {
        identities.push(
          [source.id, 'meal_record'],
          [source.id, 'visit_meal_record'],
          [source.reference.sourceId, null],
        );
      } else {
        identities.push(
          [source.replyId, 'conversation_photo'],
          [`${source.replyId}#${source.position}`, 'conversation_photo'],
          [source.reference.sourceId, null],
        );
      }
      continue;
    }
    if (
      isGeneratedSummarySource(source) ||
      isGeneratedConversationSource(source) ||
      isGeneratedResearchSource(source)
    )
      continue;
    if (isPeriodSummarySource(source)) {
      await assertPlannedPeriodNotRemoved(tx, source);
      continue;
    }
    if (source.reference.sourceKind === 'external_medical') continue;
    const ids = [
      source.reference.sourceId,
      source.reference.evidenceId,
      ...source.records.map(record => record.id),
    ];
    const kinds = new Map<string, Set<string>>();
    for (const record of source.records) {
      const entries = kinds.get(record.id) ?? new Set<string>();
      entries.add(record.kind);
      kinds.set(record.id, entries);
    }
    for (const id of new Set(ids)) {
      const entries = kinds.get(id);
      if (entries) for (const kind of entries) identities.push([id, kind]);
      else identities.push([id, null]);
    }
  }
  // Keep per-source typed identity semantics; an unknown alias remains a global fence.
  // One bound JSON value avoids parameter ceilings and per-member bridge calls.
  if (!identities.length) return;
  // Use one read on the owning transaction, including when a tool's terminal
  // event shares the SQLite queue with Records. Both lookups keep the typed fence.
  const id = "json_extract(i.value, '$[0]')";
  const kind = "json_extract(i.value, '$[1]')";
  const removed = await tx.execute(
    `SELECT 1 FROM json_each(?) i
     WHERE ${recordMarkedDeleted(id, kind)}
     LIMIT 1`,
    [JSON.stringify(identities)],
  );
  if (removed.rows.length)
    throw new RetainedSourceInvalidError('A source was removed before saving.');
}
