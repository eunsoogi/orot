import { materialConceptWord } from '../materialWords';
import type { LanguageModelRequest } from '@orot/model-runtime';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { reportObservation } from './dailyReportFailureStageFixtures';

const title = 'Synthetic custody PDF';
export const custodyCases = [
  { name: 'unread without callback', quoted: false, selected: 'second' },
  {
    name: 'unread sibling after a valid quote',
    quoted: true,
    selected: 'second',
  },
  { name: 'quoted page after a valid quote', quoted: true, selected: 'first' },
  { name: 'bare parent without callback', quoted: false, selected: 'parent' },
] as const;

export const prefix = 'A'.repeat(500);
export const quote = 'Synthetic page-one observation.';
export const secondPreview = 'B'.repeat(500);
export const secondPage = 'Synthetic page-two unread observation.';
type Fact = { index: number; text: string };

export async function saveTwoPageFixture(database: SqlDatabase) {
  const records = createRecordRepository(database);
  await records.put('health_observation', reportObservation);
  const first = syntheticCheckupDocument(undefined, title, prefix + quote);
  const secondText = secondPreview + secondPage;
  const secondId = first.id + '-page-2';
  await saveSyntheticDocument(
    database,
    {
      ...first,
      sections: [
        ...first.sections,
        {
          id: secondId,
          pageNumber: 2,
          text: secondText,
          startOffset: 0,
          endOffset: secondText.length,
        },
      ],
    },
    '2035-01-01T00:00:00Z',
    '2035-01-01T06:00:00.000Z',
  );
  const firstId = first.sections[0]!.id;
  for (const [id, page] of [
    [firstId, 1],
    [secondId, 2],
  ] as const)
    expect(await records.get('evidence_span', id)).toMatchObject({
      sourceRecordId: first.id,
      locator: { kind: 'document_range', pageNumber: page },
    });
  return { firstId, secondId, parentId: first.id };
}

export function factOrdinal(
  request: LanguageModelRequest,
  slot?: 1 | 2 | 'parent',
) {
  const input = request.messages.find(message => message.role === 'user');
  if (input?.role !== 'user' || typeof input.content !== 'string')
    throw new Error('Missing Daily facts in the actual selected request.');
  const { facts } = JSON.parse(input.content) as { facts: readonly Fact[] };
  expect(facts.length).toBeLessThanOrEqual(8);
  const page = (number: 1 | 2) =>
    facts.find(
      fact =>
        fact.text.includes('"textRequiresRead":true') &&
        fact.text.includes(`"page":${number},`),
    );
  if (slot === 'parent') {
    // Prove both real deferred page cells point to the same projected parent.
    const parentOf = (fact: Fact | undefined) =>
      fact
        ? (JSON.parse(fact.text) as { parentFact?: number }).parentFact
        : undefined;
    const index = parentOf(page(1));
    expect(index).toEqual(parentOf(page(2)));
    const parent = facts.find(fact => fact.index === index);
    if (!parent) throw new Error('Missing issued parent metadata.');
    expect(parent.text).toContain(`Medical document: ${title}; exam=`);
    return parent.index;
  }
  const entry =
    slot === undefined
      ? facts.find(fact =>
          fact.text.includes(materialConceptWord(reportObservation.concept)),
        )
      : page(slot);
  if (!entry) throw new Error('Missing issued cell for the synthetic record.');
  return entry.index;
}
