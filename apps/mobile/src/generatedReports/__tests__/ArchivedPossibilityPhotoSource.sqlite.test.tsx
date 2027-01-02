import '../../../test-support/mocks/unlockedDevice';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { ConversationPhotosUsed } from '../../diseaseHypotheses/ConversationPhotosUsed';
import * as files from '../../ragConversation/conversationStoredPhotoNativeModule';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  openPossibilityPhotoReport,
  possibilityPhotoSources,
  savePossibilityPhotoReport,
} from '../testSupport/savedPossibilityPhotoReport';

jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../storage/secureConversationArchiveDatabase', () => ({
  openLocalConversationArchiveDatabase: jest.fn(),
}));
const jpeg = syntheticDirectJPEG.replace('DAAoH', 'DAAsH');
const button = 'disease-conversation-photo-open-0';
const image = 'ai-feature-source-conversation-photo';
test.each(['records', 'overview'] as const)(
  'reopens a committed %s possibility photo through its actual owner and shared source view',
  async origin => {
    const f = await setup();
    const database = guardedNativeDatabase(f.db);
    let owned = true;
    let unlocked = true;
    const current = () => owned;
    const signal = new AbortController();
    jest
      .mocked(openLocalConversationArchiveDatabase)
      .mockResolvedValue(database);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(db => owned && db === database);
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      confirmAvailable: async () => unlocked,
      readAvailability: async () => unlocked,
      subscribeToLoss: () => () => {},
    });
    const read = jest.fn(async () => [syntheticDirectJPEG, jpeg]);
    const native = jest
      .spyOn(files, 'optionalConversationStoredPhotoModule')
      .mockReturnValue({ read, save: jest.fn(), reconcile: jest.fn() });
    try {
      await f.save('legacy', { entryIntent: 'possibilities' });
      await savePossibilityPhotoReport(f, origin);
      const select = (id: string) =>
        openPossibilityPhotoReport(
          database,
          origin,
          signal.signal,
          current,
          id,
        );
      expect(
        (await select('legacy'))?.archivedPossibilityPhotos,
      ).toBeUndefined();
      const original = await select('selected-report');
      const display = original?.archivedPossibilityPhotos;
      if (!display) throw new Error('Missing protected source display');
      unlocked = false;
      expect((await display.open(0, signal.signal)).status).toBe('unavailable');
      expect(read).not.toHaveBeenCalled();
      unlocked = true;

      const view = await render(<ConversationPhotosUsed archived={display} />);
      try {
        await fireEvent.press(await screen.findByTestId(button));
        const rendered = await screen.findByTestId(image);
        expect(rendered.props.source).toEqual({
          uri: 'data:image/jpeg;base64,' + jpeg,
        });
        expect(rendered.props.accessibilityLabel).toBe(
          possibilityPhotoSources.photos[0]!.label,
        );
        expect(StyleSheet.flatten(rendered.props.style)).toMatchObject({
          width: '100%',
        });
        expect(read).toHaveBeenCalledTimes(1);
        unlocked = false;
        await view.rerender(<ConversationPhotosUsed archived={display} />);
        expect(screen.getByTestId(image)).toBeVisible();
        expect(read).toHaveBeenCalledTimes(1);
        unlocked = true;
        await act(async () => {
          const storage = createConversationArtifactStorage(database, current);
          const version = await storage.activeSessionVersion('selected');
          if (version === null)
            throw new Error('Missing synthetic source owner');
          await storage.removeOwnedSession('selected', version);
        });
        expect(screen.queryByTestId(image)).toBeNull();
        expect((await display.open(0, signal.signal)).status).toBe('missing');
        owned = false;
        expect((await display.open(0, signal.signal)).status).toBe(
          'unavailable',
        );
      } finally {
        await view.unmount();
      }
    } finally {
      signal.abort();
      native.mockRestore();
      f.close();
    }
  },
);
