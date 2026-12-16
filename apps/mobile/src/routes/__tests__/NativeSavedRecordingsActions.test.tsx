import '../../../test-support/mocks/navigationLeaveRegistration';
import '../testSupport/mockIdleTranscription';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { RecordingSelectionProvider } from '../../recording/RecordingSelectionContext';
import {
  mockNativeDeletionAlert,
  pressNativeDeletionButton,
} from '../../recording/testSupport/nativeDeletionAlert';
import { SavedRecordingsRoute } from '../SavedRecordingsRoute';
import type { NavigationRouteActions } from '../../navigation/navigationRouteContracts';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  createLibraryService,
  source,
} from '../testSupport/savedRecordingsRouteAdaptiveTestSupport';

test('native action events keep recording share ownership and deletion confirmation', async () => {
  const oldState = AppState.currentState;

  AppState.currentState = 'active';
  const share = jest.fn(async () => 'cancelled');
  const restoreRecording = installNativeModule('RecordingModule', {
    shareRecordingAudio: share,
  });
  const current = jest.fn(() => true);
  const actions: NavigationRouteActions<AppNavigationRoute> = {
    route: { key: 'native-recording', name: 'saved-recordings' },
    ownership: { isCurrent: current, subscribe: jest.fn(() => jest.fn()) },
    onBack: jest.fn(async () => true),
    onHome: jest.fn(async () => true),
    push: jest.fn(() => null),
    replace: jest.fn(() => null),
    registerLeaveState: jest.fn(() => jest.fn()),
  };
  const service = createLibraryService();
  const alert = mockNativeDeletionAlert();
  try {
    await render(
      <RecordingSelectionProvider>
        <SavedRecordingsRoute actions={actions} libraryService={service} />
      </RecordingSelectionProvider>,
    );
    const row = await screen.findByTestId(
      `recording-library-item-${source.id}`,
    );
    expect(
      row.props.materialActions.map((item: { testID: string }) => item.testID),
    ).toEqual([
      `recording-share-${source.id}`,
      `recording-delete-${source.id}`,
    ]);
    expect(
      row.props.materialActions.map((item: { label: string }) => item.label),
    ).toEqual(['공유', '삭제']);
    await fireEvent(row, 'materialSwipeReveal', {
      nativeEvent: { revealed: true },
    });
    expect(alert).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
    current.mockReturnValue(false);
    await fireEvent(row, 'materialSwipeAction', {
      nativeEvent: { index: 0, actionID: `recording-share-${source.id}` },
    });
    expect(share).not.toHaveBeenCalled();
    current.mockReturnValue(true);
    await fireEvent(row, 'materialSwipeAction', {
      nativeEvent: { index: 1, actionID: `recording-delete-${source.id}` },
    });
    expect(alert).toHaveBeenCalledTimes(1);
    expect(service.deleteRecording).not.toHaveBeenCalled();
    await act(() => pressNativeDeletionButton(alert, 'cancel'));
    expect(service.deleteRecording).not.toHaveBeenCalled();
    const details = screen.getByTestId(`recording-details-${source.id}`);
    expect(details.props.accessibilityActions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'delete', label: '녹음 삭제' }),
        expect.objectContaining({ name: 'share', label: '공유' }),
      ]),
    );
    await fireEvent(details, 'accessibilityAction', {
      nativeEvent: { actionName: 'delete' },
    });
    // VoiceOver reveals the same icon-only pair through the accessible fallback.
    for (const [action, name] of [
      ['share', '공유'],
      ['delete', '삭제'],
    ]) {
      const id = `recording-${action}-${source.id}`;
      expect(await screen.findByTestId(id)).toHaveAccessibleName(name);
      expect(screen.getByTestId(id + '-icon')).toBeVisible();
      expect(
        screen.queryByTestId(id + '-caption', { includeHiddenElements: true }),
      ).toBeNull();
    }
    expect(share).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledTimes(1);
    expect(service.deleteRecording).not.toHaveBeenCalled();
    await fireEvent.press(
      await screen.findByTestId(`recording-delete-${source.id}`),
    );
    expect(alert).toHaveBeenCalledTimes(2);
    expect(service.deleteRecording).not.toHaveBeenCalled();
    await act(() => pressNativeDeletionButton(alert, 'cancel'));
  } finally {
    AppState.currentState = oldState;
    restoreRecording();
    jest.restoreAllMocks();
  }
});
