import type { SqlExecutor } from '@orot/storage';
import { appendConversationPeriod } from './conversationPeriodCutoff';
import { isPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import {
  isConversationPhotoSource,
  isGeneratedConversationSource,
  isGeneratedResearchSource,
  isGeneratedSummarySource,
  isVisitConversationSource,
} from '../conversationTools/conversationArtifactSources';
import type { HealthContextScope } from '../healthEvidence/healthContext/scope';
import { storeConversationVisitResultDigest } from './conversationVisitDigest';
import type { ConversationArtifact } from './conversationArtifactCodec';

/** The stored identities and the periods of these sources. The answers and the
 * results given to a voice call name them alike, so one trigger condition
 * finds both. */
export function conversationSourceRows(
  sources: ConversationArtifact['sources'],
) {
  const records: [kind: string, id: string, revision: string][] = [];
  const periods: {
    readonly scope: HealthContextScope;
    readonly measurementKinds?: readonly string[];
  }[] = [];
  for (const source of sources) {
    if (isConversationPhotoSource(source)) continue;
    if (isVisitConversationSource(source)) {
      const { reference } = source;
      records.push(
        ['identity', reference.sourceId, reference.sourceRevision],
        ['identity', reference.evidenceId, reference.evidenceRevision],
        source.kind === 'visit_meal_record'
          ? ['visit_meal_record', source.id, source.revision]
          : ['visit_conversation_photo', source.replyId, source.revision],
      );
      continue;
    }
    if (
      isGeneratedSummarySource(source) ||
      isGeneratedConversationSource(source) ||
      isGeneratedResearchSource(source)
    ) {
      records.push([source.kind, source.id, source.revision]);
    } else if (isPeriodSummarySource(source)) {
      periods.push({
        scope: source.scope,
        measurementKinds: source.measurementKinds,
      });
    } else {
      const { reference } = source;
      if (reference.sourceKind !== 'external_medical')
        records.push(
          ['identity', reference.sourceId, reference.sourceRevision],
          ['identity', reference.evidenceId, reference.evidenceRevision],
        );
      for (const record of source.records)
        records.push([record.kind, record.id, record.revision]);
    }
  }
  return { records, periods };
}

/** Insert every dependency in the owning transaction without a native bridge call per member.
 * Bound JSON preserves typed identities and avoids SQLite's variable-count ceiling. */
export async function appendConversationSourceRows(
  tx: SqlExecutor,
  value: ConversationArtifact,
  serialized?: string,
) {
  if (value.visitQuestions && serialized)
    await storeConversationVisitResultDigest(tx, value.id, serialized);
  // Use the same pre-existing cascade edge as explicit citations, but context
  // identities are deliberately excluded from evidence validation/projection.
  const cited = conversationSourceRows(value.sources);
  const records = [
    ...(value.historicalDialogueParents ?? []).map(parent => [
      'generated_conversation',
      parent.id,
    ]),
    ...cited.records,
  ];
  // Periods are few and must preserve the shared max-cutoff/unbounded merge contract.
  for (const { scope, measurementKinds } of cited.periods)
    await appendConversationPeriod(
      tx,
      value.id,
      scope,
      'conversation_artifact_periods',
      measurementKinds,
    );
  if (records.length)
    await tx.execute(
      `INSERT OR IGNORE INTO conversation_artifact_sources (artifact_id, record_kind, record_id)
     SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`,
      [value.id, JSON.stringify(records)],
    );
}
