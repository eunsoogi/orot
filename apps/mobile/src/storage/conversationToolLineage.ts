import type { ReadOnlyPeriodValidation } from './readOnlyPeriodValidation';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import {
  localQueryTimestampKey,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import type { ConversationArtifactSource } from '../conversationTools/conversationArtifactSources';
import { isPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import {
  isGeneratedConversationSource,
  isGeneratedResearchSource,
  isGeneratedSummarySource,
  isConversationPhotoSource,
  isVisitConversationSource,
} from '../conversationTools/conversationArtifactSources';
import type { FilteredToolPeriod } from './conversationToolFilteredPeriod';
import { decodeFilteredToolPeriod } from './conversationToolFilteredPeriodCodec';
import { readFilteredToolPeriod } from './conversationToolFilteredPeriod';
import { assertConversationArtifactCurrent } from './conversationArtifactFreshness';
import {
  isExternalToolResearch,
  projectExternalToolResearch,
  sameToolSource,
  type ExternalToolResearch,
} from './conversationToolExternalSource';

/** Decode the existing source contract without persisting a synthetic conversation artifact. */
export function decodeToolLineage(
  value: unknown,
  event: ConversationToolEvent,
  identity: { messageId: string; sessionId: string; createdAt: string },
) {
  if (!Array.isArray(value)) throw new Error('Invalid tool source lineage.');
  const isFiltered = (item: unknown) =>
    Boolean(
      item &&
      typeof item === 'object' &&
      (item as { kind?: unknown }).kind === 'filtered_medication_period',
    );
  const regular = value
    .filter(item => !isFiltered(item))
    .map(item => (isExternalToolResearch(item) ? item.research : item));
  const artifact = decodeConversationArtifact(
    JSON.stringify({
      id: identity.messageId,
      sessionId: identity.sessionId,
      createdAt: identity.createdAt,
      providerId: 'tool',
      modelId: 'tool',
      status: 'partial',
      question: 'tool',
      answer: 'tool',
      sources: regular,
    }),
  );
  if (!artifact) throw new Error('Invalid tool source lineage.');
  let dependencyIndex = 0;
  if (
    event.sources.some(source => {
      const raw = value[dependencyIndex] as
        { reference?: typeof source } | undefined;
      const ref = raw?.reference;
      if (
        source.sourceKind === 'external_medical' &&
        (!ref || !sameToolSource(source, ref))
      )
        return false;
      if (!ref || !sameToolSource(source, ref)) return true;
      dependencyIndex += 1;
      return false;
    }) ||
    dependencyIndex !== value.length
  )
    throw new Error('Tool source lineage does not match its event.');
  let regularIndex = 0;
  const sources: (
    ConversationArtifactSource | FilteredToolPeriod | ExternalToolResearch
  )[] = value.map(item => {
    if (isFiltered(item)) {
      const filtered = decodeFilteredToolPeriod(item);
      if (!filtered) throw new Error('Invalid filtered tool source.');
      return filtered;
    }
    const source = artifact.sources[regularIndex++]!;
    if (isConversationPhotoSource(source) || isVisitConversationSource(source))
      throw new Error('Photo tool sources are unsupported.');
    if (isExternalToolResearch(item)) {
      if (
        item.reference.sourceKind !== 'external_medical' ||
        !isGeneratedResearchSource(source)
      )
        throw new Error('Invalid external tool source.');
      return projectExternalToolResearch(item, source);
    }
    const ref = source.reference;
    const projected = {
      sourceKind: ref.sourceKind,
      sourceId: ref.sourceId,
      sourceRevision: ref.sourceRevision,
      evidenceId: ref.evidenceId,
      evidenceRevision: ref.evidenceRevision,
      effectiveTime: null,
      reviewState: 'unknown' as const,
    };
    if (isPeriodSummarySource(source)) {
      if (source.scope.window.doseHistory?.medicationName !== undefined)
        throw new Error(
          'Filtered medication tool sources cannot be retained safely.',
        );
      return {
        kind: source.kind,
        scope: source.scope,
        revision: source.revision,
        deletionGeneration: source.deletionGeneration,
        reference: {
          ...projected,
          locator: JSON.parse(JSON.stringify(source.scope)),
        },
      };
    }
    if (
      isGeneratedConversationSource(source) ||
      isGeneratedResearchSource(source) ||
      isGeneratedSummarySource(source)
    ) {
      const locator = ref.locator as { type: string };
      return {
        kind: source.kind,
        id: source.id,
        revision: source.revision,
        reference: {
          ...projected,
          locator: { kind: 'generated_artifact', type: locator.type },
        },
      };
    }
    return {
      reference: { ...projected, locator: null },
      records: source.records.map(record => ({
        kind: record.kind,
        id: record.id,
        revision: record.revision,
      })),
    };
  });
  return { ...artifact, sources };
}

export type ToolLineage = readonly (
  ConversationArtifactSource | FilteredToolPeriod | ExternalToolResearch
)[];

/** Validate each dependency within the same database snapshot as the event. */
export async function assertToolLineage(
  tx: SqlExecutor,
  database: SqlDatabase,
  lineage: ReturnType<typeof decodeToolLineage>,
  requireGeneration: boolean,
  validatePeriod?: ReadOnlyPeriodValidation,
) {
  const regular = lineage.sources.flatMap(source =>
    isExternalToolResearch(source)
      ? [source.research]
      : 'kind' in source && source.kind === 'filtered_medication_period'
        ? []
        : [source],
  );
  await assertConversationArtifactCurrent(
    tx,
    database,
    { ...lineage, sources: regular },
    requireGeneration,
    validatePeriod,
  );
  for (const source of lineage.sources)
    if ('kind' in source && source.kind === 'filtered_medication_period')
      await readFilteredToolPeriod(tx, source, requireGeneration);
}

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
  for (const source of sources) {
    if (isExternalToolResearch(source)) {
      records.push(['generated_research', source.research.id]);
    } else if (
      'kind' in source &&
      (source.kind === 'conversation_photo' ||
        source.kind === 'visit_meal_record' ||
        source.kind === 'visit_conversation_photo')
    ) {
      throw new Error('Photo tool sources are unsupported.');
    } else if (
      ('kind' in source && source.kind === 'filtered_medication_period') ||
      isPeriodSummarySource(source)
    ) {
      periods.push([
        source.scope.topic,
        localQueryTimestampKey(source.scope.window.fromInclusive),
        localQueryTimestampKey(source.scope.window.toExclusive),
      ]);
    } else if ('kind' in source && source.kind.startsWith('generated_')) {
      records.push([source.kind, source.id]);
    } else if ('records' in source) {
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
