import '../testSupport/remoteConversationKeychain';
import { screen, waitFor } from '@testing-library/react-native';
import { submitVisitFixturePrompt } from '../../../ragConversation/testSupport/mountedVisitTemplateFixture';
import {
  composerOpeningRoutes,
  type ComposerOpeningRoute,
} from '../testSupport/composerOpeningRoute';
import {
  composerOpeningId as openingId,
  mountComposerOpening,
} from '../testSupport/composerOpeningScene';

const copy = '합성 최종 답변이에요.';
const remoteRoutes: readonly ComposerOpeningRoute[] = [
  ...composerOpeningRoutes.filter(route => route !== 'apple'),
  'openai',
];

test.each(remoteRoutes)(
  'without a confirmed permission nothing is sent and nothing asks for one: %s',
  async route => {
    const scene = await mountComposerOpening(
      route,
      {
        opening: '함께 살펴볼게요.',
        review: 'ALLOW',
        finalText: copy,
        urgency: 'not-urgent',
      },
      { unapproved: true },
    );
    try {
      await submitVisitFixturePrompt('최근 합성 측정 기록을 알려줘.');
      await waitFor(() => expect(scene.permissionChecks).toHaveBeenCalled());
      await waitFor(() => expect(scene.session().busy).toBe(false));
      expect(scene.transport().calls()).toBe(0);
      expect(scene.transport().reviews()).toBe(0);
      expect(scene.answerWritten).not.toHaveBeenCalled();
      expect(screen.queryByTestId(openingId)).toBeNull();
      expect(screen.queryByText(new RegExp(copy))).toBeNull();
      expect(screen.queryByTestId('inference-disclosure-modal')).toBeNull();
      expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
    } finally {
      await scene.close();
    }
  },
);
