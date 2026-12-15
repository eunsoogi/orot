// Host SQLite coverage through the app's SQLite full-text search ranker: a
// broad conversation request (such as a Disease Possibility report) reaches
// imported photo documents whose generic titles and OCR words it does not
// contain, keeping each excerpt's confirmed exam date or date-unknown state.
// All titles and values are synthetic.
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { EvidenceChunk } from '@orot/rag';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { SqlCipherRagFullTextSearchStore } from '../../../storage/ragFullTextSearch';
import {
  SYNTHETIC_IMPORTED_AT,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';

const BROAD = '질병 가능성 보고서';
const HEIC = syntheticCheckupDocument(
  '00000000-0000-4000-8000-000000000091',
  '사진.heic',
  '혈액검사 결과지 (합성 예시)\n총콜레스테롤 245 mg/dL',
);
const JPG = syntheticCheckupDocument(
  '00000000-0000-4000-8000-000000000092',
  '사진.jpg',
  '건강검진 결과 (합성 예시)\n공복혈당 103 mg/dL',
);

function request(query: string): EvidenceSearchRequest {
  return {
    operationRunId: 'synthetic-document-read-run',
    operationKey: `tool-${query}`,
    input: { query },
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 6,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  };
}

async function withPhotos(
  run: (
    search: (
      tool: string,
      query: string,
    ) => Promise<
      readonly {
        readonly content: string;
        readonly effectiveTime: string | null;
      }[]
    >,
  ) => Promise<void>,
) {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      // No exam date was confirmed for the HEIC photo; the JPG photo has one.
      await saveSyntheticDocument(database, HEIC);
      await saveSyntheticDocument(database, JPG, '2035-02-20T00:00:00+09:00');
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
      await run(async (id, query) => {
        const registry = new LocalEvidenceReferenceRegistry();
        const tool = toolsFor(undefined, data, registry, 6, true, 'rag').find(
          candidate => candidate.id === id,
        );
        if (!tool) throw new Error(`The conversation has no ${id} tool.`);
        const batch = await tool.search(request(query));
        if ('status' in batch) throw new Error('Synthetic search failed.');
        return batch.items.map(item => ({
          content: item.content,
          effectiveTime: item.effectiveTime,
        }));
      });
    },
  );
}

const excerpt = (content: string) =>
  JSON.parse(content.slice('medical_document: '.length)) as {
    title: string;
    examDate: string | null;
    examDateStatus: string;
    importedAt: string;
    lines: string[];
  };

test('a broad conversation request reads date-unknown and dated photo documents with their original text', async () => {
  await withPhotos(async search => {
    const items = await search('local-medical-documents', BROAD);
    expect(items).toHaveLength(2);
    const [dated, unknown] = items.map(item => ({
      ...excerpt(item.content),
      effectiveTime: item.effectiveTime,
    }));
    // The confirmed exam date is kept; dated excerpts come first.
    expect(dated).toMatchObject({
      title: '사진.jpg',
      examDate: '2035-02-20',
      examDateStatus: 'user_confirmed',
      lines: ['건강검진 결과 (합성 예시)', '공복혈당 103 mg/dL'],
    });
    expect(dated!.effectiveTime).toBe('2035-02-20T00:00:00+09:00');
    // No confirmed date: date-unknown, never the import time.
    expect(unknown).toMatchObject({
      title: '사진.heic',
      examDate: null,
      examDateStatus: 'unknown',
      importedAt: SYNTHETIC_IMPORTED_AT,
      lines: ['혈액검사 결과지 (합성 예시)', '총콜레스테롤 245 mg/dL'],
    });
    expect(unknown!.effectiveTime).toBeNull();
  });
});

test('the document read ranks query matches first and stays limited to imported documents', async () => {
  await withPhotos(async search => {
    const items = await search('local-medical-documents', '콜레스테롤');
    expect(items.map(item => excerpt(item.content).title)).toEqual([
      '사진.heic',
      '사진.jpg',
    ]);
    expect(
      items.every(item => item.content.startsWith('medical_document: ')),
    ).toBe(true);
  });
});

test('the personal-record search keeps its query-word admission for documents', async () => {
  await withPhotos(async search => {
    // A broad request names no document word: no document joins this search.
    expect(await search('local-personal-records', BROAD)).toEqual([]);
    const named = await search('local-personal-records', '총콜레스테롤');
    expect(named.map(item => excerpt(item.content).title)).toEqual([
      '사진.heic',
    ]);
  });
});
