import { installNativeModule } from '../../../test-support/installNativeModule';
import type { BridgeRequestRecord } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import type { HostGeneration } from '../testSupport/appleConversationTurns/appleTurnTransport';
import {
  compareHealthInstructionReports,
  findFirstHealthAnswerGeneration,
  firstHealthAnswerInstructions,
  healthContextOnlyBenchmarkRunner,
} from '../testSupport/appleConversationTurns/appleTurnHealthInstructions';
import { APPLE_TURN_SCENARIOS } from '../testSupport/appleConversationTurns/appleTurnScenarios';
import { createAppleTurnNativeModule } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import { scriptedTransport } from '../testSupport/appleConversationTurns/appleTurnScriptedTransport';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);
const onlyHealth = ['local-health-context'] as const;
const bridge = (
  requestId: string,
  stage: BridgeRequestRecord['stage'],
  tools: readonly string[] = onlyHealth,
): BridgeRequestRecord => ({
  requestId,
  stage,
  tools,
  method: 'stream',
  hasSchema: true,
  startedAt: 0,
  endedAt: 5,
  outcome: 'complete',
});
const sdk = (
  bridgeRequestId: string,
  index: number,
  instructions: number,
): HostGeneration => ({
  bridgeRequestId,
  index,
  sessionId: 'synthetic',
  route: 'native_tools',
  startedAt: 0,
  endedAt: 5,
  toolCount: 1,
  hasSchema: true,
  nativeTokens: { instructions },
});

test('health instructions compare only the first actual answer and its verified first SDK generation', () => {
  const first = bridge('answer-1', 'answer');
  const opening = sdk('preview', 1, 1);
  const review = sdk('review', 2, 2);
  const lookup = sdk('lookup', 3, 3);
  const after = sdk('answer-1', 5, 50);
  const wrong = sdk('answer-2', 6, 1);
  const actual = sdk('answer-1', 4, 1000);
  const requests = [
    bridge('choice', 'template_choice'),
    bridge('preview', 'first_reply'),
    bridge('review', 'first_reply_review'),
    bridge('lookup', 'required_lookup'),
    first,
    bridge('answer-2', 'answer_after_lookup'),
  ];
  const input = {
    bridge: requests,
    generations: [opening, review, lookup, after, wrong, actual],
  };
  for (const notAnswer of [opening, review, lookup, after, wrong])
    expect(firstHealthAnswerInstructions(input, notAnswer)).toEqual({
      status: 'unmeasured',
      reason: 'native_unverified',
    });
  expect(firstHealthAnswerInstructions(input, actual)).toEqual({
    status: 'measured',
    stage: 'answer',
    nativeInstructions: 1000,
  });
  expect(
    findFirstHealthAnswerGeneration({
      ...input,
      bridge: [
        ...requests.slice(0, 4),
        bridge('answer-1', 'answer', [
          'local-health-context',
          'public-web-search',
        ]),
        requests[5]!,
      ],
    }),
  ).toEqual({ status: 'unmeasured', reason: 'not_health_only' });
  for (const [outcome, reason] of [
    ['error', 'failed_first_answer'],
    ['tool_calls', 'tool_only_first_answer'],
  ] as const)
    expect(
      findFirstHealthAnswerGeneration({
        ...input,
        bridge: [{ ...first, outcome }, requests[5]!],
      }),
    ).toEqual({ status: 'unmeasured', reason });
  expect(
    findFirstHealthAnswerGeneration({
      ...input,
      generations: [after, { ...actual, toolCount: 0 }],
    }),
  ).toEqual({ status: 'unmeasured', reason: 'native_tool_mismatch' });
  expect(
    findFirstHealthAnswerGeneration({
      ...input,
      generations: [...input.generations, { ...actual }],
    }),
  ).toEqual({ status: 'unmeasured', reason: 'ambiguous_generation' });
});

test('health instructions report signed baseline denominator and never drops a missed or mismatched round', () => {
  const plan = {
    id: 'apple-health-instructions-3928-v1',
    sha256: 'a'.repeat(64),
  };
  const row = (round: number, nativeInstructions: number) => ({
    round,
    witness: {
      status: 'measured',
      stage: 'answer',
      nativeInstructions,
    } as const,
  });
  const baseline = {
    plan,
    sourceRevision: 'b'.repeat(40),
    samples: [row(1, 1050), row(2, 950)],
  };
  const candidate = {
    plan,
    sourceRevision: 'c'.repeat(40),
    samples: [row(1, 725), row(2, 675)],
  };
  expect(compareHealthInstructionReports(baseline, candidate)).toEqual({
    status: 'meets_threshold',
    baselineNativeInstructions: 1000,
    candidateNativeInstructions: 700,
    reductionPct: 30,
  });
  expect(
    compareHealthInstructionReports(baseline, {
      ...candidate,
      samples: [row(1, 726), row(2, 675)],
    }),
  ).toMatchObject({ status: 'below_threshold' });
  for (const bad of [
    { ...candidate, samples: [row(1, 725), row(1, 675)] },
    { ...candidate, plan: { ...plan, sha256: 'd'.repeat(64) } },
    {
      ...candidate,
      samples: [
        row(1, 725),
        {
          round: 2,
          witness: { status: 'unmeasured', reason: 'not_health_only' } as const,
        },
      ],
    },
    {
      ...candidate,
      samples: [
        row(1, 725),
        {
          round: 2,
          witness: {
            ...row(2, 675).witness,
            stage: 'answer_after_lookup',
          } as const,
        },
      ],
    },
  ])
    expect(compareHealthInstructionReports(baseline, bad)).toEqual({
      status: 'unmeasured_pair',
    });
});

test('health instructions the mounted shipping graph and serializer offer the singleton health tool', async () => {
  const { transport } = scriptedTransport();
  const native = createAppleTurnNativeModule(transport);
  const restore = installNativeModule(
    'AppleFoundationModelsModule',
    native.module,
  );
  try {
    const { appleTurnServices, runAppleTurn } =
      require('../testSupport/appleConversationTurns/appleTurnRun') as typeof import('../testSupport/appleConversationTurns/appleTurnRun');
    const { runRagConversationTurn } =
      require('../service') as typeof import('../service');
    const { openMigratedMemoryDatabase } =
      require('../../../test-support/withMigratedDatabase') as typeof import('../../../test-support/withMigratedDatabase');
    const db = await openMigratedMemoryDatabase();
    try {
      const services = await appleTurnServices(
        db.database,
        healthContextOnlyBenchmarkRunner(runRagConversationTurn),
      );
      const question = APPLE_TURN_SCENARIOS.find(
        s => s.id === 'health-lookup',
      )!;
      await runAppleTurn(services, question, 1);
      const generations = await transport.drain();
      const requests = native.peek();
      expect(requests.find(r => r.stage === 'answer')?.tools).toEqual(
        onlyHealth,
      );
      const selected = findFirstHealthAnswerGeneration({
        bridge: requests,
        generations,
      });
      expect(selected.status).toBe('selected');
      if (selected.status !== 'selected')
        throw new Error(
          'No synthetic health-only answer request was measured.',
        );
      expect(
        native.source(selected.request.requestId)?.tools?.map(t => t.name),
      ).toEqual(onlyHealth);
      // Scripted transport tokens are never treated as a verified SDK count.
      expect(
        firstHealthAnswerInstructions(
          {
            bridge: requests,
            generations,
          },
          undefined,
        ),
      ).toEqual({ status: 'unmeasured', reason: 'native_unverified' });
      native.take();
      expect(native.rejected()).toEqual([]);
    } finally {
      db.close();
    }
  } finally {
    restore();
  }
});
