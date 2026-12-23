import '../../../test-support/mocks/safeArea';
import { act, render, screen } from '@testing-library/react-native';
import {
  displayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { createHarness } from '../testSupport/retainedDietRootFixture';

jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('an opened Diet tab ignores a failing protection proof through every phase and lock', async () => {
  const f = await createHarness();
  const commits = monitorDisplayCommits(f.root('diet'));
  const view = await render(commits.tree);
  try {
    const card = `diet-meal-card-meal-${f.photo.id}`;
    const before = await screen.findByTestId(card);
    f.confirmAvailable.mockResolvedValue(false);
    const check = () => {
      expect(screen.getByTestId(card)).toBe(before);
      expect(screen.queryByRole('alert')).toBeNull();
    };
    commits.watch(check);
    for (const step of displayTransitions) {
      await act(async () => {
        if (step === 'lock' || step === 'unlock') f[step]();
        else f.phase(step);
      });
      check();
    }
    expect(commits.stop()).toBeGreaterThan(0);
    expect(f.days).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    f.close();
  }
});

test('a failed proof right after a data clear shows Retry and recovers on return by itself', async () => {
  const f = await createHarness();
  const view = await render(f.root('diet'));
  try {
    await screen.findByTestId('diet-meals');
    f.confirmAvailable.mockResolvedValueOnce(false);
    await act(async () => notifyLocalDataCleared());
    expect(await screen.findByRole('alert')).toBeVisible();
    expect(screen.queryByTestId('diet-screen')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(1);
    await act(async () => f.phase('inactive'));
    await act(async () => f.phase('active'));
    expect(await screen.findByTestId('diet-screen')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
    f.close();
  }
});
