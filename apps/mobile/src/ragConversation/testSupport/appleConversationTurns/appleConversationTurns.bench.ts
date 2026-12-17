import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import {
  SYNTHETIC_HEALTH_END_AT,
  SYNTHETIC_HEALTH_TIME_ZONE,
} from '../../../healthEvidence/healthContext/testSupport/healthToolLatency/syntheticHealthShapes';
import { createAppleTurnNativeModule } from './appleTurnNativeModule';
import { checkAppleTurnCounts } from './appleTurnCountCheck';
import { measureTurn, type MeasuredTurn } from './appleTurnReport';
import {
  appleAnswerKindPlanId,
  appleAnswerKindPlanSeal,
  appleAnswerKindScenarios,
} from './appleTurnAnswerPlan';
import { APPLE_TURN_SCENARIOS } from './appleTurnScenarios';
import { spawnAppleTurnHost } from './appleTurnTransport';
import {
  shiftedClock,
  writeAppleTurnReport,
  machineLoad,
} from './appleTurnBenchSupport';

/** Host benchmark on the real system model, outside the default Jest
 * inventory and never a CI gate. Run through
 *   pnpm --filter @orot/mobile run bench:apple-turns
 * which builds the host from the shipping Swift bridge and sets
 * OROT_APPLE_TURN_HOST. Optional: OROT_APPLE_TURN_ROUNDS (at least 3),
 * OROT_APPLE_TURN_SCENARIOS=id,id and OROT_APPLE_TURN_OUT=<directory>. */
jest.mock('../../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual(
    '../../../providers/apple/serializeRequest',
  );
  const { trackAppleSerializer } = jest.requireActual(
    './appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});

jest.mock('../../conversationWorkflowOutcome', () => {
  const actual = jest.requireActual('../../conversationWorkflowOutcome');
  const { trackBenchmarkGraph } = jest.requireActual('./appleTurnAnswerMocks');
  return trackBenchmarkGraph(actual);
});
jest.mock('../../../aiFeatures/integration/finishConversationWorkflow', () => {
  const actual = jest.requireActual(
    '../../../aiFeatures/integration/finishConversationWorkflow',
  );
  const { trackBenchmarkPresentation } = jest.requireActual(
    './appleTurnAnswerMocks',
  );
  return trackBenchmarkPresentation(actual);
});

declare const __dirname: string;

type HostHash = {
  update(value: string | Uint8Array): HostHash;
  digest(encoding: 'hex'): string;
};

const { env } = require('node:process') as {
  env: Record<string, string | undefined>;
};
const compareKinds = env.OROT_APPLE_TURN_PLAN === appleAnswerKindPlanId;
const rounds = Number(env.OROT_APPLE_TURN_ROUNDS ?? (compareKinds ? 1 : 3));

function answerKindPlan() {
  if (!compareKinds) return;
  if (
    selected ||
    rounds !== 1 ||
    env.OROT_APPLE_TURN_REAL_CLOCK === '1' ||
    !/^[a-f0-9]{40}$/.test(env.OROT_APPLE_TURN_COMMIT ?? '')
  )
    throw new Error(
      'The answer-kind plan requires exactly one fixed-clock complete cohort and an exact Git revision.',
    );
  const { createHash } = require('node:crypto') as {
    createHash(algorithm: 'sha256'): HostHash;
  };
  const { readFileSync } = require('node:fs') as {
    readFileSync(path: string): Uint8Array;
  };
  const { join } = require('node:path') as { join(...parts: string[]): string };
  const hash = createHash('sha256');
  for (const name of ['syntheticHealthFixture', 'syntheticHealthShapes']) {
    const fixture = join(
      __dirname,
      '../../../healthEvidence/healthContext/testSupport/healthToolLatency',
      name + '.ts',
    );
    const bytes = readFileSync(fixture);
    hash.update(name + ':' + bytes.length + ':').update(bytes);
  }
  return appleAnswerKindPlanSeal(appleAnswerKindScenarios, {
    days: 30,
    endAt: SYNTHETIC_HEALTH_END_AT,
    timeZone: SYNTHETIC_HEALTH_TIME_ZONE,
    sourcesSha256: hash.digest('hex'),
  });
}

const selected = env.OROT_APPLE_TURN_SCENARIOS?.split(',').filter(Boolean);

const installApple = mockNativeModulePerTest('AppleFoundationModelsModule');
const installDiagnostics = mockNativeModulePerTest('OrotProviderDiagnostics');
jest.setTimeout(6 * 60 * 60_000);

test('reports requests, tokens and time of real Apple Conversation turns', async () => {
  const executable = env.OROT_APPLE_TURN_HOST;
  if (!executable)
    throw new Error('Run through bench:apple-turns, which builds the host.');
  // Fewer than three rounds is a smoke run; the report says so.
  if (!Number.isSafeInteger(rounds) || rounds < 1)
    throw new RangeError('OROT_APPLE_TURN_ROUNDS needs a positive count.');
  if (env.OROT_APPLE_TURN_PLAN && !compareKinds)
    throw new Error('Unknown Apple benchmark plan.');
  const plan = answerKindPlan();
  const scenarios = plan
    ? appleAnswerKindScenarios
    : APPLE_TURN_SCENARIOS.filter(
        scenario => !selected || selected.includes(scenario.id),
      );
  expect(scenarios.length).toBeGreaterThan(0);
  const transport = spawnAppleTurnHost(executable);
  const native = createAppleTurnNativeModule(transport);
  installApple(native.module);
  // Closed app stage names and outcomes, never text, explain each turn's result.
  const diagnostics: string[] = [];
  installDiagnostics({
    enabled: true,
    report: (feature: string, stage: string, outcome: string) =>
      diagnostics.push(`${feature}:${stage}:${outcome}`),
  });
  // The synthetic records end at a fixed instant; the app's clock starts there.
  const restoreClock =
    env.OROT_APPLE_TURN_REAL_CLOCK === '1'
      ? () => {}
      : shiftedClock(Date.parse(SYNTHETIC_HEALTH_END_AT) + 3 * 3_600_000);
  const turns: MeasuredTurn[] = [];
  try {
    const availability = await transport.availability();
    expect(availability.status).toBe('available');
    // Load the app graph only after the native module is registered.
    const { appleContextTokenCounter } =
      require('../../../providers/apple/contextTokenCounter') as typeof import('../../../providers/apple/contextTokenCounter');
    const { appleTurnServices, runAppleTurn } =
      require('./appleTurnRun') as typeof import('./appleTurnRun');
    const { withSyntheticHealthDatabase } =
      require('../../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async database => {
      const services = await appleTurnServices(database);
      for (let round = 1; round <= rounds; round++)
        for (const scenario of scenarios) {
          const loadBefore = machineLoad();
          diagnostics.length = 0;
          const restoreSampleClock = plan
            ? shiftedClock(Date.parse(SYNTHETIC_HEALTH_END_AT) + 3 * 3_600_000)
            : () => {};
          const outcome = await runAppleTurn(services, scenario, round).finally(
            restoreSampleClock,
          );
          const generations = await transport.drain();
          const loadAfter = machineLoad();
          const nativeCounting = await checkAppleTurnCounts(
            native,
            appleContextTokenCounter,
            generations,
          );
          // A count must never start an SDK session or charge the next turn.
          expect(await transport.drain()).toEqual([]);
          turns.push(
            measureTurn({
              scenario: scenario.id,
              round,
              outcome,
              bridge: native.take(),
              generations,
              nativeCounting,
              loadBefore,
              loadAfter,
              diagnostics: [...diagnostics],
            }),
          );
        }
    });
  } finally {
    restoreClock();
    await transport.close();
  }
  expect(native.rejected()).toEqual([]);
  writeAppleTurnReport(turns, scenarios, rounds, env.OROT_APPLE_TURN_OUT, plan);
  expect(turns).toHaveLength(rounds * scenarios.length);
  // The provider caches unchanged exchanges after their first native count.
  for (const scenario of scenarios.filter(s => s.history.length)) {
    const first = turns.find(t => t.scenario === scenario.id);
    expect(first?.nativeCounting?.packing.calls).toBeGreaterThan(0);
  }
  for (const turn of turns) expect(turn.nativeCounting?.packing.failed).toBe(0);
});
