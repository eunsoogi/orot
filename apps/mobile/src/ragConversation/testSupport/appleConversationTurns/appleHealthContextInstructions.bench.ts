import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import {
  SYNTHETIC_HEALTH_END_AT,
  SYNTHETIC_HEALTH_TIME_ZONE,
} from '../../../healthEvidence/healthContext/testSupport/healthToolLatency/syntheticHealthShapes';
import { APPLE_TURN_SCENARIOS } from './appleTurnScenarios';
import { installAppleTurnAcceptanceObservers } from './appleTurnAnswerMocks';
import { checkAppleTurnCounts } from './appleTurnCountCheck';
import {
  appleHealthInstructionsPlanId,
  appleHealthInstructionsRounds,
  findFirstHealthAnswerGeneration,
  firstHealthAnswerInstructions,
  healthContextOnlyBenchmarkRunner,
  type HealthInstructionWitness,
} from './appleTurnHealthInstructions';
import { healthInstructionDiagnostics } from './appleTurnHealthInstructionDiagnostics';
import { createAppleTurnNativeModule } from './appleTurnNativeModule';
import { spawnAppleTurnHost } from './appleTurnTransport';
import { machineLoad, shiftedClock } from './appleTurnBenchSupport';

jest.mock('../../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual(
    '../../../providers/apple/serializeRequest',
  );
  const { trackAppleSerializer } = jest.requireActual(
    './appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
installAppleTurnAcceptanceObservers();
const install = mockNativeModulePerTest('AppleFoundationModelsModule');
declare const __dirname: string;

type HostHash = {
  update(value: string | Uint8Array): HostHash;
  digest(encoding: 'hex'): string;
};

const { env } = require('node:process') as {
  env: Record<string, string | undefined>;
};
const { createHash } = require('node:crypto') as {
  createHash(algorithm: 'sha256'): HostHash;
};
const fs = require('node:fs') as {
  readFileSync(path: string): Uint8Array;
  mkdirSync(path: string, options: { recursive: boolean }): void;
  writeFileSync(path: string, data: string): void;
};
const { join } = require('node:path') as { join(...parts: string[]): string };
jest.setTimeout(6 * 60 * 60_000);

test('counts the first actual health-context-only answer through the real SDK', async () => {
  const executable = env.OROT_APPLE_TURN_HOST;
  const out = env.OROT_APPLE_TURN_OUT;
  const revision = env.OROT_APPLE_TURN_COMMIT ?? '';
  const rounds = Number(
    env.OROT_APPLE_TURN_ROUNDS ?? appleHealthInstructionsRounds,
  );
  if (
    !executable ||
    !out ||
    !/^[a-f0-9]{40}$/.test(revision) ||
    rounds !== appleHealthInstructionsRounds ||
    env.OROT_APPLE_TURN_SCENARIOS ||
    env.OROT_APPLE_TURN_REAL_CLOCK === '1' ||
    env.OROT_APPLE_TURN_PLAN !== appleHealthInstructionsPlanId
  )
    throw new RangeError(
      'Run only the fixed, clean health-instruction plan through bench:apple-turns.',
    );
  const scenario = APPLE_TURN_SCENARIOS.find(s => s.id === 'health-lookup')!;
  const fixtureHash = createHash('sha256');
  for (const name of ['syntheticHealthFixture', 'syntheticHealthShapes']) {
    const fixture = join(
      __dirname,
      '../../../healthEvidence/healthContext/testSupport/healthToolLatency',
      name + '.ts',
    );
    const body = fs.readFileSync(fixture);
    fixtureHash.update(name + ':' + body.length + ':').update(body);
  }
  const seal = createHash('sha256')
    .update(
      JSON.stringify({
        id: appleHealthInstructionsPlanId,
        rounds,
        fixtureDays: 30,
        fixtureEndAt: SYNTHETIC_HEALTH_END_AT,
        fixtureTimeZone: SYNTHETIC_HEALTH_TIME_ZONE,
        fixtureSources: fixtureHash.digest('hex'),
        clock: 'fixture-end-plus-three-hours-per-sample',
        scope: 'canonical-health-context-only',
        attribution: 'first-canonical-health-request-with-app-accepted-turn',
        scenario,
      }),
    )
    .digest('hex');
  const transport = spawnAppleTurnHost(executable);
  const native = createAppleTurnNativeModule(transport);
  install(native.module);
  const samples: {
    round: number;
    witness: HealthInstructionWitness;
    diagnostic: ReturnType<typeof healthInstructionDiagnostics>;
    loadBefore: ReturnType<typeof machineLoad>;
    loadAfter: ReturnType<typeof machineLoad>;
  }[] = [];
  try {
    expect((await transport.availability()).status).toBe('available');
    const { runRagConversationTurn } =
      require('../../service') as typeof import('../../service');
    const { appleTurnServices, runAppleTurn } =
      require('./appleTurnRun') as typeof import('./appleTurnRun');
    const { appleContextTokenCounter } =
      require('../../../providers/apple/contextTokenCounter') as typeof import('../../../providers/apple/contextTokenCounter');
    const { withSyntheticHealthDatabase } =
      require('../../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency') as typeof import('../../../healthEvidence/healthContext/testSupport/healthToolLatency/healthToolLatency');
    await withSyntheticHealthDatabase(30, async db => {
      const services = await appleTurnServices(
        db,
        healthContextOnlyBenchmarkRunner(runRagConversationTurn),
      );
      for (let round = 1; round <= rounds; round++) {
        const loadBefore = machineLoad();
        const restoreClock = shiftedClock(
          Date.parse(SYNTHETIC_HEALTH_END_AT) + 3 * 3_600_000,
        );
        const outcome = await runAppleTurn(services, scenario, round).finally(
          restoreClock,
        );
        const generations = await transport.drain();
        const bridge = native.peek();
        const selected = findFirstHealthAnswerGeneration({
          bridge,
          generations,
        });
        let verified: import('./appleTurnTransport').HostGeneration | undefined;
        let countAttempted = false;
        if (
          selected.status === 'selected' &&
          outcome.status === 'answer' &&
          outcome.validatedAnswerKind
        ) {
          countAttempted = true;
          try {
            const counts = await checkAppleTurnCounts(
              native,
              appleContextTokenCounter,
              [selected.generation],
            );
            if (counts.verifiedGenerations === 1)
              verified = selected.generation;
          } catch {
            // Save the closed unverified sample rather than substitute a request.
          }
        }
        expect(await transport.drain()).toEqual([]);
        native.take();
        samples.push({
          round,
          witness: firstHealthAnswerInstructions(
            { bridge, generations },
            verified,
            outcome,
          ),
          diagnostic: healthInstructionDiagnostics(
            { bridge, generations },
            selected,
            countAttempted,
            verified,
          ),
          loadBefore,
          loadAfter: machineLoad(),
        });
      }
    });
  } finally {
    await transport.close();
  }
  expect(native.rejected()).toEqual([]);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(
    join(out, 'apple-health-instructions.json'),
    JSON.stringify(
      {
        plan: { id: appleHealthInstructionsPlanId, sha256: seal, rounds },
        sourceRevision: revision,
        samples,
      },
      null,
      1,
    ),
  );
  // Keep evidence for unresolved attribution but do not claim a smaller count.
  expect(samples.every(s => s.witness.status === 'measured')).toBe(true);
});
