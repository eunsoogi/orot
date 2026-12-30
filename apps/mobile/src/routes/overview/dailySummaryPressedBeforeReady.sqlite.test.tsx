import { mealPhotoSettingsFixture } from '../../diet/testSupport/mealPhotoSettingsFixture';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import {
  addedMaterial,
  makeSummary,
  recordSummaryRequests,
  seedSummaryDay,
} from '../../aiFeatures/integration/testSupport/settingsDailySummary';
import { agreeToMealPhotos } from '../../diet/testSupport/agreeToMealPhotos';
import {
  olderDailyRows,
  rewriteStoredConsent,
} from '../../diet/testSupport/rewriteStoredConsent';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { createWidgets } from './testSupport/overviewCreateBeforeReadyFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

registerOverviewNativeSceneFixture();
afterEach(() => jest.restoreAllMocks());

const settle = () =>
  act(async () => new Promise(resolve => setTimeout(resolve, 100)));

/** The press waits for the conversation, and the stored consent decides what it sends. */
test.each([
  ['an older consent sends once, only what it names', true],
  ['no consent sends nothing', false],
] as const)(
  'pressed before the conversation is ready: %s, and nothing is asked',
  async (_name, consented) => {
    const app = captureOverviewAppState();
    const f = await mealPhotoSettingsFixture();
    await f.reset();
    await agreeToMealPhotos(f);
    await rewriteStoredConsent(f.grants, olderDailyRows);
    if (!consented) await resetInferenceConsentReceipts();
    await seedSummaryDay(f.database);
    const requests = recordSummaryRequests();

    const card = await createWidgets['daily summary']({
      modelSelectionPending: true,
    });
    const outcomes: string[] = [];
    // The start of the card ends in the shipping service with the saved model.
    card.sent.mockImplementation(async () => {
      outcomes.push((await makeSummary(f.database)).status);
      return { status: 'unavailable' };
    });
    const view = await render(card.view(true));
    const move = (phase: 'background' | 'active') =>
      act(async () => {
        app.move(phase);
        card.phase();
      });
    try {
      await settle();
      await fireEvent.press(screen.getByTestId(card.button));
      await fireEvent.press(screen.getByTestId(card.button));
      await settle();
      expect(card.sent).not.toHaveBeenCalled();

      await move('background');
      await card.live.become({});
      await settle();
      expect(card.sent).not.toHaveBeenCalled();
      expect(requests).toEqual([]);

      await move('active');
      await settle();
      await settle();
      expect(card.sent).toHaveBeenCalledTimes(1);
      expect(outcomes).toHaveLength(1);
      expect(outcomes[0] === 'completed').toBe(consented);
      // One summary reads its material once and then answers.
      expect(requests).toHaveLength(consented ? 2 : 0);
      expect(requests.join('')).not.toContain(addedMaterial);
      expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
    } finally {
      await view.unmount();
      card.close();
      f.end();
      app.restore();
    }
  },
);
