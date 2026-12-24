import type { BridgeRequestRecord } from '../testSupport/appleConversationTurns/appleTurnNativeModule';
import type { HostGeneration } from '../testSupport/appleConversationTurns/appleTurnTransport';
import {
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

test('the first verified health-only generation may deliver a lookup before the accepted answer', () => {
  const initial = {
    ...bridge('answer-1', 'answer'),
    outcome: 'tool_calls' as const,
    calledTools: onlyHealth,
  };
  const continued = bridge('answer-2', 'answer_after_lookup');
  const first = {
    ...sdk(initial.requestId, 1, 1000),
    // The shipping native host uses this private exit after a tool result.
    failure: 'ResultDelivered',
    failureCategory: 'result_delivered',
  };
  const final = sdk(continued.requestId, 2, 500);
  const input = { bridge: [initial, continued], generations: [first, final] };
  const grounded = {
    status: 'answer',
    validatedAnswerKind: 'grounded',
  } as const;

  expect(findFirstHealthAnswerGeneration(input)).toEqual({
    status: 'selected',
    request: initial,
    generation: first,
  });
  expect(firstHealthAnswerInstructions(input, first, grounded)).toEqual({
    status: 'measured',
    stage: 'answer',
    nativeInstructions: 1000,
    answerKind: 'grounded',
  });
  expect(firstHealthAnswerInstructions(input, final, grounded)).toEqual({
    status: 'unmeasured',
    reason: 'native_unverified',
  });
  expect(
    firstHealthAnswerInstructions(input, first, { status: 'failure' }),
  ).toEqual({
    status: 'unmeasured',
    reason: 'app_not_accepted',
  });

  // More actual checked health reads are not an ambiguous first request.
  const next = {
    ...initial,
    requestId: continued.requestId,
    stage: 'answer_after_lookup' as const,
  };
  const middle = { ...first, index: 2, bridgeRequestId: next.requestId };
  const terminal = bridge('answer-3', 'answer_after_lookup', []);
  expect(
    firstHealthAnswerInstructions(
      {
        bridge: [initial, next, terminal],
        generations: [
          first,
          middle,
          { ...sdk(terminal.requestId, 3, 250), toolCount: 0, route: 'plain' },
        ],
      },
      first,
      grounded,
    ),
  ).toMatchObject({ status: 'measured', nativeInstructions: 1000 });

  for (const badBridge of [
    [initial, { ...continued, outcome: 'cancelled' as const }, terminal],
    [{ ...initial, calledTools: ['public-web-search'] }, continued],
    [initial, bridge('opaque', 'other'), continued],
    [initial, { ...continued, tools: ['public-web-search'] }],
    [initial, { ...continued, hasSchema: false }],
  ])
    expect(
      findFirstHealthAnswerGeneration({ ...input, bridge: badBridge }),
    ).toMatchObject({
      status: 'unmeasured',
    });

  for (const badGenerations of [
    [{ ...first, failureCategory: 'cancelled' }, final],
    [{ ...first, failure: 'CancellationError' }, final],
    [first, { ...final, bridgeRequestId: 'unknown' }],
    [first],
    [first, final, { ...final, index: 3 }],
    [first, { ...final, failure: 'cancelled', failureCategory: 'cancelled' }],
    [first, { ...final, endedAt: undefined }],
    [first, { ...final, hasSchema: false }],
    [first, { ...final, toolCount: 0 }],
  ])
    expect(
      findFirstHealthAnswerGeneration({
        ...input,
        generations: badGenerations,
      }),
    ).toMatchObject({
      status: 'unmeasured',
    });
});
