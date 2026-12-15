import { act, renderHook } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import { AppState } from 'react-native';
import { installOverviewNativeSceneFixture } from '../overview/testSupport/overviewNativeSceneFixture';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { RecentMaterialRow } from '../../generatedReports/catalog';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { useRecentSavedMaterial } from '../useRecentSavedMaterial';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
const row: RecentMaterialRow = {
  key: 'memory:synthetic',
  id: 'manual-history:synthetic',
  origin: 'memory',
  createdAt: '2026-11-22T10:00:00.000Z',
};

test('lock and unlock notifications keep the settled page with no reread or witness', async () => {
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  let emit: ((event: ConversationExecutionEvent) => void) | undefined;
  const available = jest.fn(async () => true);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    protectedDataAvailable: available,
    subscribe(listener) {
      emit = listener;
      return () => {
        emit = undefined;
      };
    },
    currentPhase: () => 'active',
    begin: jest.fn(),
    end: jest.fn(),
    isActive: jest.fn(),
  });
  const list = jest.fn(async () => [row]);
  const view = await renderHook(() =>
    useRecentSavedMaterial(true, undefined, list),
  );
  const protection = (value: boolean) =>
    act(async () => {
      available.mockResolvedValue(value);
      emit?.({ kind: 'protectedData', available: value });
    });
  try {
    const page = view.result.current.rows;
    expect(page).toEqual([row]);
    await protection(false);
    expect(view.result.current.rows).toBe(page);
    expect(view.result.current.state).toBe('ready');
    await protection(true);
    expect(view.result.current.rows).toBe(page);
    expect(list).toHaveBeenCalledTimes(1);
    expect(available).not.toHaveBeenCalled();
    // A committed deletion is a real data change and rereads.
    await act(async () => notifyLocalSourceDeleted());
    expect(view.result.current.state).toBe('ready');
    expect(view.result.current.rows).toEqual([row]);
    expect(list).toHaveBeenCalledTimes(2);
  } finally {
    await view.unmount();
    AppState.currentState = previous;
  }
});

test.each(['default', 'retained', 'metadata'] as const)(
  'a %s Records page retains its rows and only resumes the interrupted next cursor',
  async mode => {
    const native = installOverviewNativeSceneFixture({
      protectedDataAvailable: jest.fn(),
    });
    const app = captureDisplayTransitions();
    const late = Promise.withResolvers<readonly RecentMaterialRow[]>();
    const older = {
      ...row,
      key: 'memory:older',
      createdAt: '2026-11-21T10:00:00.000Z',
    };
    const list = jest
      .fn()
      .mockResolvedValueOnce([row])
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce([older])
      .mockResolvedValue([]);
    const view = await renderHook(() =>
      useRecentSavedMaterial<RecentMaterialRow>(
        true,
        undefined,
        list,
        mode !== 'default',
        true,
        undefined,
        undefined,
        false,
        undefined,
        undefined,
        mode === 'metadata',
      ),
    );
    try {
      const page = view.result.current.rows;
      expect(page).toEqual([row]);
      await exerciseDisplayTransitions(app, () => {
        expect(view.result.current.rows).toBe(page);
        expect(view.result.current.state).toBe('ready');
        expect(list).toHaveBeenCalledTimes(1);
      });
      let held: Promise<boolean> | undefined;
      await act(async () => {
        held = view.result.current.loadMore();
      });
      expect(list).toHaveBeenCalledTimes(2);
      await act(async () => app.move('inactive'));
      await act(async () => app.lock());
      await act(async () => app.move('active'));
      expect(view.result.current.rows).toBe(page);
      expect(list).toHaveBeenCalledTimes(2);
      await act(async () => app.unlock());
      expect(view.result.current.rows).toEqual([row, older]);
      expect(list).toHaveBeenCalledTimes(3);
      expect(list.mock.calls[2]?.[0]).toEqual(list.mock.calls[1]?.[0]);
      await act(async () => {
        late.resolve([row]);
        await held;
      });
      expect(view.result.current.rows).toEqual([row, older]);
      await act(async () => app.move('background'));
      await act(async () => notifyLocalSourceDeleted());
      expect(view.result.current.rows).toEqual([]);
      await act(async () => app.move('active'));
      expect(list).toHaveBeenCalledTimes(4);
    } finally {
      late.resolve([]);
      await view.unmount();
      app.restore();
      native.restore();
    }
  },
);
