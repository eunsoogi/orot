// At a Glance Disease Possibility for a broad request when there are more
// imported pages than one document read returns: every document's first page
// is read before any document's later pages, and documents that still could
// not be read are named in the saved notice. Deterministic synthetic model
// responses; real model wording is not verified. Synthetic data only.
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import type { StagedMedicalDocument } from '../../../medicalDocuments/medicalDocumentNativeBridge';
import { syntheticCheckupDocument } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { broadPossibilityDocumentReport as broadReport } from '../testSupport/mountedPossibilityDocumentReport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));
jest.mock('../../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

type Seed = {
  readonly document: StagedMedicalDocument;
  readonly examAt?: string;
};

const id = (n: number) =>
  `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
const photo = (n: number, title: string, examAt?: string): Seed => ({
  document: syntheticCheckupDocument(
    id(n),
    title,
    `검사 결과지 ${n} (합성 예시)\n중성지방 ${150 + n} mg/dL`,
  ),
  examAt,
});
/** A synthetic report with one excerpt per page. */
function pdf(n: number, pages: number, examAt?: string): Seed {
  const sections = Array.from({ length: pages }, (_, index) => {
    const text = `종합검진 ${index + 1}쪽 (합성 예시)\n항목 ${index + 1}`;
    return {
      id: `${id(n)}-page-${index + 1}`,
      text,
      pageNumber: index + 1,
      startOffset: 0,
      endOffset: text.length,
    };
  });
  return {
    document: {
      ...syntheticCheckupDocument(id(n), '종합검진.pdf'),
      sections,
    },
    examAt,
  };
}
const HEIC = photo(1, '사진.heic');
const JPG = photo(2, '사진.jpg', '2035-02-20T00:00:00+09:00');
const recent = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    photo(
      10 + index,
      `최근-${index + 1}.jpg`,
      `2035-03-${String(10 + index).padStart(2, '0')}T00:00:00+09:00`,
    ),
  );

beforeEach(() => jest.clearAllMocks());

test('six recent dated photos do not crowd out the HEIC and JPG photos', async () => {
  const { read, pages, notices, rangeReceipts } = await broadReport(
    [HEIC, JPG, ...recent(6)],
    true,
  );
  expect(rangeReceipts).toEqual([]);
  expect(pages).toBe(8);
  expect(read).toEqual(expect.arrayContaining(['사진.heic', '사진.jpg']));
  expect(read).toHaveLength(8);
  expect(notices).toEqual([]);
});

const partialDocumentNotice = (examDate: string | null) => ({
  reason: 'partially_read',
  documents: [
    { title: '종합검진.pdf', examDate, admittedPages: 6, indexedPages: 7 },
  ],
});

test('a dated seven-page report does not crowd out the HEIC and JPG photos', async () => {
  const { read, pages, notices } = await broadReport([
    HEIC,
    JPG,
    pdf(30, 7, '2035-03-20T00:00:00+09:00'),
  ]);
  expect(pages).toBe(8);
  expect(read).toEqual(['사진.heic', '사진.jpg', '종합검진.pdf']);
  expect(notices).toEqual([partialDocumentNotice('2035-03-20')]);
});

test('a date-unknown seven-page report does not crowd out the date-unknown HEIC photo', async () => {
  // The HEIC sorts after every page of the report among date-unknown
  // excerpts (equal rank, larger ID), as with real random document IDs.
  const { read, notices } = await broadReport([
    photo(99, '사진.heic'),
    JPG,
    pdf(31, 7),
  ]);
  expect(read).toEqual(['사진.heic', '사진.jpg', '종합검진.pdf']);
  expect(notices).toEqual([partialDocumentNotice(null)]);
});

test('documents beyond one read are named as not reflected even when others were read', async () => {
  // Ten one-page documents for an eight-excerpt read: dated documents come
  // first (newest first), so the oldest dated photo and the HEIC are left.
  const { read, notices } = await broadReport([HEIC, JPG, ...recent(8)]);
  expect(read).toHaveLength(8);
  expect(read).not.toContain('사진.heic');
  expect(read).not.toContain('사진.jpg');
  expect(notices).toEqual([
    {
      reason: 'not_read',
      documents: [
        { title: '사진.heic', examDate: null },
        { title: '사진.jpg', examDate: '2035-02-20' },
      ],
    },
  ]);
});

test('a very long Korean page saves and reopens the exact source with a bounded window', async () => {
  const admitted = '중성지방 170 mg/dL';
  const omitted = 'SYNTHETIC_LONG_TAIL_CITATION_PROOF_39017';
  const text =
    '합성 검사 결과\n' +
    admitted +
    '\n' +
    '검사 결과 예시'.repeat(2000) +
    omitted;
  const { read, notices, rangeReceipts } = await broadReport(
    [{ document: syntheticCheckupDocument(id(75), '긴 검사 결과.pdf', text) }],
    true,
    { admitted, omitted },
  );
  expect(read).toEqual(['긴 검사 결과.pdf']);
  expect(notices).toEqual([]);
  expect(rangeReceipts).toEqual([
    {
      version: 1,
      ranges: [
        { start: 0, end: '합성 검사 결과\n중성지방 170 mg/dL\n'.length },
      ],
    },
  ]);
});
