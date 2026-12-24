import '../testSupport/remoteConversationKeychain';
import { act, screen, waitFor } from '@testing-library/react-native';
import { deferred } from '../../../../test-support/deferred';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { submitVisitFixturePrompt } from '../../../ragConversation/testSupport/mountedVisitTemplateFixture';
import {
  composerOpeningCases,
  holdReviewLimit,
} from '../testSupport/composerOpeningRoute';
import {
  composerOpeningId as openingId,
  mountComposerOpening,
} from '../testSupport/composerOpeningScene';

const question = '최근 합성 측정 기록을 알려줘.';
const opening = '함께 살펴볼게요.';
const copy = '합성 최종 답변이에요.';

test('an API-key provider cannot join the registry without a case here', () => {
  expect(apiKeyProviders.map(({ id }) => id).sort()).toEqual([
    'anthropic-api',
    'gemini-api',
  ]);
});

test.each(composerOpeningCases)(
  'shows only an opening reviewed in time, and none for an urgent turn: %s %s',
  async (route, outcome) => {
    const urgent = outcome === 'urgent';
    const late = outcome === 'late';
    // An urgent turn would show its opening if anything still asked for a review.
    const verdict = outcome === 'DENY' ? 'DENY' : 'ALLOW';
    const reviews = urgent ? 0 : 1;
    const shown = outcome === 'ALLOW' ? 1 : 0;
    const reviewAuthorization = deferred();
    const permitFinal = deferred();
    const lateVerdict = deferred();
    const limit = late ? holdReviewLimit() : undefined;
    const reviewGateSeen = jest.fn();
    const scene = await mountComposerOpening(
      route,
      {
        opening,
        review: verdict,
        finalText: copy,
        urgency: urgent ? 'urgent' : 'not-urgent',
        ...(late && { beforeVerdict: () => lateVerdict.promise }),
      },
      {
        beforeReview: () => {
          reviewGateSeen();
          return reviewAuthorization.promise;
        },
        beforeAnswer: () => permitFinal.promise,
      },
    );
    const { answerStarted, answerWritten, events } = scene;
    const transport = scene.transport();
    try {
      await submitVisitFixturePrompt(question);
      if (urgent) {
        await waitFor(() => expect(answerStarted).toHaveBeenCalledTimes(1));
        expect(reviewGateSeen).not.toHaveBeenCalled();
      } else {
        // The on-device model needs no transfer consent, so nothing holds its review.
        if (route !== 'apple') {
          await waitFor(() => expect(reviewGateSeen).toHaveBeenCalledTimes(1));
          expect(transport.reviews()).toBe(0);
          expect(answerStarted).not.toHaveBeenCalled();
          expect(screen.queryByTestId(openingId)).toBeNull();
          await act(async () => reviewAuthorization.resolve());
        }
        if (late) {
          await waitFor(() => expect(transport.reviews()).toBe(1));
          expect(answerStarted).not.toHaveBeenCalled();
          await act(async () => limit?.reach());
          await waitFor(() => expect(answerStarted).toHaveBeenCalledTimes(1));
          // The answer is still unwritten when the late ALLOW arrives.
          await act(async () => lateVerdict.resolve());
        } else
          await waitFor(() =>
            expect(events).toContain(
              verdict === 'ALLOW'
                ? 'opening_display:completed'
                : 'opening_review:invalid_output',
            ),
          );
      }
      expect(transport.calls()).toBe(1);
      expect(transport.reviews()).toBe(reviews);
      expect(answerWritten).not.toHaveBeenCalled();
      expect(screen.queryByText(copy)).toBeNull();
      if (shown) {
        expect(await screen.findByTestId(openingId)).toHaveTextContent(opening);
      } else {
        expect(screen.queryByTestId(openingId)).toBeNull();
      }
      await act(async () => permitFinal.resolve());
      await waitFor(() =>
        expect(screen.getByText(new RegExp(copy))).toBeVisible(),
      );
      expect(answerWritten).toHaveBeenCalledTimes(1);
      // The API fixtures count the answer request as well.
      expect(transport.calls()).toBe(
        route === 'claude' || route === 'gemini' ? 2 : 1,
      );
      expect(transport.reviews()).toBe(reviews);
      expect(scene.listModels).not.toHaveBeenCalled();
      expect(
        events.filter(event => event === 'opening_delivery:completed'),
      ).toHaveLength(shown);
      expect(screen.queryAllByTestId(openingId)).toHaveLength(shown);
      expect(await scene.storage.listCompletionIdentities()).toHaveLength(1);
    } finally {
      reviewAuthorization.resolve();
      lateVerdict.resolve();
      permitFinal.resolve();
      limit?.restore();
      await scene.close();
    }
  },
);
