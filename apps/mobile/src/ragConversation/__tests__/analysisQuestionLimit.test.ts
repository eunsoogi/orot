import { pairRows } from '../../../test-support/pairRows';
import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import {
  isAppleRoute,
  reportRoutes,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import { runawayReply } from '../../aiFeatures/integration/testSupport/hiddenBlankReply';
import { useVirtualTime } from '../../aiFeatures/integration/testSupport/silentReply';
import { runLimitedTurn, type Attempt } from '../testSupport/limitedReplyRun';

connectResponsesAccount();
// Nothing here advances the clock, so no result can depend on time.
beforeEach(() => useVirtualTime());
afterEach(() => jest.useRealTimers());

const question = { analysis: 'typed question' } as const;
/** A question about an analysis is asked for without a layout list. */
const reply = (answer: string, blanks = '') =>
  `{"type":"result","value":{"answerKind":"conversation","answer":${JSON.stringify(answer)}${blanks}},"citations":[]}`;
const good = reply('합성 답변이에요.');

describe.each(reportRoutes)('%s in a conversation about an analysis', route => {
  test.each(
    pairRows(reportRoutes, [
      ['blank output', reply('합성 답변이에요.', ' '.repeat(40_000))],
      ['text', reply('가'.repeat(50_000))],
    ] as const)
      .filter(([own]) => own === route)
      .map(([, row]) => row),
  )('accepts completed %s without an artificial retry', async (_, text) => {
    const turn = await runLimitedTurn(
      route,
      'without a lookup',
      [text],
      question,
    );
    expect(turn.outcome).toMatchObject({ status: 'answer' });
    expect(turn.asked).toHaveLength(1);
  });

  test('repeats a real provider output cutoff and keeps its original terminal on a second cutoff', async () => {
    const cut: Attempt = { cut: 'output', text: good };
    const recovered = await runLimitedTurn(
      route,
      'without a lookup',
      [cut, good],
      question,
    );
    expect(recovered.outcome).toMatchObject({ status: 'answer' });
    expect(recovered.asked).toHaveLength(2);
    const failed = await runLimitedTurn(
      route,
      'without a lookup',
      [cut, cut],
      question,
    );
    expect(failed.outcome).toMatchObject({
      status: 'failure',
      kind: 'provider_output_length',
    });
    expect(failed.asked).toHaveLength(2);
  });

  test.each(
    pairRows(reportRoutes, ['typed question', 'report'] as const)
      .filter(([own]) => own === route)
      .map(([, row]) => row),
  )(
    'does not repeat a context refusal after partial text in a %s',
    async analysis => {
      for (const second of [good, 'full']) {
        const turn = await runLimitedTurn(
          route,
          'without a lookup',
          ['full', second],
          { analysis },
        );
        expect(turn.outcome).toEqual({
          status: 'failure',
          kind: 'provider_context_limit',
        });
        expect(turn.asked).toHaveLength(1);
        expect(JSON.stringify([turn.outcome, turn.shown])).not.toContain(
          '합성 답변',
        );
      }
    },
  );

  test('leaves the length of a report to its own rules', async () => {
    const run = (...attempts: Attempt[]) =>
      runLimitedTurn(route, 'without a lookup', attempts, {
        analysis: 'report',
      });
    // Longer than every limit for an answer, and still one request.
    const long = await run(reply('가'.repeat(50_000)));
    expect(long.asked).toHaveLength(1);
  });
});

test.each(reportRoutes.filter(isAppleRoute))(
  '%s retains the SDK context refusal when hidden generation fills the real window',
  async route => {
    const turn = await runLimitedTurn(
      route,
      'without a lookup',
      [runawayReply([])],
      question,
    );
    expect(turn.outcome).toEqual({
      status: 'failure',
      kind: 'provider_context_limit',
    });
    expect(turn.asked).toHaveLength(1);
  },
);
