import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { chooseAddPhotoSource } from '../dietPrompts';
import {
  mealPhotoNative,
  type MealPhotoImportResult,
} from '../mealPhotoNative';
import { dietScreenFixture } from '../testSupport/dietScreenSupport';
import { storedResult } from '../testSupport/dietTestSupport';
import { useDietHomeAdd } from '../useDietHomeAdd';

jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: () => null,
}));
jest.mock('../dietPrompts', () => ({
  ...jest.requireActual('../dietPrompts'),
  chooseAddPhotoSource: jest.fn(async () => 'album'),
}));
jest.mock('../mealPhotoNative', () => ({
  ...jest.requireActual('../mealPhotoNative'),
  mealPhotoNative: jest.fn(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

async function harness() {
  const f = await dietScreenFixture();
  const phaseBefore = AppState.currentState;
  const listeners = new Set<(status: AppStateStatus) => void>();
  const phases = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, callback) => {
      listeners.add(callback);
      return {
        remove: () => {
          listeners.delete(callback);
        },
      };
    });
  AppState.currentState = 'active';
  const phase = (next: AppStateStatus) => {
    AppState.currentState = next;
    for (const listener of listeners) listener(next);
  };
  let current = true;
  jest.mocked(chooseAddPhotoSource).mockClear();
  jest.mocked(mealPhotoNative).mockReturnValue(f.native);
  const save = jest.spyOn(f.repository, 'saveDrafts');
  const renderAction = () =>
    renderHook(() =>
      useDietHomeAdd({
        actions: f.actions,
        actionCurrent: () => current && AppState.currentState === 'active',
        repository: f.repository,
        session: f.session,
        setNotice: jest.fn(),
      }),
    );
  return {
    ...f,
    phase,
    save,
    renderAction,
    retire: () => {
      current = false;
    },
    finish() {
      AppState.currentState = phaseBefore;
      phases.mockRestore();
      f.close();
    },
  };
}

test('revoked route authority after held recovery prevents any picker or prompt', async () => {
  const f = await harness();
  const recovery = deferred<void>();
  jest
    .mocked(f.native.reconcilePhotoFiles)
    .mockReturnValueOnce(recovery.promise);
  try {
    const action = await f.renderAction();
    await act(async () => {
      void action.result.current.startAdd();
    });
    await waitFor(() =>
      expect(f.native.reconcilePhotoFiles).toHaveBeenCalledTimes(1),
    );
    f.retire();
    await act(async () => recovery.resolve());
    await waitFor(() => expect(action.result.current.busy).toBe(false));
    expect(f.native.cameraStatus).not.toHaveBeenCalled();
    expect(chooseAddPhotoSource).not.toHaveBeenCalled();
    expect(f.native.pickPhotos).not.toHaveBeenCalled();
    await action.unmount();
  } finally {
    f.finish();
  }
});

test('late picker result after an owner retires cleans its own unowned file without save or navigation', async () => {
  const f = await harness();
  const picker = deferred<MealPhotoImportResult[]>();
  jest.mocked(f.native.pickPhotos).mockReturnValueOnce(picker.promise);
  try {
    const action = await f.renderAction();
    await act(async () => {
      void action.result.current.startAdd();
    });
    await waitFor(() => expect(f.native.pickPhotos).toHaveBeenCalledTimes(1));
    const photo = storedResult('a');
    f.store(photo.id);
    f.retire();
    await act(async () => picker.resolve([photo]));
    await waitFor(() => expect(action.result.current.busy).toBe(false));
    expect(f.save).not.toHaveBeenCalled();
    expect(f.native.discardPhotos).toHaveBeenCalledWith([photo.id]);
    expect(f.actions.push).not.toHaveBeenCalled();
    await action.unmount();
  } finally {
    f.finish();
  }
});

test('current picker can settle during transient inactive and finish once after active', async () => {
  const f = await harness();
  const picker = deferred<MealPhotoImportResult[]>();
  jest.mocked(f.native.pickPhotos).mockReturnValueOnce(picker.promise);
  try {
    const action = await f.renderAction();
    await act(async () => {
      void action.result.current.startAdd();
    });
    await waitFor(() => expect(f.native.pickPhotos).toHaveBeenCalledTimes(1));
    const photo = storedResult('a');
    f.store(photo.id);
    await act(async () => {
      f.phase('inactive');
      picker.resolve([photo]);
    });
    expect(f.save).not.toHaveBeenCalled();
    await act(async () => f.phase('active'));
    await waitFor(() => expect(f.actions.push).toHaveBeenCalledTimes(1));
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.actions.push).toHaveBeenCalledWith('diet-meal');
    await action.unmount();
  } finally {
    f.finish();
  }
});
