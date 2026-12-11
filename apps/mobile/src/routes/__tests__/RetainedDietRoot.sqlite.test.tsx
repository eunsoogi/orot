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
    await view.rerender(f.root('settings'));
    expect(screen.queryByTestId(card)).toBeNull();
    await act(async () => {
      staleAdd();
      staleMeal();
    });
    expect(chooseAddPhotoSource).not.toHaveBeenCalled();
    expect(f.session.getState().openMealId).toBeNull();
    await view.rerender(f.root('diet'));
    expect(screen.getByTestId(card)).toBeVisible();
    expect(screen.queryByTestId('diet-loading')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(1);
    expect(f.files).toHaveBeenCalledTimes(initialPhotos);
    await act(async () => {
      staleAdd();
      staleMeal();
    });
    expect(chooseAddPhotoSource).not.toHaveBeenCalled();
    expect(f.session.getState().openMealId).toBeNull();
    await fireEvent.press(screen.getByTestId(card));
    expect(f.session.getState().openMealId).toBe(`meal-${f.photo.id}`);
    await view.unmount();
  } finally {
    f.close();
  }
});

test('hidden day revisions defer reads; lock and clear retire the old Diet snapshot', async () => {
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
    await act(async () => f.lock());
    expect(screen.queryByTestId('diet-screen')).toBeNull();
    await view.rerender(f.root('settings'));
    await view.rerender(f.root('diet'));
    expect(screen.queryByTestId('diet-screen')).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(2);
    await act(async () => f.unlock());
    await screen.findByTestId('diet-empty');
    expect(f.days).toHaveBeenCalledTimes(3);
    await view.rerender(f.root('settings'));
    await act(async () => notifyLocalDataCleared());
    expect(
      screen.queryByTestId('diet-screen', { includeHiddenElements: true }),
    ).toBeNull();
    await view.rerender(f.root('diet'));
    await screen.findByTestId('diet-empty');
    expect(f.days).toHaveBeenCalledTimes(4);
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
    let release = (_available: boolean) => {};
    f.confirmAvailable.mockReturnValueOnce(
      new Promise(resolve => {
        release = resolve;
      }),
    );
    const view = await render(f.root('diet'));
    await act(async () => f.lock());
    await act(async () => release(true));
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
    let release = () => {};
    const held = new Promise<void>(resolve => {
      release = resolve;
    });
    f.days.mockImplementationOnce(async (...args) => {
      await held;
      return load(...args);
    });
    const view = await render(f.root('diet'));
    await waitFor(() => expect(f.days).toHaveBeenCalledTimes(1));
    await view.rerender(f.root('settings'));
    const prior = f.files.mock.calls.length;
    await act(async () => release());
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

test('ordinary foreground return rechecks protection without replacing the settled Diet owner', async () => {
  const f = await createHarness();
  try {
    const view = await render(f.root('diet'));
    const card = `diet-meal-card-meal-${f.photo.id}`;
    await screen.findByTestId(card);
    await waitFor(() => expect(f.files).toHaveBeenCalledWith([f.photo.id]));
    const photoCalls = f.files.mock.calls.length;
    const old = mockMealPress;
    let prove = (_available: boolean) => {};
    f.confirmAvailable.mockReturnValueOnce(
      new Promise(resolve => {
        prove = resolve;
      }),
    );
    await act(async () => f.phase('background'));
    expect(screen.queryByTestId(card)).toBeNull();
    expect(
      screen.getByTestId(card, { includeHiddenElements: true }),
    ).not.toBeVisible();
    await act(async () => f.phase('active'));
    expect(screen.queryByTestId(card)).toBeNull();
    expect(f.days).toHaveBeenCalledTimes(1);
    expect(f.files).toHaveBeenCalledTimes(photoCalls);
    await act(async () => prove(true));
    expect(await screen.findByTestId(card)).toBeVisible();
    expect(f.confirmAvailable).toHaveBeenCalledTimes(2);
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
