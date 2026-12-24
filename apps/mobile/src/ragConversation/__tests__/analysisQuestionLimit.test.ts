import { connectResponsesAccount } from '../../providers/openAiResponses/testSupport/connectedResponsesAccount';
import {
  isAppleRoute,
  reportRoutes,
} from '../../aiFeatures/integration/testSupport/reportRoutes';
import { runawayReply } from '../../aiFeatures/integration/testSupport/hiddenBlankReply';
import { useVirtualTime } from '../../aiFeatures/integration/testSupport/silentReply';
import { goodReply, runLimitedTurn } from '../testSupport/limitedReplyRun';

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
  test.each([
    [
      'blank output',
      isAppleRoute(route)
        ? runawayReply([])
        : reply('합성 답변이에요.', ' '.repeat(50_000)),
    ],
    ['text', reply('가'.repeat(50_000))],
    ['a reply that fills the window', 'full'],
  ])(
    'ends endless %s and answers a typed question from one second request',
    async (_, endless) => {
      const run = (last: string) =>
        runLimitedTurn(
          route,
          'without a lookup',
          [endless, last] as const,
          question,
        );
      const turn = await run(good);
      expect(turn.outcome).toMatchObject({
        status: 'answer',
        answer: expect.stringMatching(/^합성 답변이에요\./u),
      });
      expect(turn.asked).toHaveLength(2);
      const cut = await run(endless);
      expect(cut.outcome).toMatchObject({ status: 'failure' });
      expect(cut.asked).toHaveLength(2);
    },
  );

  test('leaves the length of a report to its own rules', async () => {
    const turn = await runLimitedTurn(
      route,
      'without a lookup',
      ['full', goodReply('without a lookup')],
      { analysis: 'report' },
    );
    expect(turn.outcome).toMatchObject({ status: 'failure' });
    expect(turn.asked).toHaveLength(1);
  });
});
