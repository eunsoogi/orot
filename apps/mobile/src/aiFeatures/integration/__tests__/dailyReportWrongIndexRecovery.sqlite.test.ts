import { prepareDailyAppleOwnerFixture } from '../testSupport/dailyAppleOwnerFixture';
import { fitsAnalysisContext } from '@orot/agent-runtime';
import {
  dailyReadAppleProvider,
  selectDailyAppleProvider,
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
  'legacy-budget',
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
        ...(mode !== 'legacy-budget'
          ? { contextWindowTokens: 8192, nativeContextAdmission: true }
          : {}),
      };
    });
    const model = dailyReadAppleProvider('read', false, prefix);
    const { generate } = model;
    const originalGenerate = generate.getMockImplementation()!;
    let first: Awaited<ReturnType<typeof originalGenerate>> | undefined;
    let wrongIndex = -1;
    let count = 0;
    generate.mockImplementation(async (...args) => {
      if (++count === 1) {
        first = await originalGenerate(...args);
        wrongIndex = mode === 'unlisted' ? 9999 : model.indexes.plan;
        expect(wrongIndex).not.toBe(model.indexes.index);
        return {
          ...first,
          toolCalls: [
            { ...first.toolCalls[0]!, arguments: { index: wrongIndex } },
          ],
        };
      }
      if (count === 2) {
        expect(args[2]).toBe(8192);
        expect(fitsAnalysisContext(args[0], 8192, 8192)).toBe(true);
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
          'local-personal-records',
          'local-medical-documents',
        ]);
        if (mode === 'final')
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
    selectDailyAppleProvider(mode === 'legacy-budget' ? undefined : 8192);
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
    const quoted = mode === 'other-fact' || mode === 'unlisted';
    const expectedSuccess = quoted || mode === 'final';
    const saved = await readAtomicReportPersistence(database, runId);
    expect(await readSources()).toEqual(originalSources);
    expect(generate).toHaveBeenCalledTimes(
      quoted ? 5 : ['repeat', 'replay', 'final'].includes(mode) ? 2 : 1,
    );
    const excerptReads = projections.mock.calls.filter(([, , facts]) =>
      facts.some(fact => fact.modelText === prefix + supplement),
    );
    expect(excerptReads).toHaveLength(quoted ? 1 : 0);
    if (!expectedSuccess) {
      expect(result.status).toBe('failed');
      expect(saved).toEqual({ heads: [], row: [] });
      if (mode === 'legacy-budget')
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
    if (quoted) expect(cited).toContainEqual(doc);
    else expect(cited).not.toContainEqual(doc);
  } finally {
    connection.close();
  }
});
