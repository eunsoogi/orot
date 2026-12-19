import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import {
  dailyReadAppleProvider,
  expectDailySdkDefault,
  selectDailyAppleProvider,
  settledQuoteThenWrongRead,
} from '../testSupport/dailyReadAppleProvider';
import { createDailyReportIdentity } from '@orot/domain';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { createDailyReportFeature } from '../dailyReportFeature';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
import { reportRequest } from '../testSupport/dailyReportFailureStageFixtures';

jest.mock('../openDailyReportDatabase');

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  'other-fact',
  'unlisted',
  'repeat',
  'retired',
  'cancelled',
  'sdk-context-limit',
  'denied-span-valid-final',
  'denied-span-then-quote',
  'denied-span-invalid-quote',
  'settled-quote-denied-later',
  'replay',
  'final',
] as const)('Daily wrong registered tool index: %s', async mode => {
  const connection = openSqliteTestDatabase(':memory:');
  try {
    const { database } = connection;
    const {
      prefix,
      supplement,
      excerpt,
      readSources,
      originalSources,
      controller,
      projections,
      bridge,
      epoch,
    } = await prepareDailyAppleOwnerFixture(database);
    let current = true;
    let availability = 0;
    jest.spyOn(bridge, 'getAvailability').mockImplementation(async () => {
      availability++;
      if (availability === 2 && mode === 'retired') epoch.mockReturnValue('3');
      if (availability === 2 && mode === 'cancelled') controller.abort();
      return {
        status: 'available',
        ...(mode !== 'sdk-context-limit'
          ? { contextWindowTokens: 8192, nativeContextAdmission: true }
          : {}),
      };
    });
    const rejectsDeferredSpan = mode.startsWith('denied-span-');
    const model = dailyReadAppleProvider('read', false, prefix);
    const { generate } = model;
    const originalGenerate = generate.getMockImplementation()!;
    const quoteAlreadySettled = mode === 'settled-quote-denied-later';
    const finishSettled = settledQuoteThenWrongRead(model);
    let first: Awaited<ReturnType<typeof originalGenerate>> | undefined;
    let wrongIndex = -1;
    let count = 0;
    generate.mockImplementation(async (...args) => {
      if (quoteAlreadySettled) return finishSettled(...args);
      if (++count === 1) {
        first = await originalGenerate(...args);
        wrongIndex = rejectsDeferredSpan
          ? model.indexes.index
          : mode === 'unlisted'
            ? 9999
            : model.indexes.plan;
        if (!rejectsDeferredSpan)
          expect(wrongIndex).not.toBe(model.indexes.index);
        return {
          ...first,
          toolCalls: [
            {
              ...first.toolCalls[0]!,
              ...(rejectsDeferredSpan
                ? { name: 'local-personal-records' }
                : {}),
              arguments: { index: wrongIndex },
            },
          ],
        };
      }
      if (count === 2) {
        expectDailySdkDefault(args[0], args[2]);
        const wire = serializeAppleRequest(args[0]);
        expect(wire.nativeToolResults).toEqual([
          {
            toolCallId: 'synthetic-call',
            result: {
              status: 'not_executed',
              reason: 'index_not_offered_for_tool',
            },
          },
        ]);
        expect(wire.prompt).not.toContain(supplement);
        expect(wire.nativeToolCalls[0]!.arguments).toEqual({
          index: wrongIndex,
        });
        expect(wire.toolNames).toEqual([
          ...(mode === 'sdk-context-limit' ? ['local-health-context'] : []),
          'local-personal-records',
          'local-medical-documents',
        ]);
        // Only the SDK's real context-error shape may stop a valid follow-up
        // here; the old app-estimated ceiling must not prevent the dispatch.
        if (mode === 'sdk-context-limit')
          throw Object.assign(new Error('Synthetic SDK context limit.'), {
            code: 'CONTEXT_LIMIT_EXCEEDED',
          });
        if (mode === 'final' || mode === 'denied-span-valid-final')
          return {
            finishReason: 'complete',
            text: JSON.stringify({ indexes: [model.indexes.heart] }),
            toolCalls: [],
          };
        if (!first) throw new Error('No owned first callback');
        return {
          ...first,
          toolCalls: [
            {
              ...first.toolCalls[0]!,
              id: mode === 'replay' ? 'synthetic-call' : 'corrected-call',
              arguments: {
                index: mode === 'repeat' ? wrongIndex : model.indexes.index,
              },
            },
          ],
        };
      }
      if (mode === 'denied-span-invalid-quote' && count === 3) {
        const wire = serializeAppleRequest(args[0]);
        expect(args[0].responseFormat?.name).toBe('DailyDocumentQuoteRanges');
        expect(wire.nativeToolResults.at(-1)?.toolCallId).toBe(
          'corrected-call',
        );
        return {
          text: '{"ranges":[{"start":0,"end":99999}]}',
          toolCalls: [],
          finishReason: 'complete',
        };
      }
      return originalGenerate(...args);
    });
    const runId = 'synthetic-daily-apple';
    jest.useFakeTimers({
      now: Date.parse('2035-01-01T12:00:00Z'),
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
    });
    const options = Intl.DateTimeFormat().resolvedOptions();
    jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...options, timeZone: 'UTC' });
    jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
      capture?.(() => current);
      return database;
    });
    selectDailyAppleProvider(mode === 'sdk-context-limit' ? undefined : 8192);
    const feature = createDailyReportFeature(
      { authorize: async () => 'renewal_required' },
      { createOperationRunId: () => runId, selectedAi: {} },
    );
    const started = feature.start(
      createDailyReportIdentity('2035-01-01', 'UTC'),
      reportRequest().mode,
    );
    if (started.status !== 'started') throw new Error(started.status);
    controller.signal.addEventListener('abort', started.cancel);
    const result = await started.result;
    const quoted = [
      'other-fact',
      'unlisted',
      'denied-span-then-quote',
    ].includes(mode);
    const invalidQuote = mode === 'denied-span-invalid-quote';
    const expectedSuccess =
      quoted ||
      quoteAlreadySettled ||
      mode === 'final' ||
      mode === 'denied-span-valid-final';
    const saved = await readAtomicReportPersistence(database, runId);
    expect(await readSources()).toEqual(originalSources);
    let expectedCalls = 1;
    if (quoted) expectedCalls = 5;
    else if (quoteAlreadySettled) expectedCalls = 4;
    else if (invalidQuote) expectedCalls = 3;
    else if (
      ['repeat', 'replay', 'final'].includes(mode) ||
      mode === 'sdk-context-limit' ||
      mode === 'denied-span-valid-final'
    )
      expectedCalls = 2;
    expect(generate).toHaveBeenCalledTimes(expectedCalls);
    const excerptReads = projections.mock.calls.filter(([, , facts]) =>
      facts.some(fact => fact.modelText === prefix + supplement),
    );
    expect(excerptReads).toHaveLength(
      quoted || quoteAlreadySettled || invalidQuote ? 1 : 0,
    );
    if (!expectedSuccess) {
      expect(result.status).toBe('failed');
      expect(saved).toEqual({ heads: [], row: [] });
      if (mode === 'sdk-context-limit')
        expect(result).toMatchObject({ code: 'budget_exceeded' });
      return;
    }
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') throw new Error('No result saved');
    expect(saved.heads).toHaveLength(1);
    if (quoted) {
      const laterOffers = JSON.stringify(generate.mock.calls.slice(2));
      expect(laterOffers).not.toContain('index_not_offered_for_tool');
      expect(laterOffers).not.toContain('synthetic-call');
      const quote = serializeAppleRequest(generate.mock.calls[2]![0]);
      expect(quote.nativeToolResults).toEqual([
        {
          toolCallId: 'corrected-call',
          result: { index: model.indexes.index, quoteSelectionPending: true },
        },
      ]);
    }
    const reopened = await createDailyReportStorage(database).lookup(
      createDailyReportIdentity('2035-01-01', 'UTC'),
    );
    expect(reopened).toMatchObject({ status: 'saved', report: result.report });
    const cited = result.report.observations.flatMap(
      item => item.sourceReferences,
    );
    const doc = { source: 'evidence_span', recordId: excerpt.id };
    if (quoted || quoteAlreadySettled) expect(cited).toContainEqual(doc);
    else expect(cited).not.toContainEqual(doc);
  } finally {
    connection.close();
  }
});
