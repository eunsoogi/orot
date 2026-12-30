import {
  providerFailure,
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { gate } from '../../../storage/testSupport/nativeTransactionOwnershipFixture';
import { watchedStatements } from '../../../storage/testSupport/watchedSqliteStatements';
import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { prepareVisitQuestionContext } from '../evidenceService';
import { runVisitQuestionWorkflow } from '../workflow';
import {
  periodWindow,
  visitHealthFixture,
} from '../testSupport/healthContextFixture';
import { onDeviceReport } from '../testSupport/onDeviceReport';
import { appointment, now } from '../testSupport/persistenceFixtures';
import { suggestionOutput } from '../testSupport/responseCorrectionFixtures';
import { makeProvider } from '../testSupport/workflowFixtures';

jest.mock(
  '../../../../../../packages/storage/__tests__/sqliteTestDatabase',
  () =>
    jest
      .requireActual('../../../storage/testSupport/watchedSqliteStatements')
      .watchSqliteTestDatabase(
        jest.requireActual(
          '../../../../../../packages/storage/__tests__/sqliteTestDatabase',
        ),
      ),
);

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
const question = '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';
const periodRead = /^\s*SELECT\b[\s\S]*health_observations/i;

/** Counts statements and saves an unrelated record after every 10 of them. A
 * request that keeps starting over reaches the limit and is cancelled. */
function syncing(f: Fixture, stop: () => void) {
  const seen = { statements: 0, writes: 0 };
  let writer: Promise<unknown> | undefined;
  watchedStatements.statement = () => {
    seen.statements++;
    if (seen.statements > 20_000) return stop();
    if (writer || seen.statements % 10) return;
    const amount = 60 + (seen.writes++ % 30);
    writer = f.records
      .put('health_observation', {
        ...healthObservation('outside', 'heart_rate', '2026-08-01T01:00:00Z'),
        ingestedAt: now,
        value: { kind: 'quantity', amount, unit: 'count/min' },
      })
      .then(() => {
        writer = undefined;
      });
  };
  return {
    seen,
    async end() {
      watchedStatements.statement = undefined;
      await writer;
    },
  };
}

async function visit(
  f: Fixture,
  provider: LanguageModelProvider,
  signal: AbortSignal,
) {
  const prepared = await prepareVisitQuestionContext({
    now,
    signal,
    maxEvidenceItems: 9,
    repository: f.records,
    queryService: {
      queryNextConfirmedCalendarAppointment: async () => ({
        status: 'available',
        appointment,
      }),
    },
    rag: { index: async () => {}, search: async () => [] },
    buildChunks: async () => [],
    readHealthContext: createHealthContextReader(f.database),
    resolveHealthContextWindow: createLocalEvidenceData(f.database)
      .resolveHealthContextWindow,
  });
  if (prepared.status !== 'ready') throw new Error('Visit was not prepared.');
  return runVisitQuestionWorkflow({
    prepared,
    ...onDeviceReport(provider),
    directOverview: true,
    signal,
    request: '진료 질문을 만들어 주세요.',
  });
}

const normal = () => makeProvider([suggestionOutput(question)]).provider;

let f: Fixture;
beforeEach(async () => {
  jest.useFakeTimers({
    now: new Date(now),
    doNotFake: ['setImmediate', 'queueMicrotask', 'nextTick'],
  });
  f = await visitHealthFixture('sleep');
});
afterEach(async () => {
  watchedStatements.statement = undefined;
  // Work that a cancelled request had queued must end before the file closes.
  await f.database.transaction(async () => {});
  f.close();
  jest.useRealTimers();
});

test.each(['completed', 'failed', 'cancelled'] as const)(
  'answers a visit request during a sync when the possibility request before it is %s',
  async previous => {
    const first = new AbortController();
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = createHealthContextTool(
      createHealthContextReader(f.database),
      registry,
      'disease',
    );
    if (previous !== 'completed')
      watchedStatements.statement = sql => {
        if (!periodRead.test(sql)) return;
        if (previous === 'cancelled') return first.abort();
        throw new Error('Synthetic read failure.');
      };
    const outcome = await tool
      .search({
        operationRunId: 'synthetic',
        operationKey: 'possibility-period',
        input: { topics: ['sleep'], window: periodWindow, detail: 'daily' },
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 1,
        maxPayloadBytes: 32_768,
        signal: first.signal,
      })
      .then(batch => ('status' in batch ? 'refused' : 'answered'))
      .catch(() => 'refused');
    watchedStatements.statement = undefined;
    expect(outcome).toBe(previous === 'completed' ? 'answered' : 'refused');
    // This fixture cannot report a finished rollback, unlike the app's native
    // transaction. One commit settles it.
    await f.database.transaction(async () => {});

    const second = new AbortController();
    const sync = syncing(f, () => second.abort());
    const result = await visit(f, normal(), second.signal);
    await sync.end();
    expect(result.status).toBe('ready');
    if (result.status === 'ready')
      expect(result.questions[0]?.questionText).toBe(question);
    expect(sync.seen.writes).toBeGreaterThan(0);
  },
);

test.each(['delayed', 'failed', 'malformed', 'never ending'] as const)(
  'leaves no local work behind a %s model reply and answers the next request',
  async reply => {
    const controller = new AbortController();
    const asked = gate();
    const answer = gate();
    const base = normal();
    const provider: LanguageModelProvider = {
      ...base,
      async generate(request) {
        asked.release();
        if (reply === 'failed')
          return providerFailure({
            code: 'provider_unavailable',
            message: 'Synthetic failure.',
            retryable: false,
          });
        if (reply === 'malformed')
          return providerSuccess({
            text: '{"type":"result"',
            finishReason: 'complete',
            toolCalls: [],
          });
        // A model that never replies ends only when its request is cancelled.
        await Promise.race([
          answer.wait,
          new Promise(resolve =>
            controller.signal.addEventListener('abort', resolve, {
              once: true,
            }),
          ),
        ]);
        return base.generate(request);
      },
    };
    const running = visit(f, provider, controller.signal);
    await asked.wait;
    if (reply === 'delayed' || reply === 'never ending') {
      let statements = 0;
      watchedStatements.statement = () => statements++;
      for (let turn = 0; turn < 50; turn++)
        await new Promise<void>(resolve => setImmediate(resolve));
      // Waiting for the model must not read the database at all.
      expect(statements).toBe(0);
      watchedStatements.statement = undefined;
      if (reply === 'delayed') answer.release();
      else controller.abort();
    }
    const result = await running;
    expect(result.status).toBe(
      {
        delayed: 'ready',
        failed: 'unavailable',
        malformed: 'rejected_output',
        'never ending': 'cancelled',
      }[reply],
    );
    const next = await visit(f, normal(), new AbortController().signal);
    expect(next.status).toBe('ready');
  },
);
