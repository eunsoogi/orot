import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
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

test('a repeated availability signal keeps a settled page and only unlocks a refused reader', async () => {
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
    const probes = available.mock.calls.length;
    await protection(true);
    expect(view.result.current.rows).toBe(page);
    expect(view.result.current.state).toBe('ready');
    expect(available).toHaveBeenCalledTimes(probes);
    expect(list).toHaveBeenCalledTimes(1);
    await protection(false);
    expect(view.result.current.rows).toEqual([]);
    expect(view.result.current.state).toBe('refused');
    // A committed deletion can re-admit the rest of the page before the
    // native availability notification arrives.
    available.mockResolvedValue(true);
    await act(async () => notifyLocalSourceDeleted());
    expect(view.result.current.state).toBe('ready');
    expect(view.result.current.rows).toEqual([row]);
    expect(list).toHaveBeenCalledTimes(2);
    const recovered = view.result.current.rows;
    await protection(true);
    expect(list).toHaveBeenCalledTimes(2);
    expect(view.result.current.rows).toBe(recovered);
    await protection(false);
    await protection(true);
    expect(view.result.current.rows).toEqual([row]);
    expect(list).toHaveBeenCalledTimes(3);
  } finally {
    await view.unmount();
    AppState.currentState = previous;
  }
});
