import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { stopDeletionOf } from '../../storage/testSupport/stoppedDeletionRows';
import RecordingLibraryPanel from '../RecordingLibraryPanel';
import type { RecordingLibraryService } from '../recordingLibraryService';
import { savedSource } from '../recordingScreenSupport';
import {
  confirmNativeDeletion,
  mockNativeDeletionAlert,
  requestLibraryRowDeletion,
} from '../testSupport/nativeDeletionAlert';

const failed = t('recording.library.deleteError');
const sources = () => {
  const stopped = { ...savedSource, id: 'stopped', title: 'Stopped' };
  const other = { ...savedSource, id: 'other', title: 'Other' };
  return { stopped, other };
};
const libraryOf = (
  rows: readonly (typeof savedSource)[],
  deleteRecording: RecordingLibraryService['deleteRecording'] = jest.fn(),
) => {
  const listSummaries = jest.fn(async (_options?: object) =>
    rows.map(source => ({
      source,
      durationMs: 2000,
      transcriptReviewState: 'reviewed' as const,
    })),
  );
  return { list: async () => rows, listSummaries, deleteRecording };
};

test('the library names the failure on that recording and offers neither play nor share', async () => {
  const { stopped, other } = sources();
  await stopDeletionOf(stopped);
  const open = jest.fn();
  await render(
    <RecordingLibraryPanel
      service={libraryOf([stopped, other])}
      onOpenRecording={open}
      onShareRecording={jest.fn()}
    />,
  );
  const row = await screen.findByTestId('recording-details-stopped');
  expect(screen.getAllByText(failed)).toHaveLength(1);
  expect(row.props.accessibilityLabel).toContain(failed);
  const play = 'recording-playback-list-button-';
  expect(screen.queryByTestId(`${play}stopped`)).toBeNull();
  expect(screen.getByTestId(`${play}other`)).toBeTruthy();
  const actions = (id: string) =>
    screen
      .getByTestId(`recording-details-${id}`)
      .props.accessibilityActions.map((item: { name: string }) => item.name);
  expect(actions('stopped')).toEqual(['delete']);
  expect(actions('other')).toEqual(['share', 'delete']);
  // The detail offers no audio or transcript, so nothing promises them.
  expect(row.props.accessibilityHint).toBeUndefined();
  expect(
    screen.getByTestId('recording-details-other').props.accessibilityHint,
  ).toBe(t('recording.library.openDetailsHint'));
  expect(screen.getByTestId('recording-row-chevron-stopped')).toBeTruthy();
  expect(
    StyleSheet.flatten(screen.getByText(failed).props.style),
  ).toMatchObject({ color: appColors.danger });
  await fireEvent.press(row);
  expect(open).toHaveBeenCalledTimes(1);
});

test('a library that opens recordings in place does not open that one', async () => {
  const { stopped } = sources();
  await stopDeletionOf(stopped);
  await render(
    <RecordingLibraryPanel
      service={libraryOf([stopped])}
      fallbackExportSourceId="stopped"
    />,
  );
  await fireEvent.press(await screen.findByTestId('recording-details-stopped'));
  expect(screen.queryByTestId('recording-row-chevron-stopped')).toBeNull();
  expect(screen.queryByTestId('recording-export-panel')).toBeNull();
  expect(screen.queryByTestId('recording-detail')).toBeNull();
});

test('after a failed deletion the list is read again without a new attempt', async () => {
  const alert = mockNativeDeletionAlert();
  const { stopped } = sources();
  const service = libraryOf([stopped], async () => {
    await stopDeletionOf(stopped);
    throw new Error('Synthetic step 2 failure');
  });
  await render(<RecordingLibraryPanel service={service} />);
  await screen.findByTestId('recording-details-stopped');
  await requestLibraryRowDeletion('stopped');
  await confirmNativeDeletion(alert);
  expect(service.listSummaries).toHaveBeenLastCalledWith({
    afterDeletion: true,
  });
  expect(
    screen.getByTestId('recording-details-stopped').props.accessibilityLabel,
  ).toContain(failed);
  alert.mockRestore();
});
