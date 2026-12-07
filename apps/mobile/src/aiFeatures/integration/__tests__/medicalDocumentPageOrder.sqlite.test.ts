// Host SQLite coverage for which pages of a long imported document a broad
// conversation read (such as a Disease Possibility report) returns. A broad
// request ties every excerpt's score, and a real import gives each page a
// random UUID, so pages must be taken in page-number order (1, 2, …, 10), not
// in ID order. All titles and values are synthetic.
import { runMigrations } from '@orot/storage';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { StagedMedicalDocument } from '../../../medicalDocuments/medicalDocumentNativeBridge';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { toolsFor } from '../featureServiceExecution';
import type { AiFeatureLocalData } from '../localData';

const BROAD = '질병 가능성 보고서';
const PDF_ID = '00000000-0000-4000-8000-000000000399';
// Stand-ins for random page UUIDs: their text order is unrelated to the page
// order (page 1 sorts tenth, page 5 first).
const RANDOM_PREFIXES = 'ca3e0b871d94';
const randomPageId = (page: number) =>
  `${RANDOM_PREFIXES[page - 1]}${String(page).padStart(7, '0')}-1111-4111-8111-111111111111`;

function longReport(pageId: (page: number) => string): StagedMedicalDocument {
  const sections = Array.from({ length: 12 }, (_, index) => {
    const text = `종합검진 결과 (합성 예시)\n${index + 1}쪽 항목`;
    return {
      id: pageId(index + 1),
      text,
      pageNumber: index + 1,
      startOffset: 0,
      endOffset: text.length,
    };
  });
  return { ...syntheticCheckupDocument(PDF_ID, '종합검진.pdf'), sections };
}

const photo = (n: number, title: string) =>
  syntheticCheckupDocument(
    `00000000-0000-4000-8000-0000000003${String(n).padStart(2, '0')}`,
    title,
    `검사 결과지 ${n} (합성 예시)\n중성지방 ${150 + n} mg/dL`,
  );

/** Reads once with the conversation document tool; returns the report's pages. */
async function readReportPages(
  documents: readonly StagedMedicalDocument[],
): Promise<{ pages: number[]; titles: string[] }> {
  const { database, close } = createHealthEvidenceTestDatabase();
  try {
    await runMigrations(database);
    // No exam date is confirmed for any document.
    for (const document of documents)
      await saveSyntheticDocument(database, document);
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(database),
      repository: createLocalHealthEvidenceRepository(database),
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
      rag: passThroughRag,
    };
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = toolsFor(undefined, data, registry, 6, true, 'rag').find(
      candidate => candidate.id === 'local-medical-documents',
    )!;
    const request: EvidenceSearchRequest = {
      operationRunId: 'synthetic-page-order-run',
      operationKey: 'tool-page-order',
      input: { query: BROAD },
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    };
    const batch = await tool.search(request);
    if ('status' in batch) throw new Error('Synthetic search failed.');
    const excerpts = batch.items.map(
      item =>
        JSON.parse(item.content.slice('medical_document: '.length)) as {
          title: string;
          lines: string[];
        },
    );
    return {
      titles: excerpts.map(excerpt => excerpt.title),
      pages: excerpts
        .filter(excerpt => excerpt.title === '종합검진.pdf')
        .map(excerpt => Number(/(\d+)쪽 항목/.exec(excerpt.lines[1]!)![1]))
        .sort((left, right) => left - right),
    };
  } finally {
    close();
  }
}

test('a long report with random page IDs is read from its first page when each document gets one page', async () => {
  const others = Array.from({ length: 7 }, (_, index) =>
    photo(index + 1, index ? `사진-${index}.jpg` : '사진.heic'),
  );
  const { titles, pages } = await readReportPages([
    longReport(randomPageId),
    ...others,
  ]);
  expect(titles).toHaveLength(8);
  expect(pages).toEqual([1]);
});

test('a long report with random page IDs is read in page order after every document', async () => {
  const { titles, pages } = await readReportPages([
    longReport(randomPageId),
    photo(1, '사진.heic'),
    photo(2, '사진.jpg'),
  ]);
  expect(titles).toEqual(expect.arrayContaining(['사진.heic', '사진.jpg']));
  expect(pages).toEqual([1, 2, 3, 4, 5, 6]);
});

test('page numbers compare as numbers, not as text', async () => {
  // Sequential IDs sort page 10 before page 2 as text.
  const { pages } = await readReportPages([
    longReport(page => `${PDF_ID}-page-${page}`),
  ]);
  expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
});
