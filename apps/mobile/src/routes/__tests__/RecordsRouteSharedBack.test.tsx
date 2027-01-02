import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { savedDocumentDetail } from '../testSupport/savedDocumentDetail';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { deleteMedicalDocument } from '../../medicalDocuments/medicalDocumentDeletion';
jest.mock('../../medicalDocuments/medicalDocumentDeletion', () => ({
  deleteMedicalDocument: jest.fn(),
}));
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  AccessibilityInfo,
  Alert,
  PanResponder,
  ScrollView,
  View,
} from 'react-native';
import type { NavigationSurfaceProps } from '../../navigation/NavigationActionBar';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { RecordsHubSection } from '../RecordsHubSection';
import { RecordsRoute } from '../RecordsRoute';
import { expectSharedPageHeading } from '../../layout/testSupport/pageHeadingTestSupport';

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').fixedSafeAreaMock(0, true),
);

function FallbackSurface({ children, style, testID }: NavigationSurfaceProps) {
  return (
    <View style={style} testID={testID}>
      {children}
    </View>
  );
}

afterEach(() => {
  jest.restoreAllMocks();
});

test.each([false, true])(
  'saved medical source returns through shared Back without losing the Records list (compact: %s)',
  async compact => {
    const responder = jest.spyOn(PanResponder, 'create');
    jest
      .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
      .mockResolvedValue(true);

    const { source, detail } = savedDocumentDetail();
    const service = {
      listDocuments: jest.fn().mockResolvedValue([source]),
      getDocument: jest.fn().mockResolvedValue(detail),
      selectDocument: jest.fn().mockResolvedValue(null),
      saveDocument: jest.fn(),
      discardDocument: jest.fn(),
    };
    const onSelectTab = jest.fn();
    const controller = createNavigationController<'records'>('records');
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    const restoreFrames: FrameRequestCallback[] = [];
    jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation(callback => {
        restoreFrames.push(callback);
        return restoreFrames.length;
      });

    await render(
      <NavigationRouteAdapter
        controller={controller}
        compactChrome={compact}
        rootTabs={{ activeTab: 'records', onSelect: onSelectTab }}
        surface={FallbackSurface}
      >
        {() => (
          <RecordsHubSection>
            <RecordsRoute
              recordings={[]}
              recordingState="ready"
              onRetryRecordings={jest.fn()}
              onOpenSavedRecordings={jest.fn()}
              onOpenRecording={jest.fn()}
              onOpenHealthLibrary={jest.fn()}
              onOpenManualHistory={jest.fn()}
              documentImportService={service}
            />
          </RecordsHubSection>
        )}
      </NavigationRouteAdapter>,
    );

    await screen.findByTestId('medical-document-source-0');
    expect(screen.getByTestId('records-hub-header')).toBeTruthy();
    await fireEvent.scroll(screen.getByTestId('navigation-route-scroll'), {
      nativeEvent: { contentOffset: { x: 0, y: 340 } },
    });
    await fireEvent.press(screen.getByTestId('medical-document-source-0'));
    expect(
      await screen.findByTestId('medical-document-source-title'),
    ).toHaveTextContent(source.title);
    // The inline saved-document page replaces Records with the Settings page title.
    expectSharedPageHeading(
      screen.getByTestId('medical-document-source-title'),
      source.title,
    );
    expect(screen.queryByTestId('medical-document-source-back')).toBeNull();
    expect(screen.queryByTestId('records-hub-header')).toBeNull();
    expect(screen.getAllByTestId('medical-document-delete')).toHaveLength(1);

    await fireEvent.scroll(screen.getByTestId('navigation-route-scroll'), {
      nativeEvent: { contentOffset: { x: 0, y: 720 } },
    });

    if (!compact) await fireEvent.press(screen.getByTestId('navigation-back'));
    else {
      await reportOrdinaryPhoneGeometry();
      expect(screen.queryByTestId('navigation-back')).toBeNull();
      expect(controller.getSnapshot().canGoBack).toBe(false);
      expect(controller.getSnapshot().routes).toHaveLength(1);
      const region = screen.getByTestId(
        'navigation-compact-back-gesture-region',
      );
      const index = responder.mock.results.findIndex(
        result =>
          result.type === 'return' &&
          result.value.panHandlers.onMoveShouldSetResponderCapture ===
            region.props.onMoveShouldSetResponderCapture,
      );
      const handler = responder.mock.calls[index]?.[0];
      if (
        !handler?.onStartShouldSetPanResponderCapture ||
        !handler.onMoveShouldSetPanResponderCapture ||
        !handler.onPanResponderRelease ||
        !handler.onPanResponderTerminate
      )
        throw new Error(
          'No real edge responder is attached to the Records route',
        );
      const touch = (pageX: number) =>
        ({ nativeEvent: { pageX, touches: [{}] } }) as never;
      const movement = (dx: number, dy: number) =>
        ({ dx, dy, numberActiveTouches: 1 }) as never;
      const attempt = (pageX: number, dx: number, dy: number) => {
        handler.onStartShouldSetPanResponderCapture!(
          touch(pageX),
          movement(0, 0),
        );
        return handler.onMoveShouldSetPanResponderCapture!(
          touch(pageX),
          movement(dx, dy),
        );
      };
      expect(attempt(6, 12, 50)).toBe(false);
      expect(attempt(96, 24, 2)).toBe(false);
      expect(attempt(6, 24, 2)).toBe(true);
      handler.onPanResponderTerminate(touch(6), movement(4, 0));
      expect(screen.getByTestId('medical-document-source-title')).toBeVisible();
      expect(attempt(6, 24, 2)).toBe(true);
      await act(async () =>
        handler.onPanResponderRelease!(touch(6), movement(66, 0)),
      );
    }

    await act(async () => {
      restoreFrames.forEach(frame => frame(0));
    });

    expect(screen.getByTestId('medical-document-source-0')).toBeTruthy();
    expect(screen.getByTestId('records-hub-header')).toBeTruthy();
    expect(screen.queryByTestId('medical-document-delete')).toBeNull();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    expect(controller.getSnapshot().currentRoute.name).toBe('records');
    expect(onSelectTab).not.toHaveBeenCalled();
    expect(service.getDocument).toHaveBeenCalledWith(source.id);
    expect(scrollTo).toHaveBeenCalledWith({ x: 0, y: 340, animated: false });

    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    await waitFor(() => expect(onSelectTab).toHaveBeenCalledWith('overview'));
    onSelectTab.mockClear();
    await fireEvent.press(screen.getByTestId('medical-document-source-0'));
    const alert = jest.spyOn(Alert, 'alert');
    let finish!: (value: { cleanupPending: boolean }) => void;
    jest.mocked(deleteMedicalDocument).mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        }),
    );
    await fireEvent.press(screen.getByTestId('medical-document-delete'));
    await act(async () => {
      alert.mock.calls[0]![2]![1]!.onPress?.();
    });
    expect(
      screen.getByTestId('navigation-tab-overview').props.accessibilityState
        .disabled,
    ).toBe(true);
    service.listDocuments.mockResolvedValue([source]);
    scrollTo.mockClear();
    await act(async () => {
      notifyLocalSourceDeleted();
    });
    await act(async () => {
      restoreFrames.forEach(frame => frame(0));
    });
    expect(scrollTo).toHaveBeenCalledWith({ x: 0, y: 340, animated: false });
    expect(screen.queryByTestId('medical-document-source-title')).toBeNull();
    expect(
      screen.getByTestId('navigation-tab-overview').props.accessibilityState
        .disabled,
    ).toBe(true);
    const opened = service.getDocument.mock.calls.length;
    await fireEvent.press(screen.getByTestId('medical-document-source-0'));
    expect(service.getDocument).toHaveBeenCalledTimes(opened);
    await act(async () => {
      finish({ cleanupPending: false });
    });
    expect(screen.queryByTestId('medical-document-source-title')).toBeNull();
    await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
    await waitFor(() => expect(onSelectTab).toHaveBeenCalledWith('overview'));
  },
);
