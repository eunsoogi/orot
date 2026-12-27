import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import {
  dailyReadAppleProvider,
  expectDailySdkDefault,
  selectDailyAppleProvider,
} from '../testSupport/dailyReadAppleProvider';
import { settledQuoteThenWrongRead } from '../testSupport/dailySettledQuoteFixture';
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
  'out-of-window-then-quote',
  'retired',
  'cancelled',
  'sdk-context-limit',
  'settled-quote-out-of-window-later',
  'replay',
  'final',
] as const)('Daily out-of-window shared tool recovery: %s', async mode => {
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
    const model = dailyReadAppleProvider('read', false, prefix);
    const { generate } = model;
    const originalGenerate = generate.getMockImplementation()!;
    const quoteAlreadySettled = mode === 'settled-quote-out-of-window-later';
    const finishSettled = settledQuoteThenWrongRead(model);
    let first: Awaited<ReturnType<typeof originalGenerate>> | undefined;
    let count = 0;
    generate.mockImplementation(async (...args) => {
      if (quoteAlreadySettled) return finishSettled(...args);
      if (++count === 1) {
        first = await originalGenerate(...args);
        return {
          ...first,
          toolCalls: [
            {
              ...first.toolCalls[0]!,
              arguments: { query: '2034-12-31 checkup' },
            },
          ],
        };
      }
      if (count === 2) {
        expectDailySdkDefault(args[0], args[2]);
        const wire = serializeAppleRequest(args[0]);
        const issued = first?.toolCalls[0];
        expect(issued).toBeDefined();
        expect(wire.nativeToolCalls).toEqual([
          { ...issued, arguments: { query: '2034-12-31 checkup' } },
        ]);
        expect(wire.nativeToolResults).toEqual([
          {
            toolCallId: issued!.id,
            result: expect.objectContaining({
              evidenceIds: [],
              readMetadata: expect.objectContaining({
                items: [],
                status: 'out_of_window',
                reason: 'requested_window_outside_daily_report_window',
              }),
            }),
          },
        ]);
        expect(wire.prompt).not.toContain(supplement);
        if (mode === 'sdk-context-limit')
          throw Object.assign(new Error('Synthetic SDK context limit.'), {
            code: 'CONTEXT_LIMIT_EXCEEDED',
          });
        if (mode === 'final')
          return {
            finishReason: 'complete',
            text: JSON.stringify({
              type: 'result',
              value: { indexes: [model.indexes.heart] },
            }),
            toolCalls: [],
          };
        if (!first) throw new Error('No owned first callback');
        return {
          ...first,
          toolCalls: [
            {
              ...first.toolCalls[0]!,
              id: mode === 'replay' ? 'synthetic-call' : 'corrected-call',
              arguments: { query: 'Synthetic checkup' },
            },
          ],
        };
      }
      if (count === 3) return originalGenerate(...args);
      const wire = serializeAppleRequest(args[0]);
      expect(count).toBe(4);
      expect(wire.nativeToolCalls).toEqual([]);
      expect(wire.nativeToolResults).toEqual([]);
      expect(wire.prompt).toContain(supplement);
      return {
        finishReason: 'complete',
        text: JSON.stringify({
          type: 'result',
          value: { indexes: [model.indexes.heart, model.indexes.index] },
        }),
        toolCalls: [],
      };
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
    const quoted = mode === 'out-of-window-then-quote';
    const expectedSuccess = quoted || quoteAlreadySettled || mode === 'final';
    const saved = await readAtomicReportPersistence(database, runId);
    expect(await readSources()).toEqual(originalSources);
    const excerptReads = projections.mock.calls.filter(([, , facts]) =>
      facts.some(fact => fact.modelText === prefix + supplement),
    );
    expect(excerptReads).toHaveLength(quoted || quoteAlreadySettled ? 1 : 0);
    if (!expectedSuccess) {
      expect(result.status).toBe('failed');
      expect(saved).toEqual({ heads: [], row: [] });
      if (mode === 'sdk-context-limit')
        expect(result).toMatchObject({ code: 'budget_exceeded' });
      if (mode === 'sdk-context-limit' || mode === 'replay')
        expect(generate).toHaveBeenCalledTimes(2);
      return;
    }
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') throw new Error('No result saved');
    expect(saved.heads).toHaveLength(1);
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
