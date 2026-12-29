import type { JsonObject } from '@orot/model-runtime';
import type { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { reference } from '../../../diseaseHypotheses/testSupport/taskTestSupport';
import { memoryRecord } from './featureServiceFixtures';
import { fingerprint } from '../evidenceUtils';
import {
  prepareReportDatabase,
  reportObservation,
} from './dailyReportFailureStageFixtures';
import { appDataReads as r } from '../../../conversationTools/appDataReads';

export const linkCalls = [
  r.memory,
  r.generated,
  r.memorySource,
  r.conversation,
  r.personalSource,
  r.research,
] as const;
export async function prepareLinkedRows(database: SqlDatabase) {
  await prepareReportDatabase(database);
  return seedDailyLinkedRows(database, reportObservation);
}

/** Seed an additional same-day record without replacing the migrated fixture. */
export async function seedDailyLinkedRows(
  database: SqlDatabase,
  observation: typeof reportObservation,
  index = 1,
  directSummary = false,
) {
  const suffix = index === 1 ? '' : `-${index}`;
  const createdAt = '2035-01-01T04:00:00.000Z';
  const id = observation.id;
  const typed = { kind: 'health_observation' as const, id };
  const initial = memoryRecord(index);
  const memory = {
    ...initial,
    createdAt: Date.parse(createdAt),
    meta: {
      ...initial.meta,
      provenance: {
        reviewState: 'user_confirmed' as const,
        sourceIds: [id],
        sourceReferences: [typed],
      },
    },
  };
  const memories = new SqlCipherAgentMemoryStorage(database);
  await memories.append(memory);
  const direct = {
    reference: {
      ...reference,
      sourceId: id,
      evidenceId: id,
      effectiveTime: observation.effectiveAt,
      locator: { kind: 'structured_record', recordId: id },
    },
    records: [{ ...typed, revision: fingerprint(observation) }],
  };
  const reviewed = {
    reference: {
      ...reference,
      sourceId: memory.id,
      evidenceId: memory.id,
      sourceKind: 'reviewed_memory' as const,
      effectiveTime: createdAt,
    },
    records: [
      {
        kind: 'reviewed_memory' as const,
        id: memory.id,
        revision: fingerprint({ text: memory.text, meta: memory.meta }),
      },
    ],
  };
  const conversations = createConversationArtifactStorage(database);
  await conversations.createSession(
    `synthetic-session${suffix}`,
    await conversations.currentGeneration(),
  );
  const meta = { createdAt, providerId: 'synthetic', modelId: 'synthetic' };
  await conversations.append({
    ...meta,
    id: `synthetic-answer${suffix}`,
    sessionId: `synthetic-session${suffix}`,
    status: 'complete',
    question: 'private question',
    answer: 'private answer',
    sources: [direct],
    citations: [direct.reference],
  });
  const summaries = createSymptomSummaryStorage(database);
  const summarySource = directSummary ? direct : reviewed;
  await summaries.append({
    ...meta,
    id: `synthetic-summary${suffix}`,
    modelName: 'Synthetic',
    inputLineage: 'complete',
    analysis: {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          title: 'Synthetic review',
          summary: 'private summary',
          uncertainty: 'Unverified',
          missingData: [],
          supportingEvidence: [summarySource.reference],
          contraryEvidence: [],
        },
      ],
    },
    sources: [summarySource],
  });
  const research = createResearchArtifactStorage(database);
  const researchIds = await research.append(
    [
      {
        ...meta,
        originFeature: 'record_conversation',
        source: {
          kind: 'public_web_search',
          status: 'historical_snapshot',
          retrievedAt: createdAt,
          sources: [
            { title: 'Synthetic reference', url: 'https://example.org/' },
          ],
        },
        generatedText: 'private research',
        inputSources: [direct],
      },
    ],
    await research.currentGeneration(),
  );
  return { memory, memories, conversations, direct, reviewed, researchIds };
}

export const linkedWorkoutId = 'synthetic-linked-denial-workout';
/** Overlaps the seeded heart reading without adding any linked source. */
export function seedLinkedWorkout(database: SqlDatabase) {
  return createRecordRepository(database).put('health_observation', {
    ...reportObservation,
    id: linkedWorkoutId,
    concept: 'workout_duration',
    effectiveAt: '2035-01-01T00:45:00Z',
    endedAt: '2035-01-01T01:15:00Z',
    value: { kind: 'quantity', amount: 30, unit: 'min' },
    workout: { activityType: 37, activityName: 'running' },
  });
}

export function dailyFixtureLinkId(index: number) {
  return `apple-foundation-models-${index}-bridge-tool-00000000-0000-4000-a000-000000000000`;
}

export function dailyFixtureLinkArgs(
  name: (typeof linkCalls)[number],
): JsonObject {
  return name === r.memorySource
    ? { evidenceId: 'e1' }
    : name === r.personalSource
      ? { evidenceId: 'e2' }
      : { query: 'linked' };
}

export function expectDailyLinkedReceipt(
  payload: ReturnType<typeof serializeAppleRequest> | undefined,
  index: number,
) {
  const id = dailyFixtureLinkId(index);
  const settled = payload?.nativeToolResults.slice(0, index) ?? [];
  // Earlier receipts stay exact while the whole request fits the model.
  const ids = Array.from({ length: index }, (_, prior) =>
    dailyFixtureLinkId(prior),
  );
  expect(settled.map(result => result.toolCallId)).toEqual(ids);
  expect(payload?.nativeToolCalls.slice(0, index).map(call => call.id)).toEqual(
    ids,
  );
  const name = linkCalls[index];
  expect(payload?.nativeToolCalls[index]).toMatchObject({
    id,
    name,
    arguments:
      name === r.memorySource
        ? { evidenceId: 'e1' }
        : name === r.personalSource
          ? { evidenceId: 'e2' }
          : { query: 'linked' },
  });
  const result =
    index === 2
      ? { items: [{ evidenceId: 'e1', index: 0, verifiedParent: r.generated }] }
      : index === 4
        ? {
            items: [
              { evidenceId: 'e2', index: 0, verifiedParent: r.conversation },
            ],
          }
        : index === 1 || index === 3
          ? {
              items: [
                {
                  evidenceId: index === 1 ? 'e1' : 'e2',
                  index: 0,
                  linkedAt: '2035-01-01T04:00:00.000Z',
                  via: index === 1 ? 'm' : 'o',
                },
              ],
            }
          : {
              items: [
                { index: 0, linkedAt: '2035-01-01T04:00:00.000Z', via: 'o' },
              ],
            };
  expect(payload?.nativeToolResults[index]).toEqual({
    toolCallId: id,
    result: expect.objectContaining({ evidenceIds: [], readMetadata: result }),
  });
  for (const prior of settled)
    expect(prior.result).toHaveProperty(['readMetadata', 'items']);
}
