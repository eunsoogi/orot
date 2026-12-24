import { streamFromComplete } from '../testSupport/streamFromComplete';
import { createDailyReportIdentity } from '@orot/domain';
import type { LanguageModelResponse } from '@orot/model-runtime';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import { takeDailyAppleRequest } from '../../../providers/apple/dailyRequestBinding';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { readSavedDailyReportArtifact } from '../../../storage/dailyReportArtifactValidation';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { dailyDocumentOwner } from '../dailyDocumentOwner';
import { createDailyReportService } from '../dailyReportService';
import type { DailyReportServiceRequest } from '../dailyReportTypes';
import {
  custodyCases,
  factOrdinal,
  prefix,
  quote,
  saveTwoPageFixture,
  secondPage,
  secondPreview,
} from '../testSupport/dailyDeferredPageCustodyFixture';
import { dailyQuoteRangeReply } from '../testSupport/dailyDocumentQuoteExchange';
import { expectDailySdkDefault } from '../testSupport/dailyReadAppleProvider';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';

const identity = createDailyReportIdentity('2035-01-01', 'UTC');
const priorId = 'synthetic-daily-prior-custody';
const revisionId = 'synthetic-daily-revised-custody';
const readId = 'synthetic-daily-owned-page';
const documentTool = 'local-medical-documents';
const health = { source: 'health_observation', recordId: reportObservation.id };

afterEach(() => jest.restoreAllMocks());

const terminal = (indexes: readonly number[]): LanguageModelResponse => ({
  text: '',
  finishReason: 'complete',
  toolCalls: [],
  structuredOutput: { type: 'result', value: { indexes: [...indexes] } },
});

test.each(custodyCases)(
  'Daily revision preserves only delivered document support ($name)',
  async ({ quoted, selected }) => {
    await withReopenableDatabase(async connection => {
      const { firstId, secondId, parentId } = await saveTwoPageFixture(
        connection.database,
      );
      const firstRef = { source: 'evidence_span', recordId: firstId };
      const parentRef = { source: 'source_record', recordId: parentId };
      const unreadRef = { source: 'evidence_span', recordId: secondId };
      const option = createAppleSelectionOption('available', 8192, true);
      const { provider, modelId } = option;
      const bridge = apple.appleFoundationModelsNativeBridge;
      const authorize = jest.fn(async () => 'renewal_required' as const);
      jest.spyOn(apple, 'dailyAppleProtection').mockReturnValue('7');
      jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
        status: 'available',
        nativeContextAdmission: true,
        contextWindowTokens: 8192,
      });
      const stream = streamFromComplete(bridge);
      const stageNames: string[] = [];
      let active = priorId;
      const indexes = { health: -1, first: -1, second: -1, parent: -1 };
      const generate = jest
        .spyOn(bridge, 'generate')
        .mockImplementation(async (request, _signal, capacity) => {
          expectDailySdkDefault(request, capacity);
          expect(takeDailyAppleRequest(request)).toEqual({
            dailyOwner: active,
            dailyProtection: '7',
          });
          const wire = serializeAppleRequest(request);
          const stage = request.responseFormat?.name ?? 'unexpected';
          stageNames.push(stage);
          expect(wire.prompt).not.toContain(secondPreview);
          expect(wire.prompt).not.toContain(secondPage);
          if (active === priorId || stageNames.length === 1) {
            expect(stage).toBe('task_response');
            expect(wire.nativeToolCalls).toEqual([]);
            expect(wire.nativeToolResults).toEqual([]);
            expect(wire.toolNames).toContain(documentTool);
            expect(wire.prompt).not.toContain(prefix);
            expect(wire.prompt).not.toContain(quote);
            indexes.health = factOrdinal(request);
            indexes.first = factOrdinal(request, 1);
            indexes.second = factOrdinal(request, 2);
            expect(
              new Set([indexes.health, indexes.first, indexes.second]).size,
            ).toBe(3);
            if (active === priorId) return terminal([indexes.health]);
            if (selected === 'parent') {
              indexes.parent = factOrdinal(request, 'parent');
              expect(new Set(Object.values(indexes)).size).toBe(4);
            }
            if (!quoted) return terminal([indexes[selected]]);
            return {
              text: '',
              finishReason: 'tool_calls',
              toolCalls: [
                {
                  id: readId,
                  name: documentTool,
                  arguments: { query: 'page 1' },
                },
              ],
            };
          }
          if (stageNames.length === 2) {
            expect(stage).toBe('DailyDocumentQuoteRanges');
            expect(wire.toolNames).toEqual([]);
            expect(wire.nativeToolResults).toEqual([
              {
                toolCallId: readId,
                result: { index: indexes.first, quoteSelectionPending: true },
              },
            ]);
            expect(wire.prompt).toContain(prefix);
            return dailyQuoteRangeReply(request, quote, terminal([]));
          }
          expect(stageNames).toHaveLength(3);
          expect(stage).toBe('task_response');
          expect(wire.nativeToolCalls).toEqual([]);
          expect(wire.nativeToolResults).toEqual([]);
          expect(wire.prompt).not.toContain(prefix);
          expect(wire.prompt).toContain('exactExcerptQuotes');
          expect(wire.prompt).toContain(quote);
          return terminal([indexes.health, indexes[selected]]);
        });
      const run = (mode: DailyReportServiceRequest['mode']) =>
        createDailyReportService({
          database: connection.database,
          now: () => '2035-01-01T12:00:00Z',
          createRunId: () => active,
          openNativeDailyDocumentOwner: dailyDocumentOwner(() => true),
          resolveSelected: async () => ({
            ...selectedTextProvider(provider, false, modelId, 'on-device'),
            option,
            onDeviceSelectionWitness: {
              isCurrent: () => true,
              subscribe: () => () => {},
            },
          }),
          consent: { authorize },
        })({ ...reportRequest(), mode });

      const prior = await run({ kind: 'reuse_or_generate' });
      if (prior.status !== 'completed')
        throw new Error('Missing owned prior Daily result.');
      expect(
        prior.report.observations.flatMap(row => row.sourceReferences),
      ).toEqual([health]);
      expect(generate).toHaveBeenCalledTimes(1);
      connection.reopen();
      const original = await readSavedDailyReportArtifact(
        connection.database,
        priorId,
      );
      if (!original)
        throw new Error(
          'No original Daily result survived real database reopen.',
        );
      expect(original.report).toEqual(prior.report);

      active = revisionId;
      stageNames.length = 0;
      generate.mockClear();
      stream.mockClear();
      const revised = await run({
        kind: 'revise',
        expectedRunId: original.runId,
      });
      expect(stageNames).toEqual(
        quoted
          ? ['task_response', 'DailyDocumentQuoteRanges', 'task_response']
          : ['task_response'],
      );
      expect(generate).toHaveBeenCalledTimes(stageNames.length);
      // Every native send is the private stream with the same Daily owner.
      expect(stream).toHaveBeenCalledTimes(generate.mock.calls.length);
      expect(authorize).not.toHaveBeenCalled();
      connection.reopen();
      const reopened = await createDailyReportStorage(
        connection.database,
      ).lookup(identity);
      const persisted = await readAtomicReportPersistence(
        connection.database,
        revisionId,
      );
      const refs = (report: typeof prior.report) =>
        report.observations.flatMap(row => row.sourceReferences);
      if (selected === 'first') {
        if (revised.status !== 'completed')
          throw new Error('The proven quote must still save.');
        expect(
          revised.report.observations.map(row => row.sourceReferences),
        ).toEqual([[health], [firstRef, parentRef]]);
        expect(
          revised.report.supportedContext.flatMap(row => row.sourceReferences),
        ).not.toContainEqual(unreadRef);
        expect(reopened).toMatchObject({
          status: 'saved',
          runId: revisionId,
          report: revised.report,
        });
        expect(persisted).toEqual({
          heads: [{ active_run_id: revisionId }],
          row: [{ id: revisionId }],
        });
      } else {
        // A saved standalone placeholder establishes the product regression.
        if (revised.status === 'completed') {
          if (selected === 'parent')
            expect(
              revised.report.observations.map(row => row.sourceReferences),
            ).toEqual([[parentRef]]);
          else expect(refs(revised.report)).toContainEqual(unreadRef);
          expect(reopened).toMatchObject({
            status: 'saved',
            runId: revisionId,
            report: revised.report,
          });
        }
        expect(revised).toMatchObject({
          status: 'failed',
          code: 'malformed_output',
        });
        expect(persisted).toEqual({
          heads: [{ active_run_id: priorId }],
          row: [],
        });
        expect(
          await readSavedDailyReportArtifact(connection.database, priorId),
        ).toEqual(original);
      }
    });
  },
);
