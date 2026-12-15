import '../../../test-support/mocks/conversationExecution';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { useConversationVisibility } from '../../aiFeatures/integration/useConversationVisibility';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { conversationExecutionNative } from '../conversationExecutionNative';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import {
  usePreviousConversationDisplay,
  type PreviousDisplayOwner,
  type ReadPreviousConversationDisplay,
} from '../usePreviousConversationDisplay';

const originalPhase = AppState.currentState;
afterEach(() => {
  AppState.currentState = originalPhase;
  jest.restoreAllMocks();
});

function prepare() {
  AppState.currentState = 'active';
  const move = installReportAppState();
  const listeners = new Set<(event: ConversationExecutionEvent) => void>();
  const emit = (event: ConversationExecutionEvent) =>
    listeners.forEach(listener => listener(event));
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () =>
      AppState.currentState === 'active' ? 'active' : 'background',
    protectedDataAvailable: async () => true,
    subscribe: listener => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as NonNullable<ReturnType<typeof conversationExecutionNative>>);
  const phase = async (value: AppStateStatus) => {
    await move(value);
    if (value !== 'active') await act(() => emit({ kind: 'phase' }));
  };
  let databaseCurrent = true;
  let version = 1;
  let removed = () => {};
  const beginWatch = jest.fn((retire: () => void) => {
    removed = retire;
    return { current: () => databaseCurrent, stop: () => {} };
  });
  const row = { question: 'Saved question', answer: 'Saved answer' };
  const result = {
    rows: [row],
    current: () => databaseCurrent,
    watch: beginWatch,
  };
  const read = jest
    .fn<
      ReturnType<ReadPreviousConversationDisplay>,
      Parameters<ReadPreviousConversationDisplay>
    >()
    .mockResolvedValue(result);
  const owner: PreviousDisplayOwner = {
    route: Object.assign(() => true, {
      route: { isCurrent: () => true, subscribe: () => () => {} },
    }),
    store: {
      savedReportLease: () => ({ id: 'picked', version }),
      getSnapshot: () =>
        ({ activeId: 42 }) as ReturnType<
          PreviousDisplayOwner['store']['getSnapshot']
        >,
      readPreviousDisplay: read,
    },
  };
  return {
    phase,
    emit,
    owner,
    read,
    result,
    replaceDatabase: () => {
      databaseCurrent = false;
      read.mockResolvedValue(undefined);
    },
    replaceVersion: () => {
      version += 1;
      read.mockResolvedValue(undefined);
    },
    remove: () => {
      read.mockResolvedValue(undefined);
      removed();
      notifyLocalSourceDeleted('local');
    },
  };
}

function useProductPreviousDisplay(owner: PreviousDisplayOwner) {
  const route = useConversationVisibility(
    owner.route,
    false,
    false,
    true,
    owner.route,
  );
  return usePreviousConversationDisplay(42, { ...owner, route }, true);
}

test('keeps the displayed rows on a lock notification without rereading', async () => {
  const f = prepare();
  const view = await renderHook(() => useProductPreviousDisplay(f.owner));
  await waitFor(() => expect(view.result.current).toHaveLength(2));
  const displayed = view.result.current;
  await act(() => f.emit({ kind: 'protectedData', available: false }));
  await f.phase('background');
  await f.phase('active');
  expect(view.result.current).toBe(displayed);
  expect(f.read).toHaveBeenCalledTimes(1);
});

test.each(['deletion', 'database', 'version'] as const)(
  'keeps only same-owner settled rows through normal return, then retires on %s',
  async kind => {
    const f = prepare();
    const view = await renderHook(() => useProductPreviousDisplay(f.owner));
    await waitFor(() => expect(view.result.current).toHaveLength(2));
    const displayed = view.result.current;
    await f.phase('background');
    await f.phase('active');
    expect(view.result.current).toBe(displayed);
    expect(f.read).toHaveBeenCalledTimes(1);

    if (kind === 'deletion') await act(() => f.remove());
    else {
      await f.phase('background');
      if (kind === 'database') f.replaceDatabase();
      else f.replaceVersion();
      await f.phase('active');
      await view.rerender(undefined);
    }
    expect(view.result.current).toHaveLength(0);
  },
);

test('a first read still pending across a return publishes once without rereading', async () => {
  const f = prepare();
  let finish!: (result: typeof f.result) => void;
  f.read
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(undefined);
  const view = await renderHook(() => useProductPreviousDisplay(f.owner));
  await waitFor(() => expect(f.read).toHaveBeenCalledTimes(1));
  await f.phase('background');
  await f.phase('active');
  await act(() => finish(f.result));
  expect(f.read).toHaveBeenCalledTimes(1);
  expect(view.result.current).toHaveLength(2);
});
