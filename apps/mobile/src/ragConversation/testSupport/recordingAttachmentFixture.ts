import { createDirectPhotoDraftOwner } from '../directPhotoDraftOwner';
import { AppState } from 'react-native';
import type { RecentMediaRow } from '../../routes/recentSourceReader';
import type { ConversationSender } from '../conversationSessionTypes';
import type { ConversationSessions } from '../conversationSessions';
import type { ConversationScreenProps } from '../ConversationScreenProps';

export const mockRead = jest.fn<Promise<readonly RecentMediaRow[]>, []>();
export const mockProtected = jest.fn<Promise<boolean>, []>();
export const mockRootListeners = new Set<(visible: boolean) => void>();
const mockSubscribe = (listener: (visible: boolean) => void) => {
  mockRootListeners.add(listener);
  return () => {
    mockRootListeners.delete(listener);
  };
};
jest.mock('../recordingTranscriptPin', () =>
  require('../testSupport/recordingPinFixture'),
);
jest.mock('../../routes/recentSourceReader', () => ({
  loadRecentSourceMaterial: (...args: []) => mockRead(...args),
}));
jest.mock('../conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').protectedExecutionMock(
    () => mockProtected,
    undefined,
    true,
  ),
);
jest.mock('../ConversationSessionsContext', () => ({
  useRootConversationVisibilitySubscription: () => mockSubscribe,
}));
jest.mock('../useConversationEntryIntent', () => ({
  conversationEntryForSession: () => undefined,
}));
jest.mock('../entryIntentSender', () => ({
  entryIntentSender: (_store: unknown, _id: number, send: unknown) => send,
}));
export function fixture() {
  const selected: RecentMediaRow = {
    kind: 'audio_recording',
    id: 'selected',
    key: 'selected',
    title: 'Synthetic recording',
    createdAt: '2026-02-01T00:00:00.000Z',
  };
  const shared = new Set<() => void>();
  const snapshot = {
    activeId: 1,
    sessions: [{ id: 1, draft: 'What was said?', busy: false }],
  };
  const send = jest.fn<Promise<unknown>, [number, ConversationSender]>();
  send.mockImplementation(async (_id, sender) =>
    sender('What was said?', [], new AbortController().signal),
  );
  const store = {
    continuous: false,
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      shared.add(listener);
      return () => {
        shared.delete(listener);
      };
    },
    directPhotoDrafts: createDirectPhotoDraftOwner(() => 1),
    photoDrafts: {
      get: () => ({ status: 'empty' }),
      subscribe: () => () => {},
    },
    send,
    refuseSend: jest.fn(),
  } as unknown as ConversationSessions;
  return { store, selected, send };
}
const oldState = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  mockRead.mockReset();
  mockProtected.mockReset().mockResolvedValue(true);
});
afterEach(() => {
  AppState.currentState = oldState;
});
export const onSend = () =>
  jest
    .fn<
      ReturnType<ConversationScreenProps['onSend']>,
      Parameters<ConversationScreenProps['onSend']>
    >()
    .mockResolvedValue({ status: 'no_evidence' });
