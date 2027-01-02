// Synthetic records and mocked replies. No model is called.
import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import './testSupport/mockBlankProgress';
import { fireEvent, screen, within } from '@testing-library/react-native';
import { t } from '../../i18n';
import { layoutScreen } from '../../layout/testSupport/measuredLayout';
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
        const bubble = screen.getByTestId('overview-assistant-reply-bubble');
        const dismiss = within(bubble).getByRole('button', { name: text });
        for (const window of [
          { width: 320, height: 568, fontScale: 1 },
          { width: 393, height: 852, fontScale: 1 },
          { width: 654, height: 840, fontScale: 1 },
          { width: 320, height: 568, fontScale: 3.1 },
        ]) {
          const nodes = layoutScreen(window);
          const bubbleText = nodes.find(
            node =>
              node.text === text &&
              node.parents.some(
                ({ testID }) => testID === 'overview-assistant-reply-bubble',
              ),
          );
          const body = bubbleText?.parents.find(
            node => node.testID === 'conversation-message-body',
          );
          expect(body?.button).toBe(true);
          expect(bubbleText?.drawn?.width).toBeGreaterThan(0);
          expect(bubbleText?.drawn?.height).toBeGreaterThan(0);
          // Compare the drawn lines to their own content body; scrolling may
          // be necessary for large text, but the text must not be clipped.
          expect(bubbleText!.drawn!.x).toBeGreaterThanOrEqual(body!.x);
          expect(
            bubbleText!.drawn!.x + bubbleText!.drawn!.width,
          ).toBeLessThanOrEqual(body!.x + body!.width + 0.5);
          expect(
            bubbleText!.drawn!.y + bubbleText!.drawn!.height,
          ).toBeLessThanOrEqual(body!.y + body!.height + 0.5);
          if (window.width === 393) {
            // Preserve the original narrow-column regression assertion.
            expect(bubbleText!.width).toBeGreaterThan(200);
          }
        }
        await fireEvent.press(dismiss);
        expect(shownVisitFailure()).toEqual({ card: text, bubble: undefined });
      },
    });
    expect(shown).toEqual({ card: text, bubble: text });
  });
});
