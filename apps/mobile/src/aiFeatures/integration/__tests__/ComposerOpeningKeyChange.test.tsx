import '../testSupport/remoteConversationKeychain';
import { screen, waitFor } from '@testing-library/react-native';
import { submitVisitFixturePrompt } from '../../../ragConversation/testSupport/mountedVisitTemplateFixture';
import {
  composerOpeningId as openingId,
  mountComposerOpening,
} from '../testSupport/composerOpeningScene';
import { pairRows } from '../../../../test-support/pairRows';

const opening = '함께 살펴볼게요.';
const copy = '합성 최종 답변이에요.';
const reply = {
  opening,
  review: 'ALLOW',
  finalText: copy,
  urgency: 'not-urgent',
} as const;

test.each([
  ...pairRows(
    ['claude', 'gemini', 'openai'] as const,
    (['replaceKey', 'removeKey'] as const).flatMap(change =>
      (['duringChoice', 'beforeVerdict'] as const).map(
        moment => [change, moment] as const,
      ),
    ),
  ).map(([route, row]) => [route, ...row] as const),
  ['openai', 'replaceKey', 'duringChoice'] as const,
])(
  'an API key changed in the middle of a turn shows nothing and keeps the next send working: %s %s %s',
  async (route, change, moment) => {
    const changed = jest.fn();
    const scene = await mountComposerOpening(route, {
      ...reply,
      [moment]: async () => {
        await scene[change]();
        changed();
      },
    });
    try {
      const first = scene.transport();
      await submitVisitFixturePrompt('최근 합성 측정 기록을 알려줘.');
      await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(scene.session().busy).toBe(false));
      // The combined request alone was sent; the opening never reached its end.
      expect(first.calls()).toBe(1);
      expect(first.reviews()).toBe(moment === 'duringChoice' ? 0 : 1);
      expect(scene.answerWritten).not.toHaveBeenCalled();
      expect(screen.queryByTestId(openingId)).toBeNull();
      expect(screen.queryByText(new RegExp(copy))).toBeNull();
      expect(scene.events).not.toContain('opening_delivery:completed');

      await scene.reconnect();
      scene.nextTurn(reply);
      await submitVisitFixturePrompt('지난주 합성 측정 기록도 알려줘.');
      await waitFor(() =>
        expect(screen.getByText(new RegExp(copy))).toBeVisible(),
      );
      expect(scene.answerWritten).toHaveBeenCalledTimes(1);
      expect(scene.transport().reviews()).toBe(1);
      expect(screen.getByTestId(openingId)).toHaveTextContent(opening);
    } finally {
      await scene.close();
    }
  },
);
