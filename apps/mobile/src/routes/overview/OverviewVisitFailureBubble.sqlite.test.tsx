// Synthetic records and mocked replies. No model is called.
import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import './testSupport/mockBlankProgress';
import { t } from '../../i18n';
import { installOverviewVisitReplyLifecycle } from './testSupport/overviewVisitReplyLifecycle';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { shownVisitFailure } from './testSupport/overviewVisitReplySurface';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { read, questions } from './testSupport/visitReplyScripts';

jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));

installOverviewVisitReplyLifecycle();

describe.each(visitModelKinds)('%s', model => {
  test.each([
    {
      end: 'an error of the request',
      replies: [{ calls: [{ name: 'made_up_tool', args: {} }] }],
      interrupted: false,
      text: t('overview.widget.visit.answerUnverified'),
    },
    {
      end: 'an interruption with blank progress',
      replies: [read, questions()],
      interrupted: true,
      text: t('ragConversation.unavailable'),
    },
  ])('the bubble tells $end', async ({ replies, interrupted, text }) => {
    let shown: ReturnType<typeof shownVisitFailure> | undefined;
    await pressCreateVisitQuestions({
      model,
      replies,
      interrupted,
      withBubble: true,
      async afterCreate() {
        shown = shownVisitFailure();
      },
    });
    expect(shown).toEqual({ card: text, bubble: text });
  });
});
