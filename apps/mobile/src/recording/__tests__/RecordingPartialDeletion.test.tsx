import { act, render, screen } from '@testing-library/react-native';
import { recordingLibraryService } from '../recordingLibraryService';
import RecordingLibraryPanel from '../RecordingLibraryPanel';
import { RecordingPartialDeletionError } from '../recordingDeletionFailure';
import { savedSource } from '../recordingScreenSupport';
import {
  confirmNativeDeletion,
  mockNativeDeletionAlert,
  pressNativeDeletionButton,
  requestLibraryRowDeletion,
} from '../testSupport/nativeDeletionAlert';
import {
  SavedRecordingDeleteDockFixture,
  tapRecordingTrash,
} from '../testSupport/SavedRecordingDeleteDockFixture';

afterEach(() => {
  jest.restoreAllMocks();
});

test.each(['list', 'detail'])(
  '%s announces the retained recording and accepts a confirmed retry',
  async surface => {
    const alert = mockNativeDeletionAlert();
    const done = jest.fn();
    const remove = jest
      .fn()
      .mockRejectedValueOnce(new RecordingPartialDeletionError())
      .mockResolvedValueOnce({ audioCleanupPending: false });
    const request =
      surface === 'list'
        ? () => requestLibraryRowDeletion(savedSource.id)
        : tapRecordingTrash;
    if (surface === 'list') {
      await render(
        <RecordingLibraryPanel
          service={{ list: async () => [savedSource], deleteRecording: remove }}
          onSourceDeleted={done}
        />,
      );
    } else {
      jest
        .spyOn(recordingLibraryService, 'deleteRecordingFromDetail')
        .mockImplementation(remove);
      await render(
        <SavedRecordingDeleteDockFixture
          active
          routeOwner={{ isCurrent: () => true, subscribe: () => () => {} }}
          source={savedSource}
          onDeleted={done}
        />,
      );
    }
    await request();
    await act(async () => pressNativeDeletionButton(alert, 'cancel'));
    expect(remove).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    await request();
    await confirmNativeDeletion(alert);
    const notice = await screen.findByRole('alert');
    expect(notice).toBeVisible();
    expect(notice).toHaveTextContent(
      '연결된 기억은 삭제했지만 녹음은 남아 있어요. 이 녹음에서 ‘녹음 삭제’를 다시 선택한 뒤 ‘삭제’를 눌러 주세요.',
    );
    expect(done).not.toHaveBeenCalled();
    await request();
    await confirmNativeDeletion(alert);
    expect(remove.mock.calls.map(call => call[0])).toEqual([
      savedSource.id,
      savedSource.id,
    ]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  },
);
