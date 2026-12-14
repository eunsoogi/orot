import * as recovery from '../dailyReportRecoveryBridge';
import * as linked from '../dailyLinkedSource';
import { Alert } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import * as apple from '../../../providers/apple/nativeBridge';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { selectDailyAppleProvider } from '../testSupport/dailyReadAppleProvider';
import { createDailyReportFeature } from '../dailyReportFeature';
import { interactiveDailyMode } from '../dailyLinkConsent';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import {
  linkCalls,
  linkedWorkoutId,
  prepareLinkedRows,
  seedLinkedWorkout,
} from '../testSupport/dailyLinkedRows';
import {
  reportObservation,
  reportRequest,
} from '../testSupport/dailyReportFailureStageFixtures';
import { readAtomicReportPersistence } from '../testSupport/dailyReportAtomicSaveDatabase';
jest.mock('../openDailyReportDatabase');
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test.each([
  'allow',
  'save-error',
  'deny',
  'ask-error',
  'cancel-before',
  'cancel-after',
  'protection-change',
])('Daily one-time permissions and persisted citations: %s', async modeCase => {
  const db = openSqliteTestDatabase(':memory:');
  try {
    const { database } = db;
    const { memory } = await prepareLinkedRows(database);
    const declined = modeCase === 'deny' || modeCase === 'ask-error';
    if (declined) await seedLinkedWorkout(database);
    const stage = jest.fn(async () => true);
    if (modeCase === 'save-error') {
      jest
        .spyOn(recovery, 'createDailyReportRecoveryBridge')
        .mockReturnValue(stage);
      await database.execute(
        "CREATE TRIGGER fail_daily BEFORE INSERT ON daily_report_heads BEGIN SELECT RAISE(ABORT,'synthetic'); END",
      );
    }
    jest.useFakeTimers({
      now: Date.parse('2035-01-01T12:00:00Z'),
      doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'],
    });
    const zone = Intl.DateTimeFormat().resolvedOptions();
    jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ ...zone, timeZone: 'UTC' });
    jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
      capture?.(() => true);
      return database;
    });
    let cancel = () => {};
    const ask = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _detail, buttons) => {
        if (modeCase === 'ask-error') throw new Error('synthetic alert error');
        if (modeCase === 'cancel-before') cancel();
        buttons?.[modeCase === 'deny' ? 0 : 1]?.onPress?.();
      });
    const bridge = apple.appleFoundationModelsNativeBridge;
    const protection = jest
      .spyOn(apple, 'dailyAppleProtection')
      .mockReturnValue('1');
    const read = linked.readDailyLink;
    const retrieval = jest
      .spyOn(linked, 'readDailyLink')
      .mockImplementation(async (...args) => {
        const row = await read(...args);
        if (row && modeCase === 'cancel-after') cancel();
        if (row && modeCase === 'protection-change')
          protection.mockReturnValue('2');
        return row;
      });
    jest.spyOn(bridge, 'cancel').mockImplementation(() => {});
    jest
      .spyOn(bridge, 'getAvailability')
      .mockResolvedValue({ status: 'available' });
    const payloads: ReturnType<typeof serializeAppleRequest>[] = [];
    let heartIndex = 0;
    let workoutIndex = -1;
    jest.spyOn(bridge, 'generate').mockImplementation(async request => {
      if (declined && !payloads.length) {
        const message = request.messages.find(item => item.role === 'user');
        const content = message?.role === 'user' ? message.content : undefined;
        if (typeof content !== 'string') throw new Error('Missing Daily input');
        const facts = JSON.parse(content).facts as { text: string }[];
        heartIndex = facts.findIndex(fact => fact.text.includes('heart_rate'));
        workoutIndex = facts.findIndex(fact =>
          fact.text.includes('workout_duration'),
        );
        expect([heartIndex, workoutIndex]).not.toContain(-1);
      }
      const payload = serializeAppleRequest(request);
      payloads.push(payload);
      const count = payload.nativeToolResults.length;
      const name = declined && count ? undefined : linkCalls[count];
      if (name)
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            { id: 'lookup-' + count, name, arguments: { index: heartIndex } },
          ],
        };
      return {
        text: JSON.stringify({
          indexes: declined ? [heartIndex, workoutIndex] : [0],
          analysis: [
            {
              kind: 'interpretation',
              text: 'private generated phrase',
              evidenceIndexes: declined ? [heartIndex, workoutIndex] : [0],
            },
          ],
        }),
        finishReason: 'complete',
        toolCalls: [],
      };
    });
    selectDailyAppleProvider();
    const feature = createDailyReportFeature(
      { authorize: async () => 'renewal_required' },
      { createOperationRunId: () => 'direct', selectedAi: {} },
    );
    const identity = createDailyReportIdentity('2035-01-01', 'UTC');
    const mode = interactiveDailyMode(reportRequest().mode);
    const started = feature.start(identity, mode);
    if (started.status !== 'started') throw new Error(started.status);
    cancel = started.cancel;
    const result = await started.result;
    if (declined) {
      expect(retrieval).not.toHaveBeenCalled();
      expect(payloads[1]?.nativeToolResults[0]?.result).toMatchObject({
        items: [
          { index: heartIndex, text: expect.stringContaining('Unavailable') },
        ],
      });
      // After declining or failing a prompt, no further link tools are offered.
      for (const linkName of linkCalls)
        expect(payloads[1]?.toolNames).not.toContain(linkName);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask.mock.calls[0]?.[0]).toContain('(1/6)');
      expect(ask.mock.calls[0]?.[1]).toContain(
        'AI 해석 문구는 보고서에 저장되지 않아요',
      );
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') throw new Error('Missing report');
      // Denying linked reads still permits interpretation of exact local facts.
      expect(result.report.supportedContext).toContainEqual({
        section: 'model',
        text: expect.stringContaining('심박을 측정한 시각'),
        sourceReferences: [
          { source: 'health_observation', recordId: reportObservation.id },
          { source: 'health_observation', recordId: linkedWorkoutId },
        ],
      });
      const reopened =
        await createDailyReportStorage(database).lookup(identity);
      expect(reopened).toMatchObject({
        status: 'saved',
        report: result.report,
      });
      expect(JSON.stringify([result.report, reopened])).not.toContain(
        'private generated phrase',
      );
      return;
    }
    if (modeCase === 'save-error') {
      expect(payloads).toHaveLength(7);
      expect(ask).toHaveBeenCalledTimes(6);
      expect(result).toMatchObject({
        status: 'failed',
        code: 'persistence_failed',
      });
      expect(stage).not.toHaveBeenCalled();
      expect(
        (await createDailyReportStorage(database).lookup(identity)).status,
      ).toBe('missing');
      return;
    }
    if (modeCase !== 'allow') {
      expect(ask).toHaveBeenCalledTimes(1);
      expect(retrieval).toHaveBeenCalledTimes(
        modeCase === 'cancel-before' ? 0 : 1,
      );
      if (modeCase !== 'cancel-before')
        expect(await retrieval.mock.results[0]?.value).toMatchObject({
          id: memory.id,
        });
      expect(payloads).toHaveLength(1);
      expect(result.status).not.toBe('completed');
      expect(
        (await readAtomicReportPersistence(database, 'direct')).heads,
      ).toEqual([]);
      expect(
        (await createDailyReportStorage(database).lookup(identity)).status,
      ).toBe('missing');
      return;
    }
    for (const [n, name] of linkCalls.entries()) {
      expect(payloads[n]?.toolNames).toContain(name);
      const reply = payloads[n + 1]?.nativeToolResults[n]?.result;
      expect(reply).toMatchObject({
        items: [{ index: 0, text: expect.stringContaining(name) }],
      });
    }
    expect(ask).toHaveBeenCalledTimes(6);
    expect(result.status).toBe('completed');
    if (result.status !== 'completed') throw new Error('Missing report');
    expect(
      result.report.observations.flatMap(x => x.sourceReferences),
    ).toContainEqual({
      source: 'health_observation',
      recordId: reportObservation.id,
    });
    const persisted = await readAtomicReportPersistence(database, 'direct');
    expect(persisted.heads).toHaveLength(1);
    const reopened = await createDailyReportStorage(database).lookup(identity);
    expect(reopened).toMatchObject({ status: 'saved', report: result.report });
    expect(JSON.stringify([persisted, reopened])).not.toMatch(
      /private |linkedAt|originalIndex|synthetic-answer|synthetic-summary/,
    );
    expect(JSON.stringify(payloads)).not.toContain(memory.id);
    expect(JSON.stringify(payloads)).not.toMatch(
      /private (answer|question|summary|research)/,
    );
    const reuse = feature.start(identity, JSON.parse(JSON.stringify(mode)));
    if (reuse.status !== 'started') throw new Error(reuse.status);
    await reuse.result;
    expect(payloads).toHaveLength(7);
    expect(ask).toHaveBeenCalledTimes(6);
  } finally {
    db.close();
  }
});
