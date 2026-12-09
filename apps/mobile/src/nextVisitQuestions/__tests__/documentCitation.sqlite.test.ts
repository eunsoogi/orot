// Synthetic data only. Fresh imported-document citations are named on the
// card; saved citations and other records keep their existing generic copy.
import { syntheticDocumentVisitEvidence } from '../../medicalDocuments/testSupport/syntheticDocumentVisitEvidence';
import { undatedDocumentCount, documentCaveatText } from '../documentCaveat';
import {
  citationAccessibilityLabel,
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
  [CONFIRMED, '근거 열기, synthetic-checkup.pdf, 검사일 2035-02-20, 1쪽'],
  [undefined, '근거 열기, synthetic-checkup.pdf, 검사일 미확인, 1쪽'],
])(
  'names a document citation for VoiceOver with the action first (%s)',
  async (effectiveAt, spoken) => {
    const item = await syntheticDocumentVisitEvidence(effectiveAt);
    expect(citationAccessibilityLabel([item, source], 0)).toBe(spoken);
    // Other and saved citations keep their visible text as their name.
    expect(citationAccessibilityLabel([item, source], 1)).toBeUndefined();
    const saved = { ...item, content: '', locator: undefined };
    expect(citationAccessibilityLabel([saved], 0)).toBeUndefined();
  },
);

test('two citations that would read the same are told apart by position', async () => {
  const item = await syntheticDocumentVisitEvidence();
  const citations = [item, source, { ...item, evidenceId: 'other-span' }];
  expect(citationButtonLabel(citations, 0)).toBe(
    'synthetic-checkup.pdf · 검사일 미확인 · 1쪽 · 근거 1',
  );
  expect(citationButtonLabel(citations, 2)).toBe(
    'synthetic-checkup.pdf · 검사일 미확인 · 1쪽 · 근거 3',
  );
  expect(citationAccessibilityLabel(citations, 2)).toBe(
    '근거 열기, synthetic-checkup.pdf, 검사일 미확인, 1쪽, 근거 3',
  );
  expect(citationButtonLabel([item, source], 0)).toBe(
    'synthetic-checkup.pdf · 검사일 미확인 · 1쪽',
  );
});

test('counts each cited undated document once across the shown questions', async () => {
  const undated = await syntheticDocumentVisitEvidence();
  const dated = await syntheticDocumentVisitEvidence(CONFIRMED);
  const otherSpan = { ...undated, evidenceId: 'other-span' };
  expect(
    undatedDocumentCount([
      { citations: [undated, source] },
      { citations: [otherSpan, dated] },
    ]),
  ).toBe(1);
  expect(
    undatedDocumentCount([
      { citations: [undated] },
      { citations: [], undatedDocumentIds: ['saved-document'] },
    ]),
  ).toBe(2);
  expect(documentCaveatText([{ citations: [undated] }])).toBe(
    '검사일이 확인되지 않은 문서 1건도 근거로 썼어요. 최근 검사가 아닐 수 있으니 근거에서 문서를 확인해 주세요.',
  );
  // A confirmed date, another record, or a saved question with no mark says nothing.
  expect(
    documentCaveatText([
      { citations: [dated, source] },
      { citations: [{ ...undated, content: '' }] },
    ]),
  ).toBeUndefined();
});
