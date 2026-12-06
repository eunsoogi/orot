import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import {
  possibilityCreateBlocked,
  possibilityCreateRecovery,
} from './useOverviewPossibilityGeneration';

function fixture(change: Partial<ConversationSession>, photo = 'empty') {
  const session = {
    id: 1,
    draft: '',
    messages: [],
    busy: false,
    ...change,
  } as unknown as ConversationSession;
  const store = {
    continuous: true,
    photoDrafts: { get: () => ({ status: photo }) },
    getSnapshot: () => ({ activeId: 1, sessions: [session] }),
    synchronizeModel: jest.fn(async () => {}),
    retryRestore: jest.fn(async () => {}),
    retrySave: jest.fn(async () => {}),
  } as unknown as ConversationSessions & {
    synchronizeModel: jest.Mock;
    retryRestore: jest.Mock;
    retrySave: jest.Mock;
  };
  return { session, store };
}

test.each([
  [{ modelSelectionFailed: true }, 'empty', 'model', 'synchronizeModel'],
  [{ leaseRefreshRequired: true }, 'empty', 'connection', 'synchronizeModel'],
  [
    { leaseRefreshRequired: true, restoreFailed: true },
    'empty',
    'connection',
    'synchronizeModel',
  ],
  [{ quarantined: true }, 'empty', 'connection', 'synchronizeModel'],
  [{ restoreFailed: true }, 'empty', 'restore', 'retryRestore'],
  [
    { restoreAfterRetry: true, unsavedCount: 1 },
    'empty',
    'unsaved',
    'retrySave',
  ],
  [{ busy: true }, 'empty', 'answering', undefined],
  [{ preparingSend: true }, 'empty', 'answering', undefined],
  [{ retryingSave: true }, 'empty', 'saving', undefined],
  [{ draft: 'synthetic' }, 'empty', undefined, undefined],
  [{}, 'ready', undefined, undefined],
  [{ modelSelectionPending: true }, 'empty', undefined, undefined],
  [
    { restoring: true, leaseRefreshRequired: true },
    'empty',
    undefined,
    undefined,
  ],
  [{}, 'empty', undefined, undefined],
] as const)(
  'a blocked request names its reason and only the conversation recovery: %j',
  async (change, photo, reason, action) => {
    const { session, store } = fixture(change, photo);
    expect(possibilityCreateBlocked(store, session)).toBe(reason);
    const recover = possibilityCreateRecovery(store, session, reason);
    expect(Boolean(recover)).toBe(action !== undefined);
    recover?.();
    for (const name of [
      'synchronizeModel',
      'retryRestore',
      'retrySave',
    ] as const)
      expect(store[name]).toHaveBeenCalledTimes(name === action ? 1 : 0);
  },
);
