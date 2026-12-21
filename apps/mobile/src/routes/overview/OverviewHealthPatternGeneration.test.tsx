import { syntheticHealthPatternTools } from '../../aiFeatures/integration/testSupport/healthPatternToolsFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  captureEnabledButton,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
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
  'inactive',
  'background',
  'lock',
  'lock only',
  'account changed',
] as const)(
  'keeps settled results during %s and rechecks only on a new gesture',
  async proof => {
    const os = appStateHarness();
    const db = { execute: jest.fn(), transaction: jest.fn() };
    bindCanonicalEvidenceOwner(() => db as unknown as SqlDatabase);
    const originalGeneration = 'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc';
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
        tools: syntheticHealthPatternTools(),
      }),
      lease => {
        source = lease;
        return true;
      },
    );
    try {
      const commits = monitorDisplayCommits(f.ui);
      await render(commits.tree);
      await screen.findByTestId('health-pattern-other-questions');
      const oldQuestion = question();
      const stalePress = oldQuestion.props.onPress;
      await fireEvent.press(oldQuestion);
      await waitFor(() => expect(answer()).toBeVisible());
      await fireEvent.press(screen.getByTestId('health-pattern-source-0'));
      expect(source?.current()).toBe(true);
      const checks = generation.mock.calls.length;
      const result = answer();
      const checkQuestion = captureEnabledButton(question);
      const expectSame = () => {
        expect(source?.current()).toBe(true);
        expect(answer()).toBe(result);
        expect(result).toBeVisible();
        expect(question()).toBe(oldQuestion);
        checkQuestion();
        expect(screen.queryByText(t('healthPatterns.preparing'))).toBeNull();
        expect(generation).toHaveBeenCalledTimes(checks);
      };
      commits.watch(expectSame);
      if (proof !== 'lock only') {
        await act(async () => os.set('inactive'));
        expectSame();
      }
      if (proof !== 'inactive' && proof !== 'lock only') {
        await act(async () => os.set('background'));
        expectSame();
      }
      if (proof === 'lock' || proof === 'lock only') {
        await act(async () => native.lock());
        expectSame();
        await act(async () => native.unlock());
        expectSame();
      }
      if (proof === 'account changed') {
        commits.stop();
        await act(async () => notifyChatGPTAccountChanged());
        expect(answer()).toBeNull();
        expect(source?.current()).toBe(false);
      }
      if (proof !== 'lock only') await act(async () => os.set('active'));
      if (proof !== 'account changed') {
        expectSame();
        expect(commits.stop()).toBeGreaterThan(0);
      } else expect(answer()).toBeNull();
      await act(async () => stalePress?.());
      expect(f.launch).toHaveBeenCalledTimes(1);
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

test.each(['inactive', 'background', 'lock'] as const)(
  'only the interrupted first Pattern admission resumes after %s',
  async edge => {
    const os = appStateHarness();
    const db = { execute: jest.fn(), transaction: jest.fn() };
    bindCanonicalEvidenceOwner(() => db as unknown as SqlDatabase);
    const first = Promise.withResolvers<string | null>();
    const sample = jest
      .fn(
        async (): Promise<string | null> =>
          'a1b2c3d4-a1b2-a1b2-a1b2-123456789abc',
      )
      .mockReturnValueOnce(first.promise);
    const native = installOverviewNativeSceneFixture({
      encounterProtectedDataGeneration: sample,
    });
    const selectedAi = jest.fn(async () => {
      throw Error('No model work');
    });
    const f = setup(
      createOwnedHealthPatternRoute({
        selectedAi,
        consent: { authorize: async () => 'authorized' },
        tools: syntheticHealthPatternTools(),
      }),
    );
    try {
      const view = await render(f.ui);
      expect(sample).toHaveBeenCalledTimes(1);
      const old = f.acquire.mock.calls[0]![0];
      const pending = screen.getByText(t('healthPatterns.preparing'));
      await act(async () => (edge === 'lock' ? native.lock() : os.set(edge)));
      expect(screen.queryByText(t('healthPatterns.denied'))).toBeNull();
      expect(pending).toBeVisible();
      expect(f.read).not.toHaveBeenCalled();
      expect(f.acquire).toHaveBeenCalledTimes(1);
      await act(async () =>
        edge === 'lock' ? native.unlock() : os.set('active'),
      );
      expect(f.acquire).toHaveBeenCalledTimes(2);
      expect(old.signal.aborted).toBe(true);
      expect(
        await screen.findByTestId('health-pattern-question-0'),
      ).toBeEnabled();
      await act(async () => {
        first.resolve(null);
        old.retire();
      });
      expect(question()).toBeVisible();
      expect(f.read).toHaveBeenCalledTimes(1);
      expect(f.launch).not.toHaveBeenCalled();
      expect(selectedAi).not.toHaveBeenCalled();
      expect(db.execute).not.toHaveBeenCalled();
      await view.unmount();
    } finally {
      native.restore();
      bindCanonicalEvidenceOwner(() => undefined);
      os.restore();
    }
  },
);
