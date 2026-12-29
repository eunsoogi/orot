import { dailyOfferedTools } from '../testSupport/dailyOfferedReads';
import { streamFromComplete } from '../testSupport/streamFromComplete';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { makeMedicalDocumentEvidenceSpans } from '../../../medicalDocuments/medicalDocumentImportRecords';
import {
  saveSyntheticDocument,
  syntheticCheckupDocument,
} from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { readSavedDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { expectDailySdkDefault } from '../testSupport/dailyReadAppleProvider';
import { createDailyReportService } from '../dailyReportService';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  dailyQuoteRangeReply,
  openingDailyMixedIndexes,
} from '../testSupport/dailyDocumentQuoteExchange';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

const time = '2035-01-01T06:00:00.000Z';
const runId = 'synthetic-mixed-daily-run';
const preview = 'A'.repeat(500);
const quote = 'Synthetic supplementary note.';
const ordinaryId = 'synthetic-observation-call';
const documentId = 'synthetic-document-call';
const ordinaryTool = 'local-health-context';
const documentTool = 'local-medical-documents';

const readCall = (id: string, name: string, args: Record<string, unknown>) => ({
  text: '',
  finishReason: 'tool_calls' as const,
  toolCalls: [{ id, name, arguments: args as never }],
});
afterEach(() => jest.restoreAllMocks());
const observationModes = [
  'already projected',
  'distinct redacted callback',
] as const;
test.each(observationModes)(
  'Daily saves and reopens a quoted document and its observation without replay (%s)',
  runMixedDailyHandoff,
);

function runMixedDailyHandoff(mode: (typeof observationModes)[number]) {
  return withReopenableDatabase(async connection => {
    const database = connection.database;
    const distinct = mode === 'distinct redacted callback';
    await createRecordRepository(database).put(
      'health_observation',
      distinct
        ? {
            ...reportObservation,
            value: {
              kind: 'quantity',
              amount: 72,
              unit: reportObservation.id,
            },
          }
        : reportObservation,
    );
    const document = syntheticCheckupDocument(
      undefined,
      'Synthetic Daily document',
      preview + quote,
    );
    await saveSyntheticDocument(
      database,
      document,
      '2035-01-01T00:00:00+00:00',
      time,
    );
    const [excerpt] = makeMedicalDocumentEvidenceSpans(document, time);
    if (!excerpt) throw new Error('Missing synthetic document excerpt.');

    const option = createAppleSelectionOption('available', 8192, true);
    const { provider, modelId } = option;
    jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('7');
    const bridge = apple.appleFoundationModelsNativeBridge;
    jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
      status: 'available',
      nativeContextAdmission: true,
      contextWindowTokens: 8192,
    });
    const stream = streamFromComplete(bridge);
    let observationIndex = -1;
    let documentIndex = -1;
    let attempts = 0;
    let observationResult: unknown;
    const generate = jest
      .spyOn(bridge, 'generate')
      .mockImplementation(async (request, _signal, capacity) => {
        expectDailySdkDefault(request, capacity);
        expect(takeDailyAppleRequest(request)).toEqual({
          dailyOwner: runId,
          dailyProtection: '7',
        });
        expect(takeDailyAppleRequest(request)).toBeNull();
        const wire = serializeAppleRequest(request);
        const terminal = {
          text: '',
          finishReason: 'complete' as const,
          toolCalls: [],
        };
        if (!distinct && attempts === 1) attempts++;
        switch (++attempts) {
          case 1: {
            expect(wire.nativeToolResults).toEqual([]);
            expect(wire.nativeToolCalls).toEqual([]);
            expect([...wire.toolNames].sort()).toEqual(
              [...dailyOfferedTools].sort(),
            );
            expect(wire.prompt).not.toContain(quote);
            expect(wire.prompt).not.toContain(reportObservation.id);
            ({ observationIndex, documentIndex } = openingDailyMixedIndexes(
              request,
              reportObservation.concept,
            ));
            return distinct
              ? readCall(ordinaryId, ordinaryTool, {
                  topics: ['measurements'],
                })
              : readCall(documentId, documentTool, {
                  query: 'Synthetic Daily document',
                });
          }
          case 2:
            expect(wire.nativeToolCalls.map(c => c.id)).toEqual([ordinaryId]);
            expect(wire.nativeToolResults).toMatchObject([
              {
                toolCallId: ordinaryId,
                result: {
                  evidenceIds: [expect.any(String)],
                  coverage: [expect.objectContaining({ returnedCount: 1 })],
                },
              },
            ]);
            expect(wire.prompt).toContain('[local identifier withheld]');
            observationResult = wire.nativeToolResults[0]?.result;
            expect(wire.toolNames).toContain(documentTool);
            expect(wire.prompt).not.toContain(quote);
            expect(wire.prompt).not.toContain(reportObservation.id);
            return readCall(documentId, documentTool, {
              query: 'Synthetic Daily document',
            });
          case 3:
            expect(request.responseFormat?.name).toBe(
              'DailyDocumentQuoteRanges',
            );
            expect(wire.toolNames).toEqual([]);
            expect(wire.nativeToolCalls.map(c => c.id)).toEqual([documentId]);
            expect(wire.nativeToolResults).toEqual([
              {
                toolCallId: documentId,
                result: { index: documentIndex, quoteSelectionPending: true },
              },
            ]);
            expect(wire.prompt).toContain(quote);
            return dailyQuoteRangeReply(request, quote, terminal);
          case 4: {
            expect(wire.nativeResponseSchema?.kind).toBe('object');
            expect(wire.nativeToolCalls).toEqual([]);
            expect(wire.nativeToolResults).toEqual([]);
            if (distinct) {
              const inert = request.messages.filter(
                message =>
                  message.role === 'user' &&
                  typeof message.content === 'string' &&
                  message.content.includes('approvedEarlierReceipt'),
              );
              expect(JSON.stringify(inert)).toContain(ordinaryTool);
              expect(JSON.stringify(inert)).toContain(
                JSON.stringify(observationResult).replaceAll('"', '\\"'),
              );
            }
            expect(wire.prompt).toContain('exactExcerptQuotes');
            expect(wire.prompt).toContain(quote);
            expect(wire.prompt).not.toContain(preview);
            expect(wire.prompt).not.toContain(ordinaryId);
            expect(wire.prompt).not.toContain(documentId);
            return {
              ...terminal,
              structuredOutput: {
                type: 'result',
                value: { indexes: [observationIndex, documentIndex] },
              },
            };
          }
          default:
            throw new Error(
              'Unexpected repeat of the synthetic Daily request.',
            );
        }
      });
    const authorize = jest.fn();
    const service = createDailyReportService({
      database,
      now: () => '2035-01-01T12:00:00Z',
      createRunId: () => runId,
      openNativeDailyDocumentOwner: dailyDocumentOwner(() => true),
      resolveSelected: async () => ({
        status: 'ready',
        option,
        provider,
        modelId,
        selection: { providerId: provider.id, modelId },
        recipient: 'on-device',
        remoteProcessing: false,
        onDeviceSelectionWitness: {
          isCurrent: () => true,
          subscribe: () => () => {},
        },
      }),
      consent: { authorize },
    });
    const outcome = await service(reportRequest());
    expect(outcome.status).toBe('completed');
    if (outcome.status !== 'completed') throw new Error('Daily did not save.');
    expect(
      outcome.report.observations.flatMap(row => row.sourceReferences),
    ).toEqual(
      expect.arrayContaining([
        { source: 'health_observation', recordId: reportObservation.id },
        { source: 'evidence_span', recordId: excerpt.id },
      ]),
    );
    expect(JSON.stringify(outcome.report)).not.toContain(quote);
    const persisted = await readAtomicReportPersistence(database, runId);
    expect(persisted.heads).toHaveLength(1);
    connection.reopen();
    const saved = await readSavedDailyReportArtifact(
      connection.database,
      runId,
    );
    expect(saved?.report).toEqual(outcome.report);
    expect(generate).toHaveBeenCalledTimes(distinct ? 4 : 3);
    // Every native send is the private stream with the same Daily owner.
    expect(stream).toHaveBeenCalledTimes(generate.mock.calls.length);
    expect(authorize).not.toHaveBeenCalled();
  });
}
