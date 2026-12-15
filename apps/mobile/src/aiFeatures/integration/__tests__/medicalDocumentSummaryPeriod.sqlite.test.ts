// Host SQLite coverage: Health Record Summary without a requested period
// ("all available history") still reads imported documents, including a
// document-only history, wired the same way as healthSummaryService.
// All documents and values are synthetic; the ranker is a pass-through stub.
import { withMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
import { createHealthEvidenceTestDatabase } from '../../../healthEvidence/testSupport/localEvidenceTestSupport';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { includeMedicalDocumentHistory } from '../../../healthEvidence/medicalDocumentAvailability';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import {
  createMedicalDocumentSearchTool,
  documentOnlySummaryWindow,
  resolveSummaryHistoryWindow,
} from '../medicalDocumentSearchTool';
import { bindSummaryWindow } from '../summaryWindowTool';

const endAt = '2035-05-01T00:00:00.000Z';

function request(input: Record<string, unknown>): EvidenceSearchRequest {
  return {
    operationRunId: 'synthetic-summary-run',
    operationKey: `tool-${JSON.stringify(input)}`,
    input: input as EvidenceSearchRequest['input'],
    allowedScope: { sourceKinds: ['personal_record'] },
    resultLimit: 8,
    maxPayloadBytes: 64 * 1024,
    signal: new AbortController().signal,
  };
}

test('a summary without a period reads a document-only history in either call order', async () => {
  await withMigratedConnection(
    createHealthEvidenceTestDatabase(),
    async ({ database }) => {
      const dated = [
        ['00000000-0000-4000-8000-000000000041', '2035-02-28T00:00:00+00:00'],
        ['00000000-0000-4000-8000-000000000042', '2035-03-15T00:00:00+00:00'],
        ['00000000-0000-4000-8000-000000000043', '2035-04-01T00:00:00+00:00'],
        ['00000000-0000-4000-8000-000000000044', undefined],
      ] as const;
      for (const [id, effectiveAt] of dated)
        await saveSyntheticDocument(
          database,
          syntheticCheckupDocument(id, `synthetic-${id.slice(-2)}.pdf`),
          effectiveAt,
        );
      const data: AiFeatureLocalData = {
        ...createLocalEvidenceData(database),
        repository: createLocalHealthEvidenceRepository(database),
        memoryStorage: { listRecords: async () => [] },
        loadMemoryRecords: async () => [],
        rag: {
          index: async () => {},
          search: async (_query, chunks) =>
            chunks.map(chunk => ({
              chunk,
              score: 1,
              lexicalRank: 1,
              vectorRank: 1,
            })),
        },
      };
      const registry = new LocalEvidenceReferenceRegistry();
      const resolveWindow = resolveSummaryHistoryWindow(data);
      const bound = bindSummaryWindow(
        createHealthContextTool(
          data.readHealthContext!,
          registry,
          'rag',
          false,
          resolveWindow,
        ),
        { endAt, timeZone: 'UTC', resolveWindow },
      );
      let changedWindow: ReturnType<typeof bound.chosenWindow>;
      const documents = createMedicalDocumentSearchTool({
        data,
        registry,
        period: () => changedWindow ?? bound.chosenWindow(),
      });
      // Documents first: nothing yet, with the instruction to set the period.
      const first = await documents.tool.search(request({ query: '공복혈당' }));
      if ('status' in first) throw new Error('Synthetic search failed.');
      expect(first.items).toEqual([]);
      // The period tool without days/window means all history; with only
      // documents saved, that history starts at the earliest exam date.
      await bound.tool.search(request({ topics: ['symptoms'] }));
      expect(bound.chosenWindow()).toMatchObject({
        fromInclusive: '2035-02-28T00:00:00.000Z',
        toExclusive: endAt,
      });
      const second = await documents.tool.search(
        request({ query: '공복혈당' }),
      );
      if ('status' in second) throw new Error('Synthetic search failed.');
      expect(second.items.map(item => item.effectiveTime).sort()).toEqual(
        [
          '2035-02-28T00:00:00+00:00',
          '2035-03-15T00:00:00+00:00',
          '2035-04-01T00:00:00+00:00',
          null,
        ].sort(),
      );
      const exact = second.items[0]!;
      expect(documents.ownsPromptEvidence(exact)).toBe(true);
      for (const altered of [
        { ...exact, evidenceId: 'outside-this-admission' },
        { ...exact, sourceRevision: 'retired-source-revision' },
        { ...exact, evidenceRevision: 'retired-evidence-revision' },
        { ...exact, locator: { replaced: true } },
        { ...exact, content: exact.content + ' ' },
      ])
        expect(documents.ownsPromptEvidence(altered)).toBe(false);
      const otherRun = createMedicalDocumentSearchTool({
        data,
        registry,
        period: () => bound.chosenWindow(),
      });
      expect(otherRun.ownsPromptEvidence(exact)).toBe(false);
      changedWindow = {
        ...bound.chosenWindow()!,
        fromInclusive: '2035-03-01T00:00:00.000Z',
      };
      expect(documents.ownsPromptEvidence(exact)).toBe(false);
      changedWindow = undefined;
      expect(documents.ownsPromptEvidence(exact)).toBe(true);
      // Citing only these documents is accepted with the chosen period.
      expect(
        documentOnlySummaryWindow(
          documents,
          second.items,
          bound.chosenWindow(),
        ),
      ).toEqual(bound.chosenWindow());
      expect(
        documentOnlySummaryWindow(
          documents,
          [{ ...second.items[0]!, evidenceId: 'not-returned' }],
          bound.chosenWindow(),
        ),
      ).toBeUndefined();
    },
  );
});

test('all-history starts at the earlier of the first record and the first document', () => {
  const late = {
    fromInclusive: '2035-04-15T00:00:00.000Z',
    toExclusive: endAt,
    timeZone: 'UTC',
    dataAvailableThrough: endAt,
  };
  expect(
    includeMedicalDocumentHistory(
      late,
      '2035-02-28T00:00:00+09:00',
      endAt,
      'UTC',
    ),
  ).toEqual({ ...late, fromInclusive: '2035-02-27T15:00:00.000Z' });
  expect(
    includeMedicalDocumentHistory(
      late,
      '2035-04-20T00:00:00+00:00',
      endAt,
      'UTC',
    ),
  ).toBe(late);
  expect(includeMedicalDocumentHistory(null, null, endAt, 'UTC')).toBeNull();
});
