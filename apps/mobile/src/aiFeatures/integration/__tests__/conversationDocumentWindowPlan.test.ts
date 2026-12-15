import { medicalDocumentEvidenceContent } from '@orot/rag';
import type { EvidenceReference } from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerCanonicalDocumentPromptEvidence } from '../canonicalDocumentPromptEvidence';
import {
  documentPageWindowPlan,
  planOwnedConversationDocumentWindows,
} from '../conversationDocumentWindowPlan';
import {
  makeMedicalDocumentEvidenceSpans,
  makeMedicalDocumentSourceRecord,
} from '../../../medicalDocuments/medicalDocumentImportRecords';
import { syntheticCheckupDocument } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';

test('whole original lines, CRLF and surrogate pairs survive lossless quote planning', () => {
  const short = '🩺 합성 검사\r\n중성지방 170 mg/dL\n';
  const long = '수'.repeat(161) + '\r';
  const tail = '단위가 포함된 수치 70 kg';
  const text = short + long + tail;
  const plan = documentPageWindowPlan(text, 2);
  expect(plan).toEqual({
    windows: [
      { start: 0, end: short.length, text: short },
      { start: short.length + long.length, end: text.length, text: tail },
    ],
    unreflected: [{ start: short.length, end: short.length + long.length }],
  });
  expect(documentPageWindowPlan(text, 1)?.unreflected).toEqual([
    { start: short.length, end: text.length },
  ]);
  expect(documentPageWindowPlan(text, 9)).toBeUndefined();
});

function ownedSource() {
  const start = 51;
  const importedAt = '2035-01-02T00:00:00Z';
  const documentId = '00000000-0000-4000-8000-000000000210';
  const text = `합성 검사 ${documentId}\r\n중성지방 170 mg/dL\n${'가'.repeat(165)}`;
  const staged = syntheticCheckupDocument(documentId, '합성 검사.pdf', text);
  const document = {
    ...staged,
    sections: [
      {
        ...staged.sections[0]!,
        startOffset: start,
        endOffset: start + text.length,
      },
    ],
  };
  const source = makeMedicalDocumentSourceRecord(document, importedAt);
  const span = makeMedicalDocumentEvidenceSpans(document, importedAt)[0]!;
  const original: EvidenceReference = {
    sourceKind: 'personal_record',
    sourceId: source.id,
    sourceRevision: 'source-revision',
    evidenceId: span.id,
    evidenceRevision: 'span-revision',
    locator: span.locator!,
    effectiveTime: null,
    reviewState: 'unreviewed',
  };
  const records = [
    { kind: 'source_record', record: source },
    { kind: 'evidence_span', record: span },
  ] as const;
  const registry = new LocalEvidenceReferenceRegistry();
  const validate = jest.fn(async () => true);
  const readSource = jest.fn(async () => ({
    status: 'available' as const,
    document: { sourceKind: 'personal_record' as const, records },
  }));
  const item = registry.add({
    reference: original,
    validate,
    readSource,
    content: medicalDocumentEvidenceContent(span, {
      title: source.title!,
      ingestedAt: importedAt,
    }),
  });
  return {
    start,
    documentId,
    text,
    records,
    registry,
    item,
    original,
    validate,
    readSource,
  };
}

test('owned ranges keep the exact original page/offset witness and expose only redacted lines', async () => {
  const {
    start,
    documentId,
    text,
    records,
    registry,
    item,
    original,
    readSource,
  } = ownedSource();
  const signal = new AbortController().signal;
  await expect(
    planOwnedConversationDocumentWindows(registry, item, 2, signal),
  ).resolves.toBeUndefined();
  expect(readSource).not.toHaveBeenCalled();

  registerCanonicalDocumentPromptEvidence(registry, item, records);
  const plan = await planOwnedConversationDocumentWindows(
    registry,
    item,
    2,
    signal,
  );
  expect(plan?.original).toEqual(original);
  expect(plan?.windows).toHaveLength(1);
  const end = start + text.length - 165;
  expect(plan?.windows[0]).toMatchObject({ start, end });
  expect(plan?.windows[0]?.text).not.toContain(documentId);
  expect(plan?.windows[0]?.text).toContain('중성지방 170 mg/dL');
  expect(plan?.unreflected).toEqual([{ start: end, end: start + text.length }]);
});

test('scope revocation or a same-length content change never supplies a window', async () => {
  const { records, registry, item, readSource, validate } = ownedSource();
  registerCanonicalDocumentPromptEvidence(registry, item, records);
  const controller = new AbortController();
  controller.abort();
  await expect(
    planOwnedConversationDocumentWindows(registry, item, 2, controller.signal),
  ).resolves.toBeUndefined();
  expect(readSource).not.toHaveBeenCalled();
  readSource.mockResolvedValueOnce({
    status: 'available',
    document: {
      sourceKind: 'personal_record',
      records: [
        records[0],
        {
          ...records[1],
          record: {
            ...records[1].record,
            text: records[1].record.text.replace('170', '190'),
          },
        },
      ],
    },
  });
  await expect(
    planOwnedConversationDocumentWindows(
      registry,
      item,
      2,
      new AbortController().signal,
    ),
  ).resolves.toBeUndefined();
  validate.mockResolvedValue(false);
  await expect(
    planOwnedConversationDocumentWindows(
      registry,
      item,
      2,
      new AbortController().signal,
    ),
  ).resolves.toBeUndefined();
});
