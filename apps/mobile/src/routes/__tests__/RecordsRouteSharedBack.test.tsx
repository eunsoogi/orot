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
import { AccessibilityInfo, Alert, ScrollView, View } from 'react-native';
import type { ReactNode } from 'react';
import type { NavigationSurfaceProps } from '../../navigation/NavigationActionBar';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { RecordsHubSection } from '../RecordsHubSection';
import { RecordsRoute } from '../RecordsRoute';
import { expectSharedPageHeading } from '../../layout/pageHeadingTestSupport';

jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const { View: NativeView } =
    require('react-native') as typeof import('react-native');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };

  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: ({
      children,
      style,
      testID,
    }: {
      children?: ReactNode;
      style?: import('react-native').StyleProp<
        import('react-native').ViewStyle
      >;
      testID?: string;
    }) => React.createElement(NativeView, { style, testID }, children),
  };
});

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

test('saved medical source returns through the shared Back action without losing the Records list', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);

  const source = {
    id: 'document-saved',
    sourceKind: 'medical_document' as const,
    title: 'Synthetic saved source.pdf',
    ingestedAt: '2026-10-01T10:00:00.000Z',
    provenance: { origin: 'imported' as const, sourceRecordIds: [] },
    reviewState: { status: 'unreviewed' as const },
  };
  const detail = {
    ...source,
    evidenceSpans: [
      {
        id: 'saved-span',
        sourceRecordId: source.id,
        text: 'Synthetic saved page text',
        pageNumber: 2,
        ingestedAt: source.ingestedAt,
        provenance: {
          origin: 'imported' as const,
          sourceRecordIds: [source.id],
        },
        reviewState: source.reviewState,
        locator: {
          kind: 'document_range' as const,
          pageNumber: 2,
          startOffset: 0,
          endOffset: 25,
        },
      },
    ],
  };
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

  await fireEvent.press(screen.getByTestId('navigation-back'));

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
});
