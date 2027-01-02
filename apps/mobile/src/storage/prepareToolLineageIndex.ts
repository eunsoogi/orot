import type { ConversationToolEvent } from '@orot/agent-runtime';
import { localQueryTimestampKey, type SqlExecutor } from '@orot/storage';
import {
  isConversationPhotoSource,
  isVisitConversationSource,
} from '../conversationTools/conversationArtifactSources';
import { isPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import { isExternalToolResearch } from './conversationToolExternalSource';
import type { FilteredToolPeriod } from './conversationToolFilteredPeriod';
import type { ToolLineage } from './conversationToolLineage';
import * as visitTool from './conversationToolVisitSource';
/** Prepare immutable SQL bindings before the writer owns the queue. The caller
 * must reprove the source revisions and apply the bindings in its own transaction. */
export function prepareToolLineageIndex(
  sessionId: string,
  event: ConversationToolEvent,
  sources: ToolLineage,
) {
  const key = JSON.stringify([sessionId, event.operationRunId, event.callId]);
  const prefix = [key, sessionId, event.operationRunId, event.callId];
  const records: [string, string][] = [];
  const periods: [string, string, string][] = [];
  const pushPeriod = (scope: FilteredToolPeriod['scope']) =>
    periods.push([
      scope.topic,
      localQueryTimestampKey(scope.window.fromInclusive),
      localQueryTimestampKey(scope.window.toExclusive),
    ]);
  for (const source of sources) {
    if (isExternalToolResearch(source))
      records.push(['generated_research', source.research.id]);
    else if (visitTool.isVisitToolSource(source))
      records.push(...visitTool.visitToolSourceRecords(source));
    else if ('kind' in source && source.kind === 'filtered_medication_period')
      pushPeriod(source.scope);
    else if (
      isConversationPhotoSource(source) ||
      isVisitConversationSource(source)
    )
      throw new Error('Photo tool sources are unsupported.');
    else if (isPeriodSummarySource(source)) pushPeriod(source.scope);
    else if ('kind' in source && source.kind.startsWith('generated_'))
      records.push([source.kind, source.id]);
    else if ('records' in source) {
      for (const id of [source.reference.sourceId, source.reference.evidenceId])
        records.push(['identity', id]);
      for (const record of source.records)
        records.push([record.kind, record.id]);
    }
  }
  const recordBindings = records.length
    ? [...prefix, JSON.stringify(records)]
    : undefined;
  const periodBindings = periods.length
    ? [...prefix, JSON.stringify(periods)]
    : undefined;
  return async (tx: SqlExecutor) => {
    if (recordBindings)
      await tx.execute(
        `INSERT OR IGNORE INTO conversation_tool_dependencies
         SELECT ?, ?, ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?)`,
        recordBindings,
      );
    if (periodBindings)
      await tx.execute(
        `INSERT OR IGNORE INTO conversation_tool_periods
         SELECT ?, ?, ?, ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)`,
        periodBindings,
      );
  };
}
