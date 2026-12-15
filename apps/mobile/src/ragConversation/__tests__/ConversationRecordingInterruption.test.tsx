import { fixture, mockRead } from '../testSupport/recordingAttachmentFixture';
import * as pins from '../recordingTranscriptPin';
import { AppState, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { useConversationRecordingAttachment } from '../useConversationRecordingAttachment';
test('a deletion between reads retires an identical restored recording until a new tap', async () => {
  const { store, selected, send } = fixture();
  mockRead.mockResolvedValue([selected]);
  const view = await renderHook(() =>
    useConversationRecordingAttachment({
      store,
      id: 1,
      modelRevision: 4,
      routeKey: 'root',
      ordinary: true,
    }),
  );
  try {
    await act(async () => view.result.current.openPicker());
    await act(async () => view.result.current.pick(selected));
    expect(view.result.current.selected).toBe(selected);
    const restored = { ...selected };
    await act(async () => {
      notifyLocalSourceDeleted('local', new Set([selected.id]));
      mockRead.mockResolvedValue([restored]);
    });
    expect(view.result.current.selected).toBeNull();
    expect(mockRead).toHaveBeenCalledTimes(1);
    await act(async () => view.result.current.openPicker());
    await act(async () => view.result.current.pick(selected));
    expect(view.result.current.selected).toBeNull();
    await act(async () => view.result.current.pick(restored));
    expect(view.result.current.selected).toBe(restored);
    expect(send).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
  }
});

test.each([false, true])(
  'retires a pending transcript after inactive, resumed before resolution: %s',
  async resumed => {
    const listeners = new Set<(phase: AppStateStatus) => void>();
    const watch = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener) => {
        listeners.add(listener);
        return {
          remove: () => {
            listeners.delete(listener);
          },
        };
      });
    const transition = (phase: AppStateStatus) => {
      AppState.currentState = phase;
      listeners.forEach(listener => listener(phase));
    };
    const { store, selected, send } = fixture();
    const owner = store.directPhotoDrafts;
    owner.connect();
    mockRead.mockResolvedValue([selected]);
    const pin = await pins.pinRecordingTranscript(selected);
    if (!pin) throw new Error('Missing synthetic pin');
    const retire = jest.spyOn(pin, 'retire');
    let resolve!: () => void;
    const waiting = new Promise<void>(done => {
      resolve = done;
    });
    const pending = jest
      .spyOn(pins, 'pinRecordingTranscript')
      .mockImplementationOnce(async () => {
        await waiting;
        return pin;
      });
    const view = await renderHook(() =>
      useConversationRecordingAttachment({
        store,
        id: 1,
        modelRevision: 4,
        ordinary: true,
        routeKey: 'root',
      }),
    );
    try {
      const { result } = view;
      await act(async () => result.current.openPicker());
      let pick!: Promise<void>;
      await act(async () => {
        pick = result.current.pick(selected);
      });
      expect(pending).toHaveBeenCalledTimes(1);
      await act(async () => transition('inactive'));
      expect(owner.paused()).toBe(true);
      if (resumed) await act(async () => transition('active'));
      await act(async () => {
        resolve();
        await pick;
      });
      expect(retire).toHaveBeenCalledTimes(1);
      expect(result.current.selected).toBeNull();
      if (!resumed) await act(async () => transition('active'));
      expect(owner.paused()).toBe(false);
      expect(result.current.open).toBe(true);
      expect(result.current.page.rows).toEqual([selected]);
      expect(result.current.selected).toBeNull();
      await act(async () => result.current.pick(selected));
      expect(result.current.selected).toBe(selected);
      expect(send).not.toHaveBeenCalled();
    } finally {
      resolve();
      await view.unmount();
      owner.dispose();
      pending.mockRestore();
      watch.mockRestore();
    }
  },
);
