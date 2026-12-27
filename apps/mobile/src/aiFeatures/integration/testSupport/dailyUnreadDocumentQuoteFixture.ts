import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import type { prepareDailyAppleOwnerFixture } from './dailyAppleOwnerFixture';

const siblingId = 'synthetic-other-deferred-page';
const unrelatedTitle = 'Synthetic unrelated import';
const shortText =
  'Synthetic separate note: pulse 74 beats per minute at 09:00Z.';
const unread = 'Unsent secondary page measurement: '.repeat(18);

export type NoQuoteMode = (typeof noRelevantQuoteCases)[number][0];
type Fact = { index: number; text: string };

export async function prepareUnreadDocumentQuoteControls(
  database: SqlDatabase,
  records: ReturnType<typeof createRecordRepository>,
  fixture: Awaited<ReturnType<typeof prepareDailyAppleOwnerFixture>>,
  mode: NoQuoteMode,
) {
  if (mode === 'select unread same-document sibling only') {
    const issued = await records.get('evidence_span', fixture.excerpt.id);
    if (!issued || issued.locator?.kind !== 'document_range')
      throw new Error('Missing canonical synthetic document source.');
    await records.put('evidence_span', {
      ...issued,
      id: siblingId,
      pageNumber: 2,
      text: unread,
      locator: {
        kind: 'document_range',
        pageNumber: 2,
        startOffset: 0,
        endOffset: unread.length,
      },
    });
    return { source: 'evidence_span', recordId: siblingId } as const;
  }
  if (
    mode !== 'select unrelated import parent only' &&
    mode !== 'select independently delivered short excerpt'
  )
    return;
  const document = syntheticCheckupDocument(
    '00000000-0000-4000-8000-000000000002',
    unrelatedTitle,
    shortText,
  );
  const at = '2035-01-01T08:00:00.000Z';
  await saveSyntheticDocument(
    database,
    document,
    '2035-01-01T00:00:00+00:00',
    at,
  );
  const [excerpt] = makeMedicalDocumentEvidenceSpans(document, at);
  if (!excerpt) throw new Error('Missing short synthetic source.');
  return mode === 'select unrelated import parent only'
    ? ({ source: 'source_record', recordId: excerpt.sourceRecordId } as const)
    : ({ source: 'evidence_span', recordId: excerpt.id } as const);
}

const deferredPage = (fact: Fact, page: number) =>
  fact.text.includes('"textRequiresRead":true') &&
  (JSON.parse(fact.text.split('\\n')[0]!) as { page?: number }).page === page;

export function selectedFixtureDocument(
  facts: readonly Fact[],
  mode: NoQuoteMode,
) {
  return mode === 'select unread same-document sibling only'
    ? facts.find(fact => deferredPage(fact, 1))
    : facts.find(fact => fact.text.includes('"textRequiresRead":true'));
}

export function unreadDocumentWriterSelection(
  facts: readonly Fact[],
  mode: NoQuoteMode,
) {
  let index: number | undefined;
  if (mode === 'select unread same-document sibling only') {
    expect(facts.some(fact => fact.text.includes(unread))).toBe(false);
    index = facts.find(fact => deferredPage(fact, 2))?.index;
  } else if (mode === 'select unrelated import parent only') {
    index = facts.find(
      fact =>
        fact.text.includes(unrelatedTitle) && !fact.text.includes(shortText),
    )?.index;
  } else if (mode === 'select independently delivered short excerpt') {
    index = facts.find(fact => fact.text.includes(shortText))?.index;
  } else return;
  if (index === undefined)
    throw new Error('Missing exact synthetic final index.');
  return [index];
}

export const noRelevantQuoteCases = [
  ['select existing evidence', true, true, null],
  ['valid nonempty quote', true, true, null],
  ['select skipped index', true, false, 'malformed_output'],
  ['select owning document metadata', true, false, 'malformed_output'],
  ['select foreign index', true, false, 'malformed_output'],
  ['cite skipped index in analysis', true, true, null],
  [
    'underlying document is the only evidence',
    false,
    false,
    'source_unavailable',
  ],
  ['typed provider refusal', false, false, 'provider_refused'],
  ['unfinished quote', false, false, 'provider_output_length'],
  ['invalid range', false, false, 'malformed_output'],
  ['malformed empty reply', false, false, 'malformed_output'],
  ['actual source deletion', false, false, null],
  ['select unread same-document sibling only', true, false, 'malformed_output'],
  ['select unrelated import parent only', true, false, 'malformed_output'],
  ['select independently delivered short excerpt', true, true, null],
  ['selected owner withdrawn', false, false, null],
  ['database retired during the quote', false, false, null],
  ['operation cancelled', false, false, 'cancelled'],
] as const;
