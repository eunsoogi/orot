// Host SQLite coverage: imported checkup documents reach Health Record Summary
// and Disease Possibility tool inputs with title and exam-date context.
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
import { createMedicalDocumentSearchTool } from '../medicalDocumentSearchTool';

const window = {
  fromInclusive: '2035-03-01T00:00:00.000Z',
  toExclusive: '2035-04-01T00:00:00.000Z',
  timeZone: 'UTC',
};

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

test('the summary document tool returns in-period and date-unknown checkups and explains the excluded one', async () => {
  await withData(async (data, database) => {
    const unknown = syntheticCheckupDocument(
      '00000000-0000-4000-8000-00000000000a',
      'synthetic-checkup-unknown.pdf',
    );
    const outside = syntheticCheckupDocument(
      '00000000-0000-4000-8000-00000000000c',
      'synthetic-checkup-old.pdf',
    );
    await saveSyntheticDocument(database, unknown);
    await saveSyntheticDocument(database, outside, '2034-11-20T00:00:00+00:00');
    const registry = new LocalEvidenceReferenceRegistry();
    const documents = createMedicalDocumentSearchTool({
      data,
      registry,
      period: () => window,
    });
    const batch = await documents.tool.search(request('콜레스테롤'));
    if ('status' in batch) throw new Error('Synthetic search failed.');
    expect(batch.items).toHaveLength(1);
    expect(batch.items[0]!.content).toContain(
      '"title":"synthetic-checkup-unknown.pdf"',
    );
    expect(batch.items[0]!.content).toContain('"examDateStatus":"unknown"');
    // An unreviewed extracted document is used as-is, with its page locator.
    expect(batch.items[0]!.reviewState).toBe('unreviewed');
    expect(registry.resolve(batch.items[0]!)?.locator).toMatchObject({
      kind: 'document_range',
      pageNumber: 1,
    });
    expect(batch.coverage[0]!.gaps).toEqual(
      expect.arrayContaining([
        '검사일이 요청한 기간 밖인 관련 의료 문서 1건은 반영하지 않았어요.',
      ]),
    );
    expect(documents.admits(batch.items[0]!, window)).toBe(true);
    expect(
      documents.admits(
        { ...batch.items[0]!, evidenceId: 'not-returned' },
        window,
      ),
    ).toBe(false);
  });
});

test('the summary document tool reads no document until the period is set, whatever the call order', async () => {
  await withData(async (data, database) => {
    const dated = [
      ['00000000-0000-4000-8000-000000000021', '2035-02-28T00:00:00+00:00'],
      ['00000000-0000-4000-8000-000000000022', '2035-03-15T00:00:00+00:00'],
      ['00000000-0000-4000-8000-000000000023', '2035-04-01T00:00:00+00:00'],
    ] as const;
    for (const [id, effectiveAt] of dated)
      await saveSyntheticDocument(
        database,
        syntheticCheckupDocument(
          id,
          `synthetic-${effectiveAt.slice(0, 10)}.pdf`,
        ),
        effectiveAt,
      );
    let period: typeof window | undefined;
    const documents = createMedicalDocumentSearchTool({
      data,
      registry: new LocalEvidenceReferenceRegistry(),
      period: () => period,
    });
    // Documents first: nothing is read, and the model is told to set the period.
    const first = await documents.tool.search(request('공복혈당'));
    if ('status' in first) throw new Error('Synthetic search failed.');
    expect(first.items).toEqual([]);
    expect(first.coverage[0]!.gaps[0]).toContain('local-health-context first');
    // After the period tool admits March, only the March document comes back.
    period = window;
    const second = await documents.tool.search(request('공복혈당'));
    if ('status' in second) throw new Error('Synthetic search failed.');
    expect(second.items.map(item => item.effectiveTime)).toEqual([
      '2035-03-15T00:00:00+00:00',
    ]);
  });
});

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

test('summary and disease prompts carry the document rules and keep replaced sentences intact', () => {
  for (const prompt of [
    diseaseHypothesisTask.systemPrompt,
    symptomSummaryTask.systemPrompt,
  ]) {
    expect(prompt).toContain(MEDICAL_DOCUMENT_USE_GUIDANCE);
    expect(prompt).toContain('do not diagnose from the document');
    expect(prompt).toContain('never use importedAt as the exam date');
  }
  // The conversation summary service rewrites these exact sentences.
  expect(symptomSummaryTask.systemPrompt).toContain(
    'For this broad summary prefer local-health-context with detail=summary across all available topics.',
  );
});
