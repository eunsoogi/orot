import { NativeModules } from 'react-native';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { installFirstAnswerModel } from '../testSupport/firstAnswerProfileModel';
import { firstAnswerServices } from '../testSupport/firstAnswerProfileServices';
import {
  firstAnswerTiming,
  legacyToolOverlap,
  stageSpans,
  spread,
  tracer,
} from '../testSupport/firstAnswerProfileTrace';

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
  const model = installFirstAnswerModel(trace);
  const diagnostics: { stage: string; outcome: string; at: number }[] = [];
  const previous = NativeModules.OrotProviderDiagnostics;
  NativeModules.OrotProviderDiagnostics = {
    enabled: true,
    report: (_feature: string, stage: string, outcome: string) =>
      diagnostics.push({ stage, outcome, at: performance.now() }),
  };
  let outcomeAt: number | undefined;
  const feature = await createMountedShortcutRoundTrip(raw =>
    firstAnswerServices({
      raw,
      trace,
      daily: scenario.intent === 'daily-report',
      recordCount,
      onOutcome: () => {
        outcomeAt = performance.now();
      },
    }),
  );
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
    await visible(model.answerText());
    // A cold process reopens the same file. Module caches keyed by the old
    // connection no longer apply, as after an app relaunch.
    if (processState === 'cold') await feature.reopen();
    model.measure(scenario.intent, scenario.title);
    const cookie = async () =>
      (await feature.database().execute('PRAGMA schema_version')).rows[0]
        ?.schema_version;
    const cookieBefore = await cookie();
    trace.spans.length = 0;
    trace.counts.clear();
    diagnostics.length = 0;
    outcomeAt = undefined;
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
    const visibleAt = performance.now();
    const schemaCookieChanged = (await cookie()) !== cookieBefore;
    if (scenario.intent === 'ordinary') expect(model.toolCalls()).toBe(1);

    const stages = (label: string, ...keys: string[]) =>
      keys.flatMap(key =>
        stageSpans(diagnostics, key).map(span => ({ ...span, name: label })),
      );
    return {
      overlap: legacyToolOverlap(trace.spans, diagnostics, t0, visibleAt),
      ms: firstAnswerTiming(
        [
          ...trace.spans,
          ...stages(
            'lookup:validation',
            'data',
            'validation',
            'tool_result_evidence_check',
            'conversation_final_history_validation',
          ),
          ...stages(
            'preparation',
            'conversation_model_preflight',
            'conversation_history_preflight',
            'conversation_lease_admission_wait',
            'conversation_request_write_wait',
          ),
          ...stages('tool:search', 'tool_search_wait'),
          ...stages('handling', 'tool_event_capture', 'tool_event_bind'),
          ...stages('save:conversation', 'conversation_save'),
          ...stages('save:tool', 'tool_event_write'),
          ...[
            'tool_event_write_admission',
            'tool_event_write_body',
            'tool_event_write_settlement',
          ].flatMap(stage => stageSpans(diagnostics, stage)),
        ],
        t0,
        visibleAt,
        outcomeAt,
      ),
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
      // schema cookie or reissue DDL on an already-installed database.
      expect(run.schemaCookieChanged).toBe(false);
      expect(run.counts.schemaStatements).toBe(0);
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
          legacyToolDataOverlapMs: runs.map(run => run.overlap),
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
