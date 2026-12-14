import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { reference } from '../../../diseaseHypotheses/taskTestSupport';
import { memoryRecord } from '../featureServiceFixtures';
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
  const createdAt = '2035-01-01T04:00:00.000Z';
  const id = reportObservation.id;
  const typed = { kind: 'health_observation' as const, id };
  const initial = memoryRecord(1);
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
      effectiveTime: reportObservation.effectiveAt,
      locator: { kind: 'structured_record', recordId: id },
    },
    records: [{ ...typed, revision: fingerprint(reportObservation) }],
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
    'synthetic-session',
    await conversations.currentGeneration(),
  );
  const meta = { createdAt, providerId: 'synthetic', modelId: 'synthetic' };
  await conversations.append({
    ...meta,
    id: 'synthetic-answer',
    sessionId: 'synthetic-session',
    status: 'complete',
    question: 'private question',
    answer: 'private answer',
    sources: [direct],
    citations: [direct.reference],
  });
  const summaries = createSymptomSummaryStorage(database);
  await summaries.append({
    ...meta,
    id: 'synthetic-summary',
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
          supportingEvidence: [reviewed.reference],
          contraryEvidence: [],
        },
      ],
    },
    sources: [reviewed],
  });
  const research = createResearchArtifactStorage(database);
  await research.append(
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
  return { memory, memories, conversations };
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
