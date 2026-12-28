import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import { replyOutputLimit } from '@orot/agent-runtime';
import {
  isAppleRoute,
  reportRoutes,
  type ReportRoute,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import { runawayReply } from '../../aiFeatures/integration/testSupport/hiddenBlankReply';
import { useVirtualTime } from '../../aiFeatures/integration/testSupport/silentReply';
import {
  cited,
  goodReply,
  limitedCases,
  runLimitedTurn,
} from '../testSupport/limitedReplyRun';

connectResponsesAccount();
// Nothing here advances the clock, so no result can depend on time.
beforeEach(() => useVirtualTime());
afterEach(() => jest.useRealTimers());

const answered = {
  status: 'answer',
  answer: expect.stringMatching(/^합성 답변이에요\./u),
};
const isApiKeyRoute = (route: ReportRoute) =>
  route !== 'chatgpt-plan' && !isAppleRoute(route);
const tooLong = { status: 'failure', kind: 'provider_output_length' };

/** Request identities differ per attempt. What the model reads must not. */
const readByModel = (body: string) => body.replace(/"requestId":"[^"]*"/gu, '');

describe.each(limitedCases)('$route $answer', ({ route, answer }) => {
  const runaway = runawayReply(cited(answer));

  test('ends endless blank output and answers from one second request', async () => {
    const turn = await runLimitedTurn(route, answer, [
      runaway,
      goodReply(answer),
    ]);
    expect(turn.outcome).toMatchObject(answered);
    expect(turn.asked).toHaveLength(2);
    // The same data in the same reply format, under the same consent check.
    expect(readByModel(turn.asked[1]!)).toBe(readByModel(turn.asked[0]!));
    expect(turn.authorize).toHaveBeenCalledTimes(
      route === 'on-device' ? 0 : turn.bodies.length,
    );
    expect(turn.search).toHaveBeenCalledTimes(turn.before);
  });

  test('ends with the text for a long output when both replies are cut', async () => {
    const turn = await runLimitedTurn(route, answer, [runaway, runaway]);
    expect(turn.outcome).toEqual(tooLong);
    expect(turn.asked).toHaveLength(2);
    expect(JSON.stringify([turn.outcome, turn.shown])).not.toContain(
      '합성 답변',
    );
  });

  test('does not repeat a context refusal after partial reply text', async () => {
    const turn = await runLimitedTurn(route, answer, [
      'full',
      goodReply(answer),
    ]);
    expect(turn.outcome).toEqual({
      status: 'failure',
      kind: 'provider_context_limit',
    });
    expect(turn.asked).toHaveLength(1);
    expect(JSON.stringify([turn.outcome, turn.shown])).not.toContain(
      '합성 답변',
    );
  });

  test('never repeats a request that was itself too large', async () => {
    const turn = await runLimitedTurn(route, answer, ['refused']);
    expect(turn.outcome).toEqual({
      status: 'failure',
      kind: 'provider_context_limit',
    });
    expect(turn.asked).toHaveLength(1);
  });

  test.each(['first', 'second'])(
    'shares one extra request with a missing citations field (%s reply)',
    async missing => {
      const output = JSON.parse(goodReply(answer));
      delete output.citations;
      const uncited = JSON.stringify(output);
      const turn = await runLimitedTurn(
        route,
        answer,
        missing === 'first' ? [uncited, runaway] : [runaway, uncited],
      );
      expect(turn.outcome).toMatchObject({ status: 'failure' });
      // The API key adapters refuse a reply outside the schema before a correction.
      const refused = missing === 'first' && isApiKeyRoute(route);
      expect(turn.asked).toHaveLength(refused ? 1 : 2);
    },
  );

  test('completes an answer of the largest recorded size unchanged', async () => {
    // 357 tokens of the device model, at four bytes each.
    const output = JSON.parse(goodReply(answer));
    const base = new TextEncoder().encode(JSON.stringify(output)).length;
    output.value.answer += '가'.repeat(Math.ceil((357 * 4 - base) / 3));
    const turn = await runLimitedTurn(route, answer, [JSON.stringify(output)]);
    expect(turn.outcome).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining(output.value.answer),
    });
    expect(turn.asked).toHaveLength(1);
  });
});

test.each([
  [8192, 1024],
  [4096, 512],
  [200_000, 25_000],
  [undefined, 4096],
])('a declared window of %s allows %s output tokens', (window, limit) => {
  expect(replyOutputLimit(window)).toBe(limit);
});

test.each(reportRoutes)(
  '%s sends the limit only where it counts the reply alone',
  async route => {
    for (const contextWindowTokens of [8192, undefined]) {
      const { asked } = await runLimitedTurn(
        route,
        'without a lookup',
        [goodReply('without a lookup')],
        // A model without a declared window, on every route.
        contextWindowTokens ? { contextWindowTokens } : { declared: false },
      );
      const sent =
        /"(?:max_tokens|maxOutputTokens|max_output_tokens)":(\d+)/u.exec(
          asked[0]!,
        )?.[1];
      expect(sent).toBe(
        isAppleRoute(route)
          ? String(replyOutputLimit(contextWindowTokens))
          : // The Messages API requires a value. This is the adapter's own.
            route === 'anthropic-api'
            ? '4096'
            : undefined,
      );
    }
  },
);

test.each(reportRoutes.filter(isAppleRoute))(
  '%s rejects a cut reply that is valid JSON with every required field',
  async route => {
    const cut = runawayReply(['evidence'], true);
    const turn = await runLimitedTurn(route, 'after a lookup', [cut, cut]);
    expect(turn.outcome).toEqual(tooLong);
    expect(turn.asked).toHaveLength(2);
  },
);

/** Version 26.x: a window of 4,096 tokens, so a limit of 512, and no token count. */
const uncounted = { contextWindowTokens: 4096, countsTokens: false };
/** A reply of `length` characters whose answer comes after every required field. */
const answerLast = (length: number, citations?: string[]) => {
  const text = (answer: string) =>
    JSON.stringify({
      ...(citations && { citations }),
      type: 'result',
      value: { answerKind: 'grounded', a2uiFrames: [], answer },
    });
  // Two bytes per character keep the shared count of bytes below the limit.
  const room = length - text('').length;
  return text('7시간 '.repeat(room).slice(0, room));
};

describe.each(reportRoutes.filter(isAppleRoute))(
  '%s without a count',
  route => {
    test.each([
      ['about an attached source', undefined, { selectedSource: true }],
      ['with citations written first', ['evidence'], {}],
    ] as const)(
      'a reply %s that was cut inside its answer is never shown or saved',
      async (_, citations, turnOptions) => {
        const cut = answerLast(768, citations && [...citations]);
        const options = { ...uncounted, ...turnOptions };
        const twice = await runLimitedTurn(
          route,
          'after a lookup',
          [cut, cut],
          options,
        );
        expect(twice.outcome).toEqual(tooLong);
        expect(twice.asked).toHaveLength(2);
        expect(JSON.stringify([twice.outcome, twice.shown])).not.toContain(
          '7시간',
        );
        const once = await runLimitedTurn(
          route,
          'after a lookup',
          [cut, goodReply('after a lookup')],
          options,
        );
        expect(once.outcome).toMatchObject(answered);
        expect(once.asked).toHaveLength(2);
      },
    );

    // The longest recorded reply. The one with the most tokens, 357, has 620.
    test('completes a reply of the largest recorded length, 642 characters', async () => {
      const recorded = answerLast(642, ['evidence']);
      const turn = await runLimitedTurn(
        route,
        'after a lookup',
        [recorded],
        uncounted,
      );
      expect(turn.outcome).toMatchObject({
        status: 'answer',
        answer: expect.stringContaining(JSON.parse(recorded).value.answer),
      });
      expect(turn.asked).toHaveLength(1);
    });
  },
);
