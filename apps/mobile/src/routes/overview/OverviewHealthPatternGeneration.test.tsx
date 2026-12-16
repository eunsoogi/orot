import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import type { SqlDatabase } from '@orot/storage';
import { bindCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { createOwnedHealthPatternRoute } from '../../aiFeatures/integration/ownedHealthPatternRoute';
import { notifyChatGPTAccountChanged } from '../../providers/selection/chatGPTServices';
import { t } from '../../i18n';
import type { PersonalSourceLease } from '../../ragConversation/personalToolSourceRoute';
import {
  appStateHarness,
  setup,
  question,
  answer,
} from './testSupport/overviewHealthPatternAppStateFixtures';

test.each([
  'same',
  'mismatch',
  'inaccessible',
  'obsolete',
  'account changed',
] as const)(
  'withholds retained contents on return until the protected generation and account are current (%s)',
  async proof => {
    const os = appStateHarness();
    const db = { execute: jest.fn(), transaction: jest.fn() };
    bindCanonicalEvidenceOwner(() => db as unknown as SqlDatabase);
    const originalGeneration = 'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc';
    let finish: ((result: string | null) => void) | undefined;
    const generation = jest.fn(async () => originalGeneration as string | null);
    const native = installOverviewNativeSceneFixture({
      encounterProtectedDataGeneration: generation,
    });
    const selectedAi = jest.fn(async () => {
      throw Error('No model work');
    });
    let source: PersonalSourceLease | undefined;
    const f = setup(
      createOwnedHealthPatternRoute({
        selectedAi,
        consent: { authorize: async () => 'authorized' },
      }),
      lease => {
        source = lease;
        return true;
      },
    );
    try {
      await render(f.ui);
      await screen.findByTestId('health-pattern-other-questions');
      const oldQuestion = question();
      const stalePress = oldQuestion.props.onPress;
      await fireEvent.press(oldQuestion);
      await waitFor(() => expect(answer()).toBeVisible());
      await fireEvent.press(screen.getByTestId('health-pattern-source-0'));
      expect(source?.current()).toBe(true);
      await act(async () => os.set('background'));
      expect(answer()).toBeVisible();
      expect(source?.signal.aborted).toBe(true);
      generation.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = resolve;
          }),
      );
      await act(async () => os.set('active'));
      expect(finish).toBeDefined();
      expect(answer()).toBeNull();
      expect(screen.queryByTestId('health-pattern-question-0')).toBeNull();
      expect(screen.queryByTestId('health-pattern-other-questions')).toBeNull();
      expect(screen.getByText(t('healthPatterns.preparing'))).toBeVisible();
      await act(async () => stalePress?.());
      expect(f.launch).toHaveBeenCalledTimes(1);
      if (proof === 'obsolete') {
        const previous = finish;
        generation.mockImplementationOnce(
          () =>
            new Promise(resolve => {
              finish = resolve;
            }),
        );
        await act(async () => os.set('inactive'));
        expect(answer()).toBeNull();
        await act(async () => {
          os.set('active');
          previous?.(null);
        });
        expect(answer()).toBeNull();
        expect(screen.getByText(t('healthPatterns.preparing'))).toBeVisible();
      }
      // A successful protection check must not revive a previous account's answer.
      if (proof === 'account changed') {
        await act(async () => notifyChatGPTAccountChanged());
        expect(answer()).toBeNull();
        expect(screen.getByText(t('healthPatterns.denied'))).toBeVisible();
      }
      const recovered = proof === 'same' || proof === 'obsolete';
      await act(async () =>
        finish?.(
          recovered || proof === 'account changed'
            ? originalGeneration
            : proof === 'inaccessible'
              ? null
              : 'a1b2c3d4-a1b2-a1b2-a1b2-ba0987654321',
        ),
      );
      if (recovered) {
        expect(answer()).toBeVisible();
        expect(question()).toBeEnabled();
        expect(source?.prepare?.()).toBeUndefined();
      } else {
        expect(answer()).toBeNull();
        expect(screen.queryByTestId('health-pattern-question-0')).toBeNull();
        expect(screen.getByText(t('healthPatterns.denied'))).toBeVisible();
      }
      expect(f.acquire).toHaveBeenCalledTimes(1);
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(selectedAi).not.toHaveBeenCalled();
      expect(db.execute).not.toHaveBeenCalled();
      expect(db.transaction).not.toHaveBeenCalled();
    } finally {
      bindCanonicalEvidenceOwner(() => undefined);
      native.restore();
      os.restore();
    }
  },
);
