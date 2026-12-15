// Host SQLite coverage through the app's SQLite full-text search ranker:
// shared file-name words and overlapping titles must not pull an unrelated
// imported document into Health Record Summary or Disease Possibility input.
// All titles and values are synthetic.
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { SqlCipherRagFullTextSearchStore } from '../../../storage/ragFullTextSearch';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';
import { createMedicalDocumentSearchTool } from '../medicalDocumentSearchTool';

const march = {
  fromInclusive: '2035-03-01T00:00:00.000Z',
  toExclusive: '2035-04-01T00:00:00.000Z',
  timeZone: 'UTC',
};
const GLUCOSE = '종합건강검진 결과 (합성 예시)\n공복혈당 103 mg/dL';
const ANKLE = '관절 가동 범위 (합성 예시)\n발목 굽힘 24도';

function request(query: string): EvidenceSearchRequest {
  return {
    operationRunId: 'synthetic-lexical-run',
    operationKey: `tool-${query}`,
    input: { query },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 6,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  };
}

/** Saves the glucose and ankle documents, then returns both feature searches. */
async function withTwoDocuments(
  titles: { readonly glucose: string; readonly ankle: string },
  ankleExamDate: string | undefined,
  run: (
    search: (
      feature: 'summary' | 'disease',
      query: string,
    ) => Promise<{
      readonly contents: readonly string[];
      readonly gaps: readonly string[];
    }>,
  ) => Promise<void>,
) {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      await saveSyntheticDocument(
        database,
        syntheticCheckupDocument(
          '00000000-0000-4000-8000-000000000061',
          titles.glucose,
          GLUCOSE,
        ),
        '2035-03-01T00:00:00+00:00',
      );
      await saveSyntheticDocument(
        database,
        syntheticCheckupDocument(
          '00000000-0000-4000-8000-000000000062',
          titles.ankle,
          ANKLE,
        ),
        ankleExamDate,
      );
      const fullText = new SqlCipherRagFullTextSearchStore(database);
      const data: AiFeatureLocalData = {
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        memoryStorage: { listRecords: async () => [] },
        loadMemoryRecords: async () => [],
        rag: {
          index: async () => {},
          search: async (
            query: string,
            chunks: readonly EvidenceChunk[],
            limit = 8,
          ) =>
            (await fullText.search(query, chunks, limit)).map(
              (match, index) => ({
                chunk: chunks.find(chunk => chunk.id === match.chunkId)!,
                score: 1 / (index + 1),
                lexicalRank: index + 1,
                vectorRank: null,
              }),
            ),
        },
      };
      await run(async (feature, query) => {
        const registry = new LocalEvidenceReferenceRegistry();
        const tool =
          feature === 'summary'
            ? createMedicalDocumentSearchTool({
                data,
                registry,
                period: () => march,
              }).tool
            : toolsFor(undefined, data, registry, 6).find(
                candidate => candidate.id === 'local-personal-records',
              )!;
        const batch = await tool.search(request(query));
        if ('status' in batch) throw new Error('Synthetic search failed.');
        return {
          contents: batch.items.map(item => item.content),
          gaps: batch.coverage.flatMap(coverage => coverage.gaps),
        };
      });
    },
  );
}

const onlyGlucose = (contents: readonly string[]) => {
  expect(contents).toEqual([expect.stringContaining('공복혈당 103 mg/dL')]);
  expect(contents.join('\n')).not.toContain('발목');
};

test.each(['summary', 'disease'] as const)(
  '%s: a word shared by both file names does not admit the unrelated document',
  async feature => {
    await withTwoDocuments(
      { glucose: '자료-FIRST.pdf', ankle: '자료-OTHER.pdf' },
      undefined,
      async search => {
        onlyGlucose((await search(feature, '자료 공복혈당')).contents);
        onlyGlucose((await search(feature, '공복혈당')).contents);
        // A distinctive file-name word still names its own file.
        expect((await search(feature, 'OTHER')).contents).toEqual([
          expect.stringContaining('발목 굽힘 24도'),
        ]);
      },
    );
  },
);

test('the excluded-document count ignores a document matched only by a shared file-name word', async () => {
  await withTwoDocuments(
    { glucose: '자료-FIRST.pdf', ankle: '자료-OTHER.pdf' },
    '2035-02-28T00:00:00+00:00',
    async search => {
      const result = await search('summary', '자료 공복혈당');
      onlyGlucose(result.contents);
      expect(result.gaps.join('\n')).not.toContain('기간 밖');
    },
  );
});

test.each(['summary', 'disease'] as const)(
  '%s: naming a longer title does not also admit a title it contains',
  async feature => {
    await withTwoDocuments(
      { glucose: '건강검진-재검.pdf', ankle: '건강검진.pdf' },
      undefined,
      async search => {
        onlyGlucose((await search(feature, '건강검진-재검.pdf')).contents);
        onlyGlucose((await search(feature, '건강검진-재검')).contents);
        expect((await search(feature, '건강검진.pdf')).contents).toEqual([
          expect.stringContaining('발목 굽힘 24도'),
        ]);
      },
    );
  },
);
