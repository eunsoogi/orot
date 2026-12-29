import { estimatedTextTokens, type EvidenceItem } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import {
  coverageWindow,
  type CoverageSize,
} from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import {
  HEALTH_CONTEXT_TOPICS,
  type HealthContextTopic,
} from '../../../healthEvidence/healthContext/types';
import { compactVisitEvidence } from '../../../agent/visitQuestions/compactVisitEvidenceProjection';
import { compactAppleEvidenceMessage } from '../../../providers/apple/compactEvidenceMessage';
import { ownedConsultedCalendarMessage } from '../../../ragConversation/consultedPossibilityCalendar';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { utf8ByteLength } from '../evidenceUtils';

/** The size of one read of all topics in every request that carries it: the
 * estimate that decides whether a request fits its model, and the bytes of the
 * results that a voice call sends. */
export async function materialSizes(database: SqlDatabase, size: CoverageSize) {
  const read = async (
    feature: 'rag' | 'visit',
    topics: readonly HealthContextTopic[] = HEALTH_CONTEXT_TOPICS,
  ) => {
    const batch = await createHealthContextTool(
      createHealthContextReader(database),
      new LocalEvidenceReferenceRegistry(),
      feature,
      false,
      async () => coverageWindow(size),
    ).search({
      input: { topics: [...topics], detail: 'summary' },
      operationRunId: 'synthetic-size',
      operationKey: 'synthetic-size',
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    });
    if ('status' in batch) throw new Error('Expected local period evidence.');
    return batch.items;
  };
  const items = await read('rag');
  const body = {
    question: 'q',
    answerRequirements: 'a',
    temporalRequirements: 't',
    evidence: items.map(({ evidenceId, sourceKind, content }) => ({
      evidenceId,
      sourceKind,
      content,
    })),
    coverage: [],
    conflicts: [],
  };
  const visit = (await read('visit')).map((item, index) => [
    `e${index}`,
    item.sourceKind,
    null,
    'unknown',
    item.content,
  ]);
  const voice = (list: readonly EvidenceItem[]) =>
    utf8ByteLength(
      JSON.stringify({
        tool: 'local-health-context',
        items: list.map(({ evidenceId, evidenceRevision, content }) => ({
          evidenceId,
          evidenceRevision,
          content,
        })),
      }),
    );
  const single: number[] = [];
  for (const topic of HEALTH_CONTEXT_TOPICS)
    single.push(voice(await read('rag', [topic])));
  return {
    material: items.reduce(
      (sum, { content }) => sum + estimatedTextTokens(content),
      0,
    ),
    possibilityFromAtAGlance: estimatedTextTokens(
      ownedConsultedCalendarMessage(body, items, () => true),
    ),
    conversation: estimatedTextTokens(
      compactAppleEvidenceMessage(JSON.stringify(body), () => true),
    ),
    visitLookup: estimatedTextTokens(
      compactVisitEvidence(visit, false, () => true),
    ),
    visitAnswer: estimatedTextTokens(
      compactVisitEvidence(visit, true, () => true),
    ),
    voiceOfAllTopics: voice(items),
    voiceOfLargestTopic: Math.max(...single),
  };
}
