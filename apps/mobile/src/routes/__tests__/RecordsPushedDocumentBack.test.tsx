import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, Alert } from 'react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { savedDocumentDetail } from '../testSupport/savedDocumentDetail';
import { RecordsRoute } from '../RecordsRoute';
import { MedicalDocumentDetailRoute } from '../MedicalDocumentDetailRoute';
import { deleteMedicalDocument } from '../../medicalDocuments/medicalDocumentDeletion';

jest.mock('../../medicalDocuments/medicalDocumentDeletion', () => ({
  deleteMedicalDocument: jest.fn(),
}));

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0, true),
);

test('compact saved medical detail retains the actual pushed screen native Back', async () => {
  const reduceMotion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const confirm = jest
    .spyOn(Alert, 'alert')
    .mockImplementation(() => undefined);
  let rejectDelete!: (error: Error) => void;
  jest.mocked(deleteMedicalDocument).mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectDelete = reject;
      }),
  );
  const { source, detail } = savedDocumentDetail();
  const service = {
    listDocuments: jest.fn().mockResolvedValue([source]),
    getDocument: jest.fn().mockResolvedValue(detail),
    selectDocument: jest.fn().mockResolvedValue(null),
    saveDocument: jest.fn(),
    discardDocument: jest.fn(),
  };
  const controller = createNavigationController<
    'records' | 'medical-document-detail'
  >('records');
  try {
    await render(
      <NavigationRouteAdapter controller={controller} compactChrome>
        {actions =>
          actions.route.name === 'medical-document-detail' ? (
            <MedicalDocumentDetailRoute
              sourceId={source.id}
              service={service}
              onBack={actions.onBack}
              ownership={actions.ownership}
            />
          ) : (
            <RecordsRoute
              recordings={[]}
              recordingState="ready"
              onRetryRecordings={jest.fn()}
              onOpenSavedRecordings={jest.fn()}
              onOpenRecording={jest.fn()}
              onOpenHealthLibrary={jest.fn()}
              onOpenManualHistory={jest.fn()}
              onOpenDocumentDetail={() =>
                actions.push('medical-document-detail')
              }
              documentImportService={service}
            />
          )
        }
      </NavigationRouteAdapter>,
    );
    await fireEvent.press(
      await screen.findByTestId('medical-document-source-0'),
    );
    const title = await screen.findByTestId('medical-document-source-title');
    expect(title).toHaveTextContent(source.title);
    expect(controller.getSnapshot().routes).toHaveLength(2);
    await reportOrdinaryPhoneGeometry();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    expect(screen.queryByTestId('medical-document-source-back')).toBeNull();
    let native = title;
    while (native.parent && !('fullScreenSwipeEnabled' in native.props))
      native = native.parent;
    expect(native.props).toHaveProperty('gestureEnabled', true);
    expect(native.props.preventNativeDismiss).not.toBe(true);
    expect(
      screen.getByTestId('navigation-compact-back-gesture-region').props,
    ).not.toHaveProperty('onMoveShouldSetResponderCapture');
    await act(async () => {
      native.props.onGestureCancel({ nativeEvent: {} });
    });
    expect(controller.getSnapshot().currentRoute.name).toBe(
      'medical-document-detail',
    );
    expect(title).toBeVisible();
    await fireEvent.press(screen.getByTestId('medical-document-delete'));
    await act(async () => {
      confirm.mock.calls[0]?.[2]?.[1]?.onPress?.();
    });
    expect(deleteMedicalDocument).toHaveBeenCalledWith(source.id);
    expect(native.props.preventNativeDismiss).toBe(true);
    await act(async () => {
      native.props.onNativeDismissCancelled({
        nativeEvent: { dismissCount: 1 },
      });
    });
    expect(controller.getSnapshot().currentRoute.name).toBe(
      'medical-document-detail',
    );
    await act(async () => {
      rejectDelete(new Error('Synthetic transaction failure'));
    });
    expect(native.props.preventNativeDismiss).not.toBe(true);
    await act(async () => {
      native.props.onDismissed({ nativeEvent: { dismissCount: 1 } });
    });
    await waitFor(() => {
      expect(controller.getSnapshot().routes).toHaveLength(1);
      expect(controller.getSnapshot().currentRoute.name).toBe('records');
      expect(screen.getByTestId('medical-document-source-0')).toBeVisible();
    });
  } finally {
    reduceMotion.mockRestore();
    confirm.mockRestore();
  }
});
