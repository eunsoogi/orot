import { createDirectPhotoDraftOwner } from '../directPhotoDraftOwner';
import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { RecentMediaRow } from '../../routes/recentSourceReader';
import type { ConversationSessions } from '../conversationSessions';
import { useConversationRecordingAttachment } from '../useConversationRecordingAttachment';

const mockRead = jest.fn<Promise<readonly RecentMediaRow[]>, []>();
const mockProtected = jest.fn<Promise<boolean>, []>();
jest.mock('../recordingTranscriptPin', () =>
  require('../testSupport/recordingPinFixture'),
);
jest.mock('../../routes/recentSourceReader', () => ({
  loadRecentSourceMaterial: () => mockRead(),
}));
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: () => ({
    bridgeAvailable: true,
    protectedDataAvailable: mockProtected,
    subscribe: () => () => {},
  }),
}));
jest.mock('../ConversationSessionsContext', () => ({
  useRootConversationVisibilitySubscription: () => undefined,
}));
jest.mock('../useConversationEntryIntent', () => ({
  conversationEntryForSession: () => undefined,
}));

function recording(id: string): RecentMediaRow {
  return {
    kind: 'audio_recording',
    id,
    key: id,
    title: 'Fixture ' + id,
    createdAt: '2026-02-01T00:00:00.000Z',
  };
}

function heldPermission() {
  let settle!: (value: boolean) => void;
  const promise = new Promise<boolean>(resolve => {
    settle = resolve;
  });
  return { promise, settle };
}

test.each([
  { stale: true, current: true },
  { stale: false, current: true },
  { stale: true, current: false },
])(
  'only the newest recording tap can stage or close the picker: %o',
  async ({ stale, current }) => {
    const prior = AppState.currentState;
    AppState.currentState = 'active';
    const first = recording('first');
    const second = recording('second');
    mockRead.mockResolvedValue([first, second]);
    mockProtected.mockReset().mockResolvedValue(true);
    const store = {
      continuous: false,
      getSnapshot: () => ({
        activeId: 1,
        sessions: [{ id: 1, draft: '', busy: false }],
      }),
      subscribe: () => () => {},
      directPhotoDrafts: createDirectPhotoDraftOwner(() => 1),
      photoDrafts: {
        get: () => ({ status: 'empty' }),
        subscribe: () => () => {},
      },
      send: jest.fn(),
    } as unknown as ConversationSessions;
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
      await act(async () => view.result.current.openPicker());
      expect(view.result.current.page.rows).toEqual([first, second]);
      const olderRead = heldPermission();
      const newerRead = heldPermission();
      mockProtected
        .mockReturnValueOnce(olderRead.promise)
        .mockReturnValueOnce(newerRead.promise);
      let older!: Promise<void>;
      let newer!: Promise<void>;
      await act(async () => {
        older = view.result.current.pick(first);
        newer = view.result.current.pick(second);
      });
      await act(async () => {
        olderRead.settle(stale);
        await older;
      });
      expect(view.result.current.open).toBe(true);
      expect(view.result.current.selected).toBeNull();
      await act(async () => {
        newerRead.settle(current);
        await newer;
      });
      expect(view.result.current.open).toBe(false);
      expect(view.result.current.selected).toBe(current ? second : null);
      if (!current) {
        await act(async () => view.result.current.openPicker());
        await act(async () => view.result.current.pick(second));
        expect(view.result.current.selected).toBe(second);
      }
      expect(store.send).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
      AppState.currentState = prior;
    }
  },
);
