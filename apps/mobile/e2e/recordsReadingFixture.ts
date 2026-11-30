import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import type { AgentSavedMemory } from '../src/memory/unifiedSavedMemories';
import { createHealthContextReader } from '../src/healthEvidence/healthContext/reader';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { registerHealthContextEvidence } from '../src/aiFeatures/integration/healthContextEvidence';
import { captureSymptomSummarySources } from '../src/aiFeatures/integration/symptomSummarySources';
import { createSymptomSummaryStorage } from '../src/storage/symptomSummaryStorage';
import { createConversationArtifactStorage } from '../src/storage/conversationArtifactStorage';

export const readingWindow = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-05T00:00:00Z',
  timeZone: 'UTC',
};
export const readingLong = Array.from(
  { length: 18 },
  (_, i) => `Synthetic memory passage ${i + 1}.`,
).join('\n');
export const readingMemories: AgentSavedMemory[] = [
  {
    id: 'reading-short',
    kind: 'preference',
    text: 'Synthetic short memory.',
    createdAt: 1791000000000,
    provenance: { sourceIds: ['synthetic'], reviewState: 'user_confirmed' },
  },
  {
    id: 'reading-long',
    kind: 'preference',
    text: readingLong,
    createdAt: 1791000000001,
    provenance: { sourceIds: ['synthetic'], reviewState: 'user_confirmed' },
  },
];

/** Test-only protected data: create the same source, retained result, turn and explicit bookmark used by the real reader. */
export async function seedRecordsReading(database: SqlDatabase) {
  await database.execute(
    'CREATE TABLE IF NOT EXISTS records_reading_fixture (id TEXT PRIMARY KEY)',
  );
  if (
    (
      await database.execute(
        'SELECT id FROM records_reading_fixture WHERE id = ?',
        ['reading'],
      )
    ).rows.length
  )
    return;
  const records = createRecordRepository(database);
  await records.put('health_observation', {
    id: 'reading-observation',
    effectiveAt: '2026-10-01T01:00:00Z',
    recordedAt: '2026-10-01T01:00:00Z',
    ingestedAt: '2026-10-02T00:00:00Z',
    provenance: {
      origin: 'imported',
      sourceRecordIds: ['synthetic-source'],
      source: {
        system: 'healthkit',
        sourceIdentifier: 'com.example.synthetic',
      },
    },
    reviewState: { status: 'unreviewed' },
    observationKind: 'measurement',
    concept: 'heart_rate',
    value: { kind: 'quantity', amount: 72, unit: 'count/min' },
  });
  const read = createHealthContextReader(database);
  const registry = new LocalEvidenceReferenceRegistry();
  const report = await read(readingWindow, ['measurements']);
  const evidence = registerHealthContextEvidence({
    registry,
    read,
    report,
    scope: {
      kind: 'health_context_period',
      version: 1,
      topic: 'measurements',
      window: readingWindow,
    },
  });
  const captured = await captureSymptomSummarySources(
    {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          title: 'Synthetic summary heading',
          summary:
            'Synthetic summary opening. ' +
            'Synthetic summary continuation. '.repeat(18) +
            'Synthetic summary ending.',
          supportingEvidence: [evidence],
          contraryEvidence: [],
          missingData: [],
          uncertainty: '',
        },
      ],
    },
    registry,
    new AbortController().signal,
  );
  const saved = {
    ...captured,
    inputLineage: 'complete' as const,
    id: 'reading-summary',
    createdAt: '2026-10-05T00:00:00.000Z',
    modelName: 'Synthetic',
    modelId: 'synthetic',
    providerId: 'synthetic',
  };
  await createSymptomSummaryStorage(database).append(saved);
  const storage = createConversationArtifactStorage(database);
  const generation = await storage.currentGeneration();
  await storage.createSession('reading-session', generation);
  const turn = {
    id: 'reading-summary-turn',
    sessionId: 'reading-session',
    createdAt: saved.createdAt,
    question: 'Synthetic question',
    answer: 'Synthetic answer',
    providerId: saved.providerId,
    modelId: saved.modelId,
    status: 'complete' as const,
    sources: [],
    citations: [],
    healthSummary: { summaryId: saved.id, window: readingWindow },
  };
  await storage.startRequest({
    id: turn.id,
    sessionId: turn.sessionId,
    sessionVersion: 0,
    question: turn.question,
    createdAt: turn.createdAt,
  });
  await storage.append(turn);
  if (
    !(await storage.bookmarkHealthSummary({
      artifactId: turn.id,
      lease: { id: turn.sessionId, version: 0 },
      current: () => true,
    }))
  )
    throw new Error('Synthetic summary bookmark was not admitted');
  await database.execute(
    'INSERT INTO records_reading_fixture (id) VALUES (?)',
    ['reading'],
  );
}
