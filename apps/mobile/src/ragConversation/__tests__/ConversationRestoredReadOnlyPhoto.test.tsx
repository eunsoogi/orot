import { act, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { ConversationReadOnlyRoute } from '../../aiFeatures/integration/ConversationReadOnlyRoute';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import * as nativeProtection from '../../storage/nativeProtectedData';
import * as storedPhotos from '../conversationStoredPhotos';
import * as sessions from '../ConversationSessionsContext';
import type { ConversationExecutionEvent } from '../conversationExecutionLease';
import { conversationExecutionNative } from '../conversationExecutionNative';
import { directPhotoComposerFixture } from '../testSupport/directPhotoComposerFixture';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test('mounted saved History keeps a captionless photo across lock and foreground without rereading', async () => {
  const saved = 'photo-reply:' + 'a'.repeat(32);
  const legacy = 'photo-reply:' + 'b'.repeat(32);
  const f = await directPhotoComposerFixture({
    async seed(storage) {
      for (const [id, authoredCaption] of [
        [saved, ''],
        [legacy, 'Attachment without stored media'],
      ]) {
        await storage.writeDirectPhotoReply(
          'selected',
          0,
          {
            id,
            authoredCaption,
            createdAt: '2026-10-05T00:00:00.000Z',
            text: 'Synthetic photo reply',
          },
          () => true,
        );
      }
    },
  });
  const losses = new Set<() => void>();
  const events = new Set<(event: ConversationExecutionEvent) => void>();
  const send = (event: ConversationExecutionEvent) =>
    events.forEach(fn => fn(event));
  let available = true;
  let holdNext = false;
  let release: ((images: string[]) => void) | undefined;
  let staleCurrent: (() => boolean) | undefined;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    begin: async () => true,
    isActive: async () => true,
    protectedDataAvailable: async () => available,
    end: () => {},
    subscribe(listener) {
      events.add(listener);
      return () => {
        events.delete(listener);
      };
    },
  });
  const motion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const createWitness = jest
    .spyOn(nativeProtection, 'createNativeProtectedDataWitness')
    .mockReturnValue({
      isForeground: () => true,
      readAvailability: async () => available,
      confirmAvailable: async () => available,
      subscribeToLoss(listener) {
        losses.add(listener);
        return () => {
          losses.delete(listener);
        };
      },
    });
  const read = jest
    .spyOn(storedPhotos, 'readStoredConversationPhoto')
    .mockImplementation(async (_lease, reply, current) => {
      if (reply !== saved || !current()) return;
      if (!holdNext) return [syntheticDirectJPEG];
      holdNext = false;
      staleCurrent = current;
      return new Promise<string[]>(resolve => {
        release = resolve;
      });
    });
  const useSessions = jest
    .spyOn(sessions, 'useConversationSessions')
    .mockReturnValue(f.store);
  try {
    await render(
      <ConversationReadOnlyRoute
        isEntryCurrent={() => true}
        navigationRouteKey="saved-conversation"
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        ownsConversationPresentation={() => true}
        services={{} as AiFeatureServices}
      />,
    );
    expect(
      await screen.findByTestId('conversation-sent-photo-image'),
    ).toHaveProp('source', {
      uri: 'data:image/jpeg;base64,' + syntheticDirectJPEG,
    });
    expect(screen.getAllByTestId('conversation-sent-photo-image')).toHaveLength(
      1,
    );
    expect(screen.getByText('Attachment without stored media')).toBeVisible();
    expect(read).toHaveBeenCalledWith(
      { id: 'selected', version: 0 },
      saved,
      expect.any(Function),
    );
    const calls = read.mock.calls.length;
    await act(async () => {
      available = false;
      losses.forEach(listener => listener());
      send({ kind: 'protectedData', available: false });
    });
    expect(screen.getByTestId('conversation-sent-photo-image')).toBeVisible();
    await act(async () => {
      available = true;
      send({ kind: 'protectedData', available: true });
      send({ kind: 'foreground' });
    });
    expect(screen.getByTestId('conversation-sent-photo-image')).toHaveProp(
      'source',
      { uri: 'data:image/jpeg;base64,' + syntheticDirectJPEG },
    );
    expect(screen.getByText('Attachment without stored media')).toBeVisible();
    // No app-side protection witness is created and nothing is reread.
    expect(read).toHaveBeenCalledTimes(calls);
    expect(createWitness).not.toHaveBeenCalled();
    expect(holdNext).toBe(false);
    expect(staleCurrent).toBeUndefined();
  } finally {
    release?.([]);
    jest.mocked(conversationExecutionNative).mockReset();
    useSessions.mockRestore();
    read.mockRestore();
    createWitness.mockRestore();
    motion.mockRestore();
    f.close();
  }
});
