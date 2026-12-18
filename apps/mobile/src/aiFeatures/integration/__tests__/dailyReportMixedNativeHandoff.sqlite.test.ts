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
import { createDailyReportService } from '../dailyReportService';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import { dailyQuoteRangeReply } from '../testSupport/dailyDocumentQuoteExchange';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { singleObservationCall } from '../testSupport/dailyReadAppleProvider';

const time = '2035-01-01T06:00:00.000Z';
const runId = 'synthetic-mixed-daily-run';
const preview = 'A'.repeat(500);
const quote = 'Synthetic supplementary note.';
const ordinaryCall = singleObservationCall();
const ordinaryId = 'synthetic-observation-call';
const documentId = 'synthetic-document-call';
const ordinaryTool = 'local-health-context';
const documentTool = 'local-medical-documents';

afterEach(() => jest.restoreAllMocks());

test('Daily binds an observation before a quoted document, then saves and reopens without replay', () =>
  withReopenableDatabase(async connection => {
    const database = connection.database;
    await createRecordRepository(database).put(
      'health_observation',
      reportObservation,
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
    const stream = jest.spyOn(bridge, 'stream');
    let observationIndex = -1;
    let documentIndex = -1;
    let attempts = 0;
    let observationResult: unknown;
    const generate = jest
      .spyOn(bridge, 'generate')
      .mockImplementation(async (request, _signal, capacity) => {
        expect(capacity).toBe(8192);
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
        switch (++attempts) {
          case 1: {
            expect(wire.nativeToolResults).toEqual([]);
            expect(wire.nativeToolCalls).toEqual([]);
            expect(wire.toolNames).toEqual(
              expect.arrayContaining([ordinaryTool, documentTool]),
            );
            expect(wire.prompt).not.toContain(quote);
            const entry = request.messages.find(
              message => message.role === 'user',
            );
            if (entry?.role !== 'user' || typeof entry.content !== 'string')
              throw new Error('Missing synthetic Daily inputs.');
            const { facts } = JSON.parse(entry.content) as {
              facts: { index: number; text: string }[];
            };
            observationIndex =
              facts.find(fact => fact.text.includes(reportObservation.concept))
                ?.index ?? -1;
            documentIndex =
              facts.find(fact => fact.text.includes('"textRequiresRead":true'))
                ?.index ?? -1;
            expect(observationIndex).toBeGreaterThanOrEqual(0);
            expect(documentIndex).toBeGreaterThanOrEqual(0);
            expect(documentIndex).not.toBe(observationIndex);
            return {
              ...ordinaryCall,
              toolCalls: [
                {
                  ...ordinaryCall.toolCalls[0]!,
                  id: ordinaryId,
                  arguments: { index: observationIndex },
                },
              ],
            };
          }
          case 2:
            expect(wire.nativeToolCalls.map(call => call.id)).toEqual([
              ordinaryId,
            ]);
            expect(wire.nativeToolResults).toEqual([
              {
                toolCallId: ordinaryId,
                result: {
                  items: [
                    expect.objectContaining({
                      index: observationIndex,
                      kind: 'health_observation',
                    }),
                  ],
                },
              },
            ]);
            observationResult = wire.nativeToolResults[0]?.result;
            expect(wire.toolNames).toContain(documentTool);
            expect(wire.toolNames).not.toContain(ordinaryTool);
            expect(wire.prompt).not.toContain(quote);
            return {
              text: '',
              finishReason: 'tool_calls' as const,
              toolCalls: [
                {
                  id: documentId,
                  name: documentTool,
                  arguments: { index: documentIndex },
                },
              ],
            };
          case 3:
            expect(request.responseFormat?.name).toBe(
              'DailyDocumentQuoteRanges',
            );
            expect(wire.toolNames).toEqual([]);
            expect(wire.nativeToolCalls.map(call => call.id)).toEqual([
              documentId,
            ]);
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
            expect(wire.toolNames).not.toContain(ordinaryTool);
            expect(wire.toolNames).not.toContain(documentTool);
            const carried = request.messages.at(-1);
            if (carried?.role !== 'user' || typeof carried.content !== 'string')
              throw new Error('Missing inert observation receipt.');
            expect(JSON.parse(carried.content)).toEqual({
              approvedEarlierReceipts: [
                {
                  name: ordinaryTool,
                  index: observationIndex,
                  result: observationResult,
                },
              ],
            });
            expect(wire.prompt).toContain('exactExcerptQuotes');
            expect(wire.prompt).toContain(quote);
            expect(wire.prompt).not.toContain(preview);
            expect(wire.prompt).not.toContain(ordinaryId);
            expect(wire.prompt).not.toContain(documentId);
            return {
              ...terminal,
              structuredOutput: { indexes: [observationIndex, documentIndex] },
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
    expect(generate).toHaveBeenCalledTimes(4);
    expect(stream).not.toHaveBeenCalled();
    expect(authorize).not.toHaveBeenCalled();
  }));
