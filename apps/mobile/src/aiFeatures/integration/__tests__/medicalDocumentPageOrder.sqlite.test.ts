// Host SQLite coverage for which pages of a long imported document a broad
// conversation read (such as a Disease Possibility report) returns. A broad
// request ties every excerpt's score, and a real import gives each page a
// random UUID, so pages must be taken in page-number order (1, 2, …, 10), not
// in ID order. All titles and values are synthetic.
import { installAgentMemorySchema } from '../../../storage/agentMemorySchema';
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import type { StagedMedicalDocument } from '../../../medicalDocuments/medicalDocumentNativeBridge';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import {
  passThroughRag,
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { captureConversationSources } from '../captureConversationSources';
import { readMedicalDocumentReportContext } from '../../../generatedReports/medicalDocumentReportContext';
import {
  parseSavedMedicalDocumentContext,
  savedMedicalDocumentNotices,
} from '../../../generatedReports/medicalDocumentReportDisplay';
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
  reportContext = false,
) {
  return withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      // The app has its deletion marks before any read.
      await database.transaction(installAgentMemorySchema);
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
      const contextReads = jest.fn(database.execute.bind(database));
      const context = reportContext
        ? await readMedicalDocumentReportContext(
            { ...database, execute: contextReads },
            {
              sources: (
                await captureConversationSources(
                  batch.items,
                  registry,
                  request.signal,
                )
              ).sources,
            },
          )
        : undefined;
      return {
        context,
        contextReads: contextReads.mock.calls.length,
        titles: excerpts.map(excerpt => excerpt.title),
        pages: excerpts
          .filter(excerpt => excerpt.title === '종합검진.pdf')
          .flatMap(excerpt => {
            const page = /(\d+)쪽 항목/.exec(excerpt.lines[1] ?? '')?.[1];
            return page === undefined ? [] : [Number(page)];
          })
          .sort((left, right) => left - right),
      };
    },
  );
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

test('records only distinct admitted pages from the bounded UUID document read', async () => {
  const original = longReport(randomPageId);
  const first = original.sections[0]!;
  const { context, contextReads, pages } = await readReportPages(
    [
      {
        ...original,
        sections: [
          ...original.sections,
          { ...first, id: 'ffffffff-0000-4000-8000-000000000000' },
          // Text-only OCR has no positive page number and must not extend the denominator.
          {
            id: 'ffffffff-0000-4000-8000-000000000001',
            text: '합성 위치 미확인',
            startOffset: 0,
            endOffset: 8,
          },
        ],
      },
    ],
    true,
  );
  expect(pages).toHaveLength(8);
  const admittedPages = new Set(pages).size;
  expect(admittedPages).toBeLessThan(8);
  expect(contextReads).toBe(2);
  const restored = parseSavedMedicalDocumentContext(
    JSON.parse(JSON.stringify(context)),
  );
  expect(restored?.notices).toEqual([
    {
      reason: 'partially_read',
      documents: [
        {
          title: '종합검진.pdf',
          examDate: null,
          admittedPages,
          indexedPages: 12,
        },
      ],
    },
  ]);
  expect(savedMedicalDocumentNotices(restored)).toEqual([
    `종합검진.pdf(검사일 미확인): 검색 가능한 12쪽 중 ${admittedPages}쪽을 참고 자료로 제공했어요. 필요한 쪽은 원본 문서에서 확인해 주세요.`,
  ]);
});

test('fully admitted and page-unknown documents do not get partial-page notices', async () => {
  const original = longReport(randomPageId);
  const unknown = photo(1, '합성 위치 미확인.txt');
  const { context, contextReads } = await readReportPages(
    [
      { ...original, sections: [original.sections[0]!, original.sections[3]!] },
      {
        ...unknown,
        sections: unknown.sections.map(
          ({ pageNumber: _page, ...section }) => section,
        ),
      },
    ],
    true,
  );
  expect(contextReads).toBe(2);
  expect(context?.notices).toEqual([]);
});

test('old unread notices keep their text and unproved page counts are ignored', () => {
  const title = '읽지 않은 합성 문서.pdf';
  const document = { title, examDate: null };
  const saved = parseSavedMedicalDocumentContext({
    citations: {},
    notices: [
      { reason: 'not_read', documents: [document] },
      {
        reason: 'partially_read',
        documents: [
          { ...document, admittedPages: 0, indexedPages: 12 },
          { ...document, admittedPages: 12, indexedPages: 12 },
          { ...document, admittedPages: 2, indexedPages: 1 },
          { ...document, admittedPages: 1.5, indexedPages: 12 },
          { ...document, admittedPages: 2, indexedPages: '12' },
        ],
      },
    ],
  });
  expect(saved?.notices).toEqual([
    { reason: 'not_read', documents: [document] },
  ]);
  expect(savedMedicalDocumentNotices(saved)).toEqual([
    '이 보고서에는 가져온 문서가 반영되지 않았어요: 읽지 않은 합성 문서.pdf(검사일 미확인). 반영하려면 보고서를 다시 만들어 주세요.',
  ]);
});
