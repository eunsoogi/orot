// Host SQLite coverage: imported checkup documents reach Disease Possibility
// tool inputs with title and exam-date context.
// The RAG ranker is a pass-through stub; on-device E5 ranking is not exercised.
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { MEDICAL_DOCUMENT_USE_GUIDANCE } from '../../../healthEvidence/medicalDocumentGuidance';
import { diseaseHypothesisTask } from '../../../diseaseHypotheses/task';
import { symptomSummaryTask } from '../../../diseaseHypotheses/symptomSummaryTask';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';

function request(query: string): EvidenceSearchRequest {
  return {
    operationRunId: 'synthetic-document-run',
    operationKey: 'tool-1',
    input: { query },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 6,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  };
}

async function withData(
  run: (
    data: AiFeatureLocalData,
    database: ReturnType<typeof createHealthEvidenceTestDatabase>['database'],
  ) => Promise<void>,
) {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      const data: AiFeatureLocalData = {
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        memoryStorage: { listRecords: async () => [] },
        loadMemoryRecords: async () => [],
        rag: {
          index: async () => {},
          search: async (_query, chunks) =>
            chunks.map(chunk => ({
              chunk,
              score: 1,
              lexicalRank: 1,
              vectorRank: 1,
            })),
        },
      };
      await run(data, database);
    },
  );
}

test('Disease Possibility personal search reaches a relevant checkup but not for an unrelated query', async () => {
  await withData(async (data, database) => {
    const document = syntheticCheckupDocument();
    await saveSyntheticDocument(
      database,
      document,
      '2035-02-20T00:00:00+09:00',
    );
    const registry = new LocalEvidenceReferenceRegistry();
    const personal = toolsFor(undefined, data, registry, 6).find(
      tool => tool.id === 'local-personal-records',
    )!;
    const related = await personal.search(request('공복혈당'));
    if ('status' in related) throw new Error('Synthetic search failed.');
    expect(related.items.map(item => item.content)).toEqual([
      expect.stringContaining('"examDate":"2035-02-20"'),
    ]);
    expect(related.items[0]!.content).toContain(
      '"title":"synthetic-checkup.pdf"',
    );
    expect(related.items[0]!.reviewState).toBe('unreviewed');
    expect(registry.resolve(related.items[0]!)?.locator).toMatchObject({
      kind: 'document_range',
      pageNumber: 1,
    });
    const unrelated = await personal.search(request('수면 패턴'));
    if ('status' in unrelated) throw new Error('Synthetic search failed.');
    expect(unrelated.items).toEqual([]);
  });
});

test('summary and disease prompts carry the document rules', () => {
  for (const prompt of [
    diseaseHypothesisTask.systemPrompt,
    symptomSummaryTask.systemPrompt,
  ]) {
    expect(prompt).toContain(MEDICAL_DOCUMENT_USE_GUIDANCE);
    expect(prompt).toContain('do not diagnose from the document');
    expect(prompt).toContain('never use importedAt as the exam date');
  }
});
