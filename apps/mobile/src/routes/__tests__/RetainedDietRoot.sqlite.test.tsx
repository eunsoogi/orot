import {
  displayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { createHarness } from '../testSupport/retainedDietRootFixture';
import type { ComponentProps } from 'react';
import type { MealCard } from '../../diet/MealCard';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { chooseAddPhotoSource } from '../../diet/dietPrompts';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';

let mockMealPress = () => {};
jest.mock('../../diet/MealCard', () => {
  const original = jest.requireActual('../../diet/MealCard');
  return {
    ...original,
    MealCard(props: ComponentProps<typeof MealCard>) {
      mockMealPress = props.onOpen;
      return <original.MealCard {...props} />;
    },
  };
});
jest.mock('../AppConversationScene', () => ({ isAppAiRoute: () => false }));
jest.mock('../../storage/nativeProtectedData');
jest.mock('../../diet/dietPrompts', () => ({
  ...jest.requireActual('../../diet/dietPrompts'),
  chooseAddPhotoSource: jest.fn(async () => null),
}));
jest.mock('../../diet/mealPhotoNative', () => ({
  ...jest.requireActual('../../diet/mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

test('warm Diet tab keeps one day and photo result and blocks callbacks from a covered or retired render', async () => {
  jest.mocked(chooseAddPhotoSource).mockClear();
  const f = await createHarness();
  try {
    const view = await render(f.root('diet'));
    const card = `diet-meal-card-meal-${f.photo.id}`;
    expect(await screen.findByTestId(card)).toBeVisible();
    await waitFor(() => expect(f.files).toHaveBeenCalledWith([f.photo.id]));
    const initialPhotos = f.files.mock.calls.length;
    const staleAdd = screen.getByTestId('diet-add').props.onPress;
    const staleMeal = mockMealPress;
    const expectStaleIgnored = async () => {
      await act(async () => {
        staleAdd();
        staleMeal();
      });
      expect(chooseAddPhotoSource).not.toHaveBeenCalled();
      expect(f.session.getState().openMealId).toBeNull();
    };
    await view.rerender(f.root('settings'));
    expect(screen.queryByTestId(card)).toBeNull();
    await expectStaleIgnored();
    await view.rerender(f.root('diet'));
    expect(screen.getByTestId(card)).toBeVisible();
    expect(screen.queryByTestId('diet-loading')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(1);
    expect(f.files).toHaveBeenCalledTimes(initialPhotos);
    await expectStaleIgnored();
    await fireEvent.press(screen.getByTestId(card));
    expect(f.session.getState().openMealId).toBe(`meal-${f.photo.id}`);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('hidden revisions defer reads and only a real clear retires the admitted day', async () => {
  const f = await createHarness();
  try {
    const view = await render(f.root('diet'));
    await screen.findByTestId('diet-meals');
    await waitFor(() => expect(f.files).toHaveBeenCalledWith([f.photo.id]));
    const initialPhotos = f.files.mock.calls.length;
    await view.rerender(f.root('settings'));
    await act(async () => f.session.changed({ date: '2026-12-08' }));
    expect(f.days).toHaveBeenCalledTimes(1);
    expect(f.files).toHaveBeenCalledTimes(initialPhotos);
    await view.rerender(f.root('diet'));
    await screen.findByTestId('diet-empty');
    expect(f.days).toHaveBeenCalledTimes(2);
    const empty = screen.getByTestId('diet-empty');
    await act(async () => f.lock());
    expect(screen.getByTestId('diet-empty')).toBe(empty);
    await view.rerender(f.root('settings'));
    await view.rerender(f.root('diet'));
    expect(screen.getByTestId('diet-empty')).toBe(empty);
    expect(f.days).toHaveBeenCalledTimes(2);
    await act(async () => f.unlock());
    await screen.findByTestId('diet-empty');
    expect(f.days).toHaveBeenCalledTimes(2);
    await view.rerender(f.root('settings'));
    await act(async () => notifyLocalDataCleared());
    expect(
      screen.queryByTestId('diet-screen', { includeHiddenElements: true }),
    ).toBeNull();
    await view.rerender(f.root('diet'));
    await screen.findByTestId('diet-empty');
    expect(f.days).toHaveBeenCalledTimes(3);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('missing native witness keeps visible-only behavior without re-enabling old handlers', async () => {
  const f = await createHarness();
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue(null);
  try {
    f.phase('unknown');
    const view = await render(f.root('diet'));
    expect(f.days).not.toHaveBeenCalled();
    expect(screen.queryByTestId('diet-screen')).toBeNull();
    await act(async () => f.phase('active'));
    await screen.findByTestId('diet-meals');
    const old = mockMealPress;
    await view.rerender(f.root('settings'));
    expect(
      screen.queryByTestId('diet-screen', { includeHiddenElements: true }),
    ).toBeNull();
    await view.rerender(f.root('diet'));
    await screen.findByTestId('diet-meals');
    await act(async () => old());
    expect(f.session.getState().openMealId).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(2);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('late proof from before a native lock cannot mount a protected Diet read', async () => {
  const f = await createHarness();
  try {
    const proof = Promise.withResolvers<boolean>();
    f.confirmAvailable.mockReturnValueOnce(proof.promise);
    const view = await render(f.root('diet'));
    await act(async () => f.lock());
    await act(async () => proof.resolve(true));
    expect(f.days).not.toHaveBeenCalled();
    expect(screen.queryByTestId('diet-screen')).toBeNull();
    await act(async () => f.unlock());
    await screen.findByTestId('diet-meals');
    expect(f.days).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('a held day settling behind another tab does not dispatch its new thumbnails until return', async () => {
  const f = await createHarness();
  try {
    const load = f.days.getMockImplementation()!;
    const held = Promise.withResolvers<void>();
    f.days.mockImplementationOnce(async (...args) => {
      await held.promise;
      return load(...args);
    });
    const view = await render(f.root('diet'));
    await waitFor(() => expect(f.days).toHaveBeenCalledTimes(1));
    await view.rerender(f.root('settings'));
    const prior = f.files.mock.calls.length;
    await act(async () => held.resolve());
    expect(f.files).toHaveBeenCalledTimes(prior);
    await view.rerender(f.root('diet'));
    await screen.findByTestId('diet-meals');
    await waitFor(() => expect(f.files).toHaveBeenCalledWith([f.photo.id]));
    expect(f.days).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('a present bridge without positive proof shows Retry and dispatches no protected reads', async () => {
  const f = await createHarness();
  try {
    // The real witness maps an unknown native value to a false confirmation.
    f.confirmAvailable.mockResolvedValueOnce(false);
    const view = await render(f.root('diet'));
    expect(await screen.findByText('다시 시도')).toBeVisible();
    expect(
      screen.queryByTestId('diet-screen', { includeHiddenElements: true }),
    ).toBeNull();
    expect(f.days).not.toHaveBeenCalled();
    expect(f.files).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('다시 시도'));
    expect(await screen.findByTestId('diet-meals')).toBeVisible();
    expect(f.days).toHaveBeenCalledTimes(1);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('every phase preserves the settled Diet viewport while retiring old actions', async () => {
  const f = await createHarness();
  try {
    const commits = monitorDisplayCommits(f.root('diet'));
    const view = await render(commits.tree);
    const card = `diet-meal-card-meal-${f.photo.id}`;
    const before = await screen.findByTestId(card);
    await waitFor(() => expect(f.files).toHaveBeenCalledWith([f.photo.id]));
    const photoCalls = f.files.mock.calls.length;
    const old = mockMealPress;
    const initialChecks = f.confirmAvailable.mock.calls.length;
    const check = () => {
      expect(screen.getByTestId(card)).toBe(before);
      expect(before).toBeVisible();
      expect(screen.getByTestId('diet-add')).toBeEnabled();
      expect(screen.queryByTestId('diet-loading')).toBeNull();
      expect(screen.queryByText('다시 시도')).toBeNull();
    };
    commits.watch(check);
    for (const step of displayTransitions) {
      await act(async () => {
        if (step === 'lock' || step === 'unlock') f[step]();
        else f.phase(step);
      });
      check();
      if (step === 'lock') await act(async () => mockMealPress());
    }
    expect(commits.stop()).toBeGreaterThan(0);
    expect(f.confirmAvailable).toHaveBeenCalledTimes(initialChecks);
    expect(f.days).toHaveBeenCalledTimes(1);
    expect(f.files).toHaveBeenCalledTimes(photoCalls);
    await act(async () => old());
    expect(f.session.getState().openMealId).toBeNull();
    await fireEvent.press(screen.getByTestId(card));
    expect(f.session.getState().openMealId).toBe(`meal-${f.photo.id}`);
    await view.unmount();
  } finally {
    f.close();
  }
});
