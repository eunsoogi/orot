// #3377: an uploaded recording transcript reaches Disease Possibility's model
// input. Disease Possibility has no overview view, so the stored transcript
// must come back through the ordinary record search that the service gives
// the model (featureServices.ts → toolsFor → readEvidenceCandidates).
// All rows are synthetic.
import { createRecordRepository, runMigrations } from '@orot/storage';
import type { EvidenceSearchOutcome } from '@orot/agent-runtime';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { passThroughRag } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import type { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import { createAiFeatureServices } from '../featureServices';
import type { AiFeatureLocalData } from '../localData';
import { apple, consent, selectionStore } from '../featureServiceFixtures';

const at = '2026-10-18T00:00:00.000Z';
const metadata = {
  effectiveAt: at,
  ingestedAt: at,
  recordedAt: at,
  reviewState: { status: 'unreviewed' as const },
};
const SPOKEN = 'Synthetic spoken headache note';

test('a stored recording transcript reaches the Disease Possibility tool result', async () => {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    await records.put('source_record', {
      ...metadata,
      id: 'recording',
      sourceKind: 'audio_recording',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
    });
    await records.transcripts.append([
      {
        ...metadata,
        id: 'transcript:r1',
        transcriptId: 'transcript',
        recordingSourceId: 'recording',
        segmentOrdinal: 0,
        revision: 1,
        text: SPOKEN,
        language: 'en-US',
        recordingDurationMs: 60_000,
        audioRange: { startMs: 0, endMs: 4_000 },
        provenance: {
          origin: 'derived',
          sourceRecordIds: ['recording'],
          source: {
            system: 'fixture',
            sourceIdentifier: 'engine',
            sourceVersion: '1',
          },
        },
      },
    ]);
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: passThroughRag,
    };
    const results: EvidenceSearchOutcome[] = [];
    const diseaseRunner = jest.fn(
      async (options: Parameters<typeof runDiseaseHypothesisAnalysis>[0]) => {
        const tool = options.tools.find(
          candidate => candidate.id === 'local-personal-records',
        );
        if (!tool) throw new Error('Expected the personal record tool.');
        results.push(
          await tool.search({
            operationRunId: 'synthetic-disease-run',
            operationKey: 'tool-1',
            input: { query: 'headache' },
            allowedScope: { sourceKinds: ['personal_record'] },
            resultLimit: 8,
            maxPayloadBytes: 64 * 1024,
            signal: new AbortController().signal,
          }),
        );
        return { status: 'insufficient_evidence' as const };
      },
    );
    const services = createAiFeatureServices(consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => apple,
      },
      loadLocalData: async () => data,
      diseaseRunner:
        diseaseRunner as unknown as typeof runDiseaseHypothesisAnalysis,
    });

    await services.generateDiseaseHypotheses();

    expect(diseaseRunner).toHaveBeenCalledTimes(1);
    const [result] = results;
    if (!result || !('items' in result))
      throw new Error('Expected local record results.');
    expect(result.items.map(item => item.content).join('\n')).toContain(SPOKEN);
  } finally {
    close();
  }
});
