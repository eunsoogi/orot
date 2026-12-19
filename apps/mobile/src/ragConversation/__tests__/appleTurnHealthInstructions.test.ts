import type { BridgeRequestRecord } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import type { HostGeneration } from '../testSupport/appleConversationTurns/appleTurnTransport';
import {
  compareHealthInstructionReports,
  findFirstHealthAnswerGeneration,
  firstHealthAnswerInstructions,
} from '../testSupport/appleConversationTurns/appleTurnHealthInstructions';

jest.mock('../../providers/apple/serializeRequest', () => {
  const actual = jest.requireActual('../../providers/apple/serializeRequest');
  const { trackAppleSerializer } = jest.requireActual(
    '../testSupport/appleConversationTurns/appleTurnNativeModule',
  );
  return trackAppleSerializer(actual);
});
jest.setTimeout(120_000);
const accepted = {
  status: 'answer',
  validatedAnswerKind: 'conversation',
} as const;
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
  ];
  const input = {
    bridge: requests,
    generations: [opening, review, lookup, actual],
  };
  for (const notAnswer of [opening, review, lookup, after, wrong])
    expect(firstHealthAnswerInstructions(input, notAnswer, accepted)).toEqual({
      status: 'unmeasured',
      reason: 'native_unverified',
    });
  expect(firstHealthAnswerInstructions(input, actual, accepted)).toEqual({
    status: 'measured',
    stage: 'answer',
    nativeInstructions: 1000,
    answerKind: 'conversation',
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
        bridge: [{ ...first, outcome }],
      }),
    ).toEqual({ status: 'unmeasured', reason });
  expect(
    findFirstHealthAnswerGeneration({
      ...input,
      generations: [{ ...actual, toolCount: 0 }],
    }),
  ).toEqual({ status: 'unmeasured', reason: 'native_tool_mismatch' });
  expect(
    findFirstHealthAnswerGeneration({
      ...input,
      generations: [...input.generations, after],
    }),
  ).toEqual({ status: 'unmeasured', reason: 'ambiguous_generation' });
  expect(
    findFirstHealthAnswerGeneration({
      ...input,
      generations: [...input.generations, wrong],
    }),
  ).toEqual({ status: 'unmeasured', reason: 'ambiguous_generation' });
  for (const extra of [
    bridge('answer-2', 'answer_after_lookup'),
    bridge('opaque', 'other'),
    bridge('late-lookup', 'required_lookup'),
  ]) {
    expect(
      findFirstHealthAnswerGeneration({
        ...input,
        bridge: [...requests, extra],
      }),
    ).toEqual({ status: 'unmeasured', reason: 'ambiguous_answer_request' });
  }
  for (const outcome of [{ status: 'answer' }, { status: 'failure' }])
    expect(firstHealthAnswerInstructions(input, actual, outcome)).toEqual({
      status: 'unmeasured',
      reason: 'app_not_accepted',
    });
});

test('health instructions report signed baseline denominator and never drops a missed or mismatched round', () => {
  const plan = {
    id: 'apple-health-instructions-3928-v1',
    sha256: 'a'.repeat(64),
    rounds: 3,
  };
  const row = (round: number, nativeInstructions: number) => ({
    round,
    witness: {
      status: 'measured',
      stage: 'answer',
      nativeInstructions,
      answerKind: 'conversation',
    } as const,
  });
  const baseline = {
    plan,
    sourceRevision: 'b'.repeat(40),
    samples: [row(1, 1050), row(2, 950), row(3, 1000)],
  };
  const candidate = {
    plan,
    sourceRevision: 'c'.repeat(40),
    samples: [row(1, 725), row(2, 675), row(3, 700)],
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
      samples: [row(1, 725), row(2, 675), row(3, 701)],
    }),
  ).toMatchObject({ status: 'below_threshold' });
  for (const omitted of [1, 2]) {
    const truncated = {
      ...candidate,
      samples: candidate.samples.slice(0, omitted),
    };
    expect(compareHealthInstructionReports(baseline, truncated)).toEqual({
      status: 'unmeasured_pair',
    });
    expect(
      compareHealthInstructionReports(
        { ...baseline, samples: baseline.samples.slice(0, omitted) },
        truncated,
      ),
    ).toEqual({ status: 'unmeasured_pair' });
  }
  for (const bad of [
    { ...candidate, samples: [row(1, 725), row(1, 675), row(3, 700)] },
    { ...candidate, plan: { ...plan, rounds: 2 } },
    { ...candidate, plan: { ...plan, sha256: 'd'.repeat(64) } },
    {
      ...candidate,
      samples: [
        row(1, 725),
        {
          round: 2,
          witness: { status: 'unmeasured', reason: 'not_health_only' } as const,
        },
        row(3, 700),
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
        row(3, 700),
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
            answerKind: 'grounded',
          } as const,
        },
        row(3, 700),
      ],
    },
  ])
    expect(compareHealthInstructionReports(baseline, bad)).toEqual({
      status: 'unmeasured_pair',
    });
});
