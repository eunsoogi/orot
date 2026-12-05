import { NativeModules } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import {
  createManualHistoryRepository,
  createRecordRepository,
  type SqlDatabase,
  type SqlExecutor,
} from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { agentMemoryDatabaseFacade } from '../../../storage/agentMemoryDatabaseFacade';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import * as lookupModule from '../../../storage/dailyReportStorageLookup';
import * as invalidation from '../../../storage/dailyReportInvalidation';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { appleFoundationModelsNativeBridge } from '../../../providers/apple/nativeBridge';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import { openDailyReportDatabase } from '../openDailyReportDatabase';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { window } from '../testSupport/healthContextPersistenceFixture';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../openDailyReportDatabase');
jest.mock('../../../ragConversation/conversationExecutionNative');

/**
 * Mounted first-answer path on the host, from the user's send or tap until the
 * first substantive answer text is on screen. It runs the installed wiring: a
 * guarded file SQLite primary with canonical retention setup, the production
 * services and conversation UI, and a synthetic on-device model adapter.
 *
 * The checks always run. With OROT_FIRST_ANSWER_PROFILE=1 the test also prints
 * closed stage names, counts and durations in milliseconds. These are host
 * numbers, not device latency. Model calls are timed only as a boundary and
 * are excluded from the Orot-owned total. No prompt, answer, record, source or
 * identifier is printed.
 */
const env: Record<string, string | undefined> =
  jest.requireActual('node:process').env;
const printProfile = env.OROT_FIRST_ANSWER_PROFILE === '1';
const recordCount = Number(env.OROT_FIRST_ANSWER_RECORDS ?? 48);
const samples = printProfile ? Number(env.OROT_FIRST_ANSWER_SAMPLES ?? 5) : 1;

type Span = { name: string; start: number; end: number };

function tracer() {
  const spans: Span[] = [];
  const counts = new Map<string, number>();
  const count = (name: string) => counts.set(name, (counts.get(name) ?? 0) + 1);
  return {
    spans,
    counts,
    count,
    async span<T>(name: string, work: () => Promise<T>): Promise<T> {
      const start = performance.now();
      count(name);
      try {
        return await work();
      } finally {
        spans.push({ name, start, end: performance.now() });
      }
    },
  };
}
type Trace = ReturnType<typeof tracer>;

/** Length of the union of `intervals` inside [from, to], minus `exclude`. */
function covered(
  intervals: readonly Span[],
  from: number,
  to: number,
  exclude: readonly Span[] = [],
) {
  const merge = (list: readonly Span[]) => {
    const out: [number, number][] = [];
    for (const [a, b] of list
      .map(s => [Math.max(from, s.start), Math.min(to, s.end)] as const)
      .filter(([start, end]) => end > start)
      .sort((x, y) => x[0] - y[0])) {
      const last = out.at(-1);
      if (last && a <= last[1]) last[1] = Math.max(last[1], b);
      else out.push([a, b]);
    }
    return out;
  };
  const minus = merge(exclude);
  let total = 0;
  for (const [a, b] of merge(intervals)) {
    let length = b - a;
    for (const [c, d] of minus)
      length -= Math.max(0, Math.min(b, d) - Math.max(a, c));
    total += length;
  }
  return total;
}

/** Times every statement and counts schema statements on the raw connection. */
function instrumentDatabase(database: SqlDatabase, trace: Trace): SqlDatabase {
  const wrap = (executor: SqlExecutor): SqlExecutor => ({
    ...executor,
    execute: (sql, parameters) =>
      trace.span(
        /^\s*(CREATE|DROP|ALTER)\b/i.test(sql)
          ? 'sql:schema'
          : /^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql)
            ? 'sql:read'
            : 'sql:write',
        () => executor.execute(sql, parameters),
      ),
  });
  return {
    ...database,
    ...wrap(database),
    transaction: operation => {
      const queued = performance.now();
      return database.transaction(tx => {
        trace.spans.push({
          name: 'sql:queue',
          start: queued,
          end: performance.now(),
        });
        return operation({ ...tx, ...wrap(tx) });
      });
    },
  };
}

function seed(at: (index: number) => string) {
  return Array.from({ length: recordCount }, (_, index) => ({
    ...reportObservation,
    id: `synthetic-first-answer-${index}`,
    effectiveAt: at(index),
    recordedAt: at(index),
    ingestedAt: at(index),
    value: {
      kind: 'quantity' as const,
      amount: 60 + (index % 40),
      unit: 'count/min',
    },
  }));
}

function requestEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length) return ids[0];
    }
  }
}

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

const scenarios = {
  'daily-tap': { intent: 'daily-report', title: '오늘의 핵심' },
  'daily-send': {
    intent: 'daily-report',
    prompt: '오늘 있었던 건강 기록을 한눈에 볼 보고서로 만들어 줘',
    title: '오늘의 핵심',
  },
  'ordinary-send': {
    intent: 'ordinary',
    prompt: '최근 심박수 기록이 어땠는지 알려 줘',
    title: '기록된 심박수는 안정적인 범위예요.',
  },
} as const;
type Scenario = keyof typeof scenarios;
type ProcessState = 'cold' | 'warm';

async function profileOnce(name: Scenario, processState: ProcessState) {
  const scenario = scenarios[name];
  const trace = tracer();
  let toolCalls = 0;
  // A prior ordinary turn installs the archive schema in the database file,
  // as on an app that has been used before. Only the next turn is measured.
  let intent: string = 'ordinary';
  let answerText = 'synthetic warm-up answer';
  stockConversationTemplateTransport(
    'apple',
    () => intent,
    ({ messages, tools }) => {
      const source = requestEvidence(messages);
      if (source) {
        const response: JsonObject = {
          type: 'result',
          value: { answerKind: 'grounded', answer: answerText },
          citations: [source],
        };
        return {
          ...complete(JSON.stringify(response)),
          structuredOutput: response,
        };
      }
      const daily = messages.some(
        message =>
          message.role === 'user' &&
          typeof message.content === 'string' &&
          message.content.startsWith('{') &&
          Array.isArray(JSON.parse(message.content).facts),
      );
      if (daily) return complete('{"indexes":[0]}');
      if (tools?.some(tool => tool.name === 'local-health-context')) {
        toolCalls++;
        return {
          text: '',
          toolCalls: [
            {
              id: 'synthetic-health-context',
              name: 'local-health-context',
              arguments: { window, topics: ['measurements'] },
            },
          ],
          finishReason: 'tool_calls',
        };
      }
      const review = messages.some(
        item =>
          item.role === 'system' &&
          typeof item.content === 'string' &&
          item.content.includes('If uncertain return DENY.'),
      );
      return complete(review ? 'ALLOW' : '기록을 확인할게요.');
    },
  );
  // The synthetic model answers at once; its span is only a boundary.
  const generate = jest.mocked(appleFoundationModelsNativeBridge.generate);
  const generateImpl = generate.getMockImplementation()!;
  generate.mockImplementation((...args) =>
    trace.span('model', () => generateImpl(...args)),
  );
  const stream = jest.mocked(appleFoundationModelsNativeBridge.stream);
  const streamImpl = stream.getMockImplementation()!;
  stream.mockImplementation(async function* (...args) {
    const start = performance.now();
    try {
      yield* streamImpl(...args);
    } finally {
      trace.spans.push({ name: 'model', start, end: performance.now() });
    }
  });
  const lookupFactory = lookupModule.dailyReportStorageLookup;
  jest
    .spyOn(lookupModule, 'dailyReportStorageLookup')
    .mockImplementation((...args) => {
      const lookup = lookupFactory(...args);
      return (...lookupArgs: Parameters<typeof lookup>) =>
        trace.span('lookup:daily-report', () => lookup(...lookupArgs));
    });
  const reproof = invalidation.dailyReportSourcesChanged;
  jest
    .spyOn(invalidation, 'dailyReportSourcesChanged')
    .mockImplementation((...args) =>
      trace.span('lookup:daily-source-reproof', () => reproof(...args)),
    );

  const diagnostics: { stage: string; outcome: string; at: number }[] = [];
  const previous = NativeModules.OrotProviderDiagnostics;
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    report: (_feature: string, stage: string, outcome: string) =>
      diagnostics.push({ stage, outcome, at: performance.now() }),
  };
  let outcomeAt = 0;
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(async raw => {
    // Match the installed app: one guarded keyed primary with canonical
    // retention setup, exposed to features through the agent-memory facade.
    const owner = guardedNativeDatabase(instrumentDatabase(raw, trace));
    await completeCanonicalLocalStorageSetup(
      owner,
      createRecordRepository(owner),
      () => true,
    );
    const database = agentMemoryDatabaseFacade(owner);
    const repository = createRecordRepository(raw);
    const now = Date.now();
    for (const record of scenario.intent === 'daily-report'
      ? seed(index => new Date(now - (index + 1) * 5000).toISOString())
      : seed(index =>
          new Date(
            Date.parse(window.fromInclusive) + (index + 1) * 60_000,
          ).toISOString(),
        ))
      await repository.put('health_observation', record);
    jest.mocked(openDailyReportDatabase).mockResolvedValue(database);
    const reader = createHealthContextReader(database);
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      readHealthContext: (...args) =>
        trace.span('tool:health-context', () => reader(...args)),
      manualHistory: createManualHistoryRepository(database),
      repository: {
        ...localData([]).data.repository,
        readRecord: (kind, id) =>
          trace.span('lookup:record', () =>
            createRecordRepository(database).get(kind, id),
          ),
      } as AiFeatureLocalData['repository'],
      openConversationArtifactStorage: async () => {
        const storage = createConversationArtifactStorage(database);
        return new Proxy(storage, {
          get(target, key, receiver) {
            const value: unknown = Reflect.get(target, key, receiver);
            if (typeof value !== 'function') return value;
            return (...args: unknown[]) => {
              const result: unknown = value.apply(target, args);
              return result instanceof Promise
                ? trace.span('save:conversation', () => result)
                : result;
            };
          },
        });
      },
      summaryArtifactDiscovery: async registry => {
        const discovery = createSummaryArtifactDiscovery({
          database,
          storage: createSymptomSummaryStorage(database),
          registry,
          data,
        });
        return {
          ...discovery,
          read: (...args: Parameters<typeof discovery.read>) =>
            trace.span('lookup:artifact', () => discovery.read(...args)),
        };
      },
    };
    const dependencies = {
      loadLocalData: async () => data,
      summaryStorage: async () => createSymptomSummaryStorage(database),
      externalQueryConsent: { authorize: async () => 'denied' as const },
    };
    const services = createAiFeatureServices(consent, dependencies);
    const send = services.sendRagMessage;
    services.sendRagMessage = async (...args) => {
      const result = await send(...args);
      outcomeAt = performance.now();
      return result;
    };
    return { services, dependencies, consent };
  });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  const visible = (text: string) =>
    waitFor(() => expect(screen.getByText(new RegExp(text))).toBeVisible(), {
      interval: 1,
      timeout: 15_000,
    });
  try {
    await feature.mount();
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '지난 기록을 알려 줘',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await visible(answerText);
    // A cold process reopens the same file. Module caches keyed by the old
    // connection no longer apply, as after an app relaunch.
    if (processState === 'cold') await feature.reopen();
    intent = scenario.intent;
    answerText = scenario.title;
    toolCalls = 0;
    const cookie = async () =>
      (await feature.database().execute('PRAGMA schema_version')).rows[0]
        ?.schema_version;
    const cookieBefore = await cookie();
    trace.spans.length = 0;
    trace.counts.clear();
    diagnostics.length = 0;
    let t0: number;
    if ('prompt' in scenario) {
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        scenario.prompt,
      );
      t0 = performance.now();
      await fireEvent(
        screen.getByTestId('rag-conversation-send'),
        'composerPress',
      );
    } else {
      t0 = performance.now();
      await fireEvent.press(screen.getByTestId('daily-report-request'));
    }
    await visible(scenario.title);
    const paint = performance.now();
    const schemaCookieChanged = (await cookie()) !== cookieBefore;
    if (scenario.intent === 'ordinary') expect(toolCalls).toBe(1);

    const of = (prefix: string) =>
      trace.spans.filter(span => span.name.startsWith(prefix));
    const model = of('model');
    const dataRead: Span[] = [];
    let opened: number | undefined;
    for (const item of diagnostics)
      if (item.stage === 'data' || item.stage === 'validation') {
        if (item.outcome === 'started') opened = item.at;
        else if (opened !== undefined) {
          dataRead.push({ name: item.stage, start: opened, end: item.at });
          opened = undefined;
        }
      }
    const total = paint - t0;
    const modelWait = covered(model, t0, paint);
    const lookup = covered([...of('lookup:'), ...dataRead], t0, paint, model);
    const tool = covered(of('tool:'), t0, paint, [...model, ...of('lookup:')]);
    const presentation = paint - (outcomeAt || paint);
    const orot = total - modelWait;
    return {
      ms: {
        total,
        modelWait,
        orot,
        lookupValidation: lookup,
        toolRoundTrip: tool,
        presentation,
        localPreparation: orot - lookup - tool - presentation,
        conversationSave: covered(of('save:'), t0, paint, model),
        sqlSchema: covered(of('sql:schema'), t0, paint),
        sqlRead: covered(of('sql:read'), t0, paint),
        sqlWrite: covered(of('sql:write'), t0, paint),
        sqlQueue: covered(of('sql:queue'), t0, paint),
      },
      counts: {
        schemaStatements: trace.counts.get('sql:schema') ?? 0,
        dailyReportLookups: trace.counts.get('lookup:daily-report') ?? 0,
        dailySourceReproofs:
          trace.counts.get('lookup:daily-source-reproof') ?? 0,
        healthContextReads: trace.counts.get('tool:health-context') ?? 0,
      },
      schemaCookieChanged,
    };
  } finally {
    await feature.close();
    NativeModules.OrotProviderDiagnostics = previous;
    jest.restoreAllMocks();
  }
}

function spread(values: readonly number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const sd = Math.sqrt(
    values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length,
  );
  return {
    median: Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(1)),
    sd: Number(sd.toFixed(1)),
  };
}

test.each(
  (Object.keys(scenarios) as Scenario[]).flatMap(name =>
    (['cold', 'warm'] as const).map(state => [name, state] as const),
  ),
)(
  'first answer %s after a %s process keeps the installed schema and proves sources once per boundary',
  async (name, processState) => {
    jest.clearAllMocks();
    // An unmeasured mount keeps module loading out of printed samples.
    if (printProfile) await profileOnce(name, processState);
    const runs: Awaited<ReturnType<typeof profileOnce>>[] = [];
    for (let index = 0; index < samples; index++)
      runs.push(await profileOnce(name, processState));
    for (const run of runs) {
      // Rerunning unchanged installers during a turn must not change the
      // schema cookie, or every cached setup reinstalls on the next access.
      expect(run.schemaCookieChanged).toBe(false);
      if (scenarios[name].intent === 'daily-report') {
        // Missing head before generation (bridge and run), then the saved
        // revision: bridge proof, artifact read and latest, resolver after.
        expect(run.counts.dailyReportLookups).toBe(6);
        expect(run.counts.dailySourceReproofs).toBe(4);
      }
    }
    if (printProfile) {
      const keys = Object.keys(runs[0]!.ms) as (keyof (typeof runs)[0]['ms'])[];
      console.info(
        JSON.stringify({
          scenario: name,
          process: processState,
          records: recordCount,
          samples,
          ms: Object.fromEntries(
            keys.map(key => [key, spread(runs.map(run => run.ms[key]))]),
          ),
          counts: runs.at(-1)!.counts,
          schemaCookieChanged: runs.map(run => run.schemaCookieChanged),
        }),
      );
    }
  },
  Number(env.OROT_FIRST_ANSWER_TIMEOUT ?? 120_000),
);
