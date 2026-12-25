import * as recovery from '../dailyReportRecoveryBridge';
import * as linked from '../dailyLinkedSource';
import { Alert } from 'react-native';
import { fitsAnalysisContext } from '@orot/agent-runtime';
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
  dailyFixtureLinkArgs,
  dailyFixtureLinkId,
  expectDailyLinkedReceipt,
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
import { encodeDailyGraphResult } from '../testSupport/encodeDailyGraphResult';
import { materialConceptWord } from '../materialWords';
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
    jest.spyOn(bridge, 'getAvailability').mockResolvedValue({
      status: 'available',
      contextWindowTokens: 8192,
      nativeContextAdmission: true,
    });
    const payloads: ReturnType<typeof serializeAppleRequest>[] = [];
    let [heartIndex, workoutIndex] = [0, -1];
    jest.spyOn(bridge, 'generate').mockImplementation(async request => {
      if (declined && !payloads.length) {
        const message = request.messages.find(item => item.role === 'user');
        if (message?.role !== 'user' || typeof message.content !== 'string')
          throw new Error('Missing Daily input');
        const facts = JSON.parse(message.content).facts as { text: string }[];
        heartIndex = facts.findIndex(f =>
          f.text.includes(materialConceptWord('heart_rate')),
        );
        workoutIndex = facts.findIndex(f =>
          f.text.includes(materialConceptWord('workout_duration')),
        );
        expect([heartIndex, workoutIndex]).not.toContain(-1);
      }
      expect(fitsAnalysisContext(request, 8192, 8192)).toBe(true);
      const payload = serializeAppleRequest(request);
      payloads.push(payload);
      const count = payload.nativeToolResults.length;
      const name = declined && count ? undefined : linkCalls[count];
      if (name)
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: dailyFixtureLinkId(count),
              name,
              arguments: dailyFixtureLinkArgs(name),
            },
          ],
        };
      const evidenceIndexes = declined ? [heartIndex, workoutIndex] : [0];
      return {
        text: encodeDailyGraphResult({
          indexes: evidenceIndexes,
          analysis: [
            {
              kind: 'interpretation',
              text: 'private generated phrase',
              evidenceIndexes,
            },
          ],
        }),
        finishReason: 'complete',
        toolCalls: [],
      };
    });
    selectDailyAppleProvider(8192);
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
    const storage = createDailyReportStorage(database);
    if (declined) {
      expect(retrieval).not.toHaveBeenCalled();
      expect(payloads[1]?.nativeToolCalls[0]).toMatchObject({
        name: linkCalls[0],
        arguments: { query: 'linked' },
      });
      expect(payloads[1]?.nativeToolResults[0]?.result).toMatchObject({
        evidenceIds: [],
        readMetadata: { items: [], reason: 'link_consent_declined' },
      });
      for (const linkName of linkCalls)
        expect(payloads[1]?.toolNames).not.toContain(linkName);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask.mock.calls[0]?.[0]).toContain('(1/6)');
      expect(ask.mock.calls[0]?.[1]).toContain(
        'AI 해석 문구는 보고서에 저장되지 않아요',
      );
      expect(result.status).toBe('completed');
      if (result.status !== 'completed') throw new Error('Missing report');
      expect(result.report.supportedContext).toContainEqual({
        section: 'model',
        text: expect.stringContaining('심박을 측정한 시각'),
        sourceReferences: [
          { source: 'health_observation', recordId: reportObservation.id },
          { source: 'health_observation', recordId: linkedWorkoutId },
        ],
      });
      const reopened = await storage.lookup(identity);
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
      expect((await storage.lookup(identity)).status).toBe('missing');
      return;
    }
    if (modeCase !== 'allow') {
      const before = modeCase === 'cancel-before';
      expect(ask).toHaveBeenCalledTimes(1);
      expect(retrieval).toHaveBeenCalledTimes(before ? 0 : 1);
      if (!before)
        expect(await retrieval.mock.results[0]?.value).toMatchObject({
          id: memory.id,
        });
      expect(payloads).toHaveLength(1);
      expect(result.status).not.toBe('completed');
      const saved = await readAtomicReportPersistence(database, 'direct');
      expect(saved.heads).toEqual([]);
      expect((await storage.lookup(identity)).status).toBe('missing');
      return;
    }
    for (const [n, name] of linkCalls.entries()) {
      expect(payloads[n]?.toolNames).toContain(name);
      expectDailyLinkedReceipt(payloads[n + 1], n);
    }
    expect(ask).toHaveBeenCalledTimes(6);
    if (result.status !== 'completed') throw new Error('Missing report');
    const obsRefs = result.report.observations.flatMap(x => x.sourceReferences);
    expect(obsRefs).toContainEqual({
      source: 'health_observation',
      recordId: reportObservation.id,
    });
    const persisted = await readAtomicReportPersistence(database, 'direct');
    const reopened = await storage.lookup(identity);
    expect(persisted.heads).toHaveLength(1);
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
