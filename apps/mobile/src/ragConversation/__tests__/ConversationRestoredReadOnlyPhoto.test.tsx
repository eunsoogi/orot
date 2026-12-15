import { act, render, screen } from '@testing-library/react-native';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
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

test.each([false, true])(
  'saved History waits for initial photo access and stays settled (initial lock %s)',
  async initiallyLocked => {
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
    const app = captureDisplayTransitions();
    const wake = new Set<() => void>();
    let available = !initiallyLocked;
    const confirmAvailable = jest.fn(async () => available);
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
        confirmAvailable,
        subscribeToLoss(listener, unlock) {
          if (unlock) wake.add(unlock);
          losses.add(listener);
          return () => {
            losses.delete(listener);
            if (unlock) wake.delete(unlock);
          };
        },
      });
    const read = jest
      .spyOn(storedPhotos, 'readStoredConversationPhoto')
      .mockImplementation(async (_lease, reply, current) => {
        if (reply !== saved || !current()) return;
        return [syntheticDirectJPEG];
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
      if (initiallyLocked) {
        expect(read).not.toHaveBeenCalled();
        expect(
          screen.queryByTestId('conversation-sent-photo-image'),
        ).toBeNull();
        await act(async () => {
          available = true;
          for (const unlock of [...wake]) unlock();
        });
      }
      const shown = await screen.findByTestId('conversation-sent-photo-image');
      expect(shown).toHaveProp('source', {
        uri: 'data:image/jpeg;base64,' + syntheticDirectJPEG,
      });
      expect(
        screen.getAllByTestId('conversation-sent-photo-image'),
      ).toHaveLength(1);
      expect(screen.getByText('Attachment without stored media')).toBeVisible();
      expect(read).toHaveBeenCalledWith(
        { id: 'selected', version: 0 },
        saved,
        expect.any(Function),
      );
      const calls = read.mock.calls.length;
      expect(losses.size).toBe(0);
      expect(wake.size).toBe(0);
      expect(confirmAvailable).toHaveBeenCalled();
      createWitness.mockClear();
      confirmAvailable.mockClear();
      await exerciseDisplayTransitions(app, () => {
        expect(screen.getByTestId('conversation-sent-photo-image')).toBe(shown);
        expect(read).toHaveBeenCalledTimes(calls);
      });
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
      // No new admission or read after the protected file was displayed.
      expect(read).toHaveBeenCalledTimes(calls);
      expect(createWitness).not.toHaveBeenCalled();
      expect(confirmAvailable).not.toHaveBeenCalled();
    } finally {
      app.restore();
      jest.mocked(conversationExecutionNative).mockReset();
      useSessions.mockRestore();
      read.mockRestore();
      createWitness.mockRestore();
      motion.mockRestore();
      f.close();
    }
  },
);
