// Synthetic data only. Fresh imported-document citations are named on the
// card; saved citations and other records keep their existing generic copy.
import { syntheticDocumentVisitEvidence } from '../../medicalDocuments/testSupport/syntheticDocumentVisitEvidence';
import { currentEvidenceCaveats } from '../../aiFeatures/integration/visitEvidenceCaveats';
import {
  citationButtonLabel,
  citationExcerptText,
  citationKey,
  documentCitationLabel,
} from '../documentCitation';
import { source } from '../testSupport/fixtures';

const CONFIRMED = '2035-02-20T00:00:00+09:00';

test.each([
  [CONFIRMED, 'synthetic-checkup.pdf · 검사일 2035-02-20 · 1쪽'],
  [undefined, 'synthetic-checkup.pdf · 검사일 미확인 · 1쪽'],
])(
  'names a fresh document citation with exam date %s',
  async (effectiveAt, label) => {
    const item = await syntheticDocumentVisitEvidence(effectiveAt);
    expect(documentCitationLabel(item)).toBe(label);
    expect(citationButtonLabel([item], 0)).toBe(label);
    expect(citationButtonLabel([item, source], 0)).toBe(label);
    const text = citationExcerptText(item);
    expect(text).toContain('LDL 콜레스테롤 162 mg/dL');
    expect(text).not.toContain('medical_document:');
    expect(text).not.toContain('{');
  },
);

test('saved citations and other records keep the generic copy', async () => {
  const item = await syntheticDocumentVisitEvidence(CONFIRMED);
  // Saved citations carry no excerpt content, so nothing is parsed or read.
  const saved = { ...item, content: '', locator: undefined };
  expect(documentCitationLabel(saved)).toBeUndefined();
  expect(citationButtonLabel([saved], 0)).toBe('근거 1개 보기');
  expect(citationButtonLabel([source, saved], 1)).toBe('근거 보기 2');
  expect(documentCitationLabel(source)).toBeUndefined();
  expect(citationExcerptText(source)).toBe(source.content);
  const memory = { ...item, sourceKind: 'reviewed_memory' as const };
  expect(documentCitationLabel(memory)).toBeUndefined();
  expect(citationExcerptText(memory)).toBe(item.content);
});

test('two spans of one source with one time never share a key', () => {
  const spans = [source, { ...source, content: '다른 합성 문장' }];
  const keys = spans.map((reference, index) => citationKey(reference, index));
  expect(new Set(keys).size).toBe(2);
});

test.each([
  [undefined, true],
  [CONFIRMED, false],
])(
  'warns about an undated document only when one was collected (%s)',
  async (effectiveAt, warned) => {
    const item = await syntheticDocumentVisitEvidence(effectiveAt);
    const caveats = currentEvidenceCaveats([
      {
        memoryStatus: 'available',
        batch: { items: [item], coverage: [], conflicts: [] },
      },
    ]);
    expect(caveats.includes('document_exam_date_unknown')).toBe(warned);
    expect(
      currentEvidenceCaveats([
        { memoryStatus: 'available', batch: { coverage: [], conflicts: [] } },
      ]),
    ).toEqual([]);
  },
);
