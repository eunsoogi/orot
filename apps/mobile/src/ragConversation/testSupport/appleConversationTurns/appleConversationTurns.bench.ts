import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { SYNTHETIC_HEALTH_END_AT } from '../../../healthEvidence/healthContext/testSupport/healthToolLatency/syntheticHealthShapes';
import { createAppleTurnNativeModule } from './appleTurnNativeModule';
import { checkAppleTurnCounts } from './appleTurnCountCheck';
import { measureTurn, type MeasuredTurn } from './appleTurnReport';
import { APPLE_TURN_SCENARIOS } from './appleTurnScenarios';
import { spawnAppleTurnHost, type HostGeneration } from './appleTurnTransport';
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
jest.mock('../../../providers/apple/keptRequest', () => {
  const actual = jest.requireActual('../../../providers/apple/keptRequest');
  const { trackKeptRequest } = jest.requireActual('./appleTurnNativeModule');
  return { ...actual, keptAnswer: trackKeptRequest(actual.keptAnswer) };
});
jest.mock('../../../providers/apple/keptAside', () => {
  const actual = jest.requireActual('../../../providers/apple/keptAside');
  const { trackKeptRequest } = jest.requireActual('./appleTurnNativeModule');
  return { ...actual, keptAside: trackKeptRequest(actual.keptAside) };
});
jest.mock('../../conversationWorkflowOutcome', () => {
  const actual = jest.requireActual('../../conversationWorkflowOutcome');
  const { trackAcceptedAnswers } = jest.requireActual(
    './appleTurnAcceptedAnswer',
  );
  return trackAcceptedAnswers(actual);
});

const { env } = require('node:process') as {
  env: Record<string, string | undefined>;
};
const rounds = Number(env.OROT_APPLE_TURN_ROUNDS ?? 3);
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
  const scenarios = APPLE_TURN_SCENARIOS.filter(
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
  const measured: {
    turn: Omit<Parameters<typeof measureTurn>[0], 'generations'>;
    generations: readonly HostGeneration[];
    packing: ReturnType<typeof native.counting>;
  }[] = [];
  // A finished turn can't be repeated, so a failed count check waits until its
  // times and SDK usage are written.
  const countFailures: string[] = [];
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
          const outcome = await runAppleTurn(services, scenario, round);
          const generations = await transport.drain(true);
          measured.push({
            generations,
            packing: native.counting(),
            turn: {
              scenario: scenario.id,
              round,
              outcome,
              bridge: native.take(true),
              loadBefore,
              loadAfter: machineLoad(),
              diagnostics: [...diagnostics],
            },
          });
        }
      const noteCountFailure = (error: unknown) => {
        countFailures.push(String(error));
      };
      const counted = new Map(
        ((await transport.countInputs().catch(noteCountFailure)) ?? []).map(
          ({ index, nativeTokens }) => [index, nativeTokens],
        ),
      );
      for (const { turn, packing, ...rest } of measured) {
        const generations = rest.generations.map(generation => ({
          ...generation,
          nativeTokens: counted.get(generation.index) ?? {},
        }));
        const nativeCounting = await checkAppleTurnCounts(
          native,
          appleContextTokenCounter,
          generations,
          packing,
        ).catch(noteCountFailure);
        turns.push(
          measureTurn({
            ...turn,
            generations,
            nativeCounting: nativeCounting || undefined,
          }),
        );
      }
      // A count must never start an SDK session.
      const started = await transport.drain().catch(noteCountFailure);
      if (started?.length) countFailures.push('A count started a session.');
    });
  } finally {
    restoreClock();
    await transport.close();
  }
  writeAppleTurnReport(turns, scenarios, rounds, env.OROT_APPLE_TURN_OUT);
  expect(native.rejected()).toEqual([]);
  expect(countFailures).toEqual([]);
  expect(turns).toHaveLength(rounds * scenarios.length);
  for (const turn of turns) expect(turn.nativeCounting?.packing.failed).toBe(0);
});
