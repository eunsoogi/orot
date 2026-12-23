import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/conversationExecution';
import '../../generatedReports/testSupport/mockReportReader';
import '../../routes/testSupport/mockIdleTranscription';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  Alert,
  AppState,
  StyleSheet,
  View,
  type HostInstance,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { GeneratedReportDetailDestination } from '../../generatedReports/GeneratedReportDetailDestination';
import { bindCatalogDeletionSelection } from '../../generatedReports/catalogRowOwner';
import { openGeneratedReportReader } from '../../generatedReports/readers';
import {
  historicalSummaryText,
  holdMockHealthSummaryProtection,
  standaloneHealthSummaryFixture,
} from '../../generatedReports/testSupport/standaloneHealthSummaryFixture';
import { RecordingSelectionProvider } from '../../recording/RecordingSelectionContext';
import { SavedRecordingsRoute } from '../../routes/SavedRecordingsRoute';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import {
  cleanReviewLeaveState,
  createLibraryService,
  source,
} from '../../routes/testSupport/savedRecordingsRouteAdaptiveTestSupport';
import { NavigationGlassFallbackSurface } from '../NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../NavigationRouteAdapter';
import { createNavigationController } from '../navigationController';

const executionModule = mockNativeModulePerTest('ConversationExecutionModule');
const frame = { x: 0, y: 0, width: 390, height: 768 };
const safe = { top: 59, right: 0, bottom: 34, left: 0 };
type Measure = (
  ancestor: HostInstance,
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;

function measureHeader(height: number) {
  const native = View as unknown as { prototype: { measureLayout: Measure } };
  return jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, receive) => receive(0, 0, frame.width, height));
}

async function observeNativeViewport() {
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        hasHinge: false,
        windowBounds: frame,
        safeAreaInsets: safe,
        reservedRegionsSupported: true,
        reservedRegions: [],
        navigationSide: 'bottom',
      },
    },
  );
  await fireEvent(screen.getByTestId('navigation-visible-viewport'), 'layout', {
    nativeEvent: { layout: frame },
  });
}

async function admitExistingHeading(top: number, height: number, gutter = 20) {
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-band'),
    'layout',
    {
      nativeEvent: { layout: { x: 0, y: 0, width: frame.width, height } },
    },
  );
  await fireEvent(
    screen.getByTestId('navigation-registered-heading-title'),
    'layout',
    {
      nativeEvent: { layout: { x: gutter, y: top, width: 140, height: 42 } },
    },
  );
}

const region = () => screen.getByTestId('navigation-content-region');
const upper = () => StyleSheet.flatten(region().props.style);
const overlay = () => screen.getByTestId('navigation-hosted-route-actions');

test('the real saved-recording destination uses its title band for New Recording without covering the source list', async () => {
  const measure = measureHeader(78);
  const controller =
    createNavigationController<AppNavigationRoute>('saved-recordings');
  const library = createLibraryService();
  const view = await render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <RecordingSelectionProvider>
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          contentLayoutOwner="screen"
          leaveState={cleanReviewLeaveState}
          surface={NavigationGlassFallbackSurface}
        >
          {actions =>
            actions.route.name === 'saved-recordings' ? (
              <SavedRecordingsRoute
                actions={actions}
                libraryService={library}
              />
            ) : (
              <View testID="next-recording-route" />
            )
          }
        </NavigationRouteAdapter>
      </RecordingSelectionProvider>
    </SafeAreaInsetsContext.Provider>,
  );
  try {
    await screen.findByTestId('recording-library-item-' + source.id);
    await observeNativeViewport();
    const beforeHeading = upper();
    expect(beforeHeading).toMatchObject({ top: 59 });
    expect(beforeHeading.overflow).toBeUndefined();
    await admitExistingHeading(24, 78);
    expect(upper()).toEqual(beforeHeading);
    expect(screen.getAllByTestId('saved-recordings-title')).toHaveLength(1);
    expect(screen.getAllByTestId('saved-recordings-new')).toHaveLength(1);
    expect(within(overlay()).getByTestId('saved-recordings-new')).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(
      within(region()).getByTestId('recording-details-' + source.id),
    ).toBeVisible();
    await fireEvent.press(
      within(overlay()).getByTestId('saved-recordings-new'),
    );
    expect(controller.getSnapshot().currentRoute.name).toEqual('recording');
    expect(screen.getByTestId('next-recording-route')).toBeVisible();
    expect(screen.queryByTestId('saved-recordings-new')).toBeNull();
    expect(library.deleteRecording).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    measure.mockRestore();
  }
});

test('opening a catalog-owned saved report keeps Delete in the title lane without mutating its body', async () => {
  const measure = measureHeader(60);
  holdMockHealthSummaryProtection();
  // Bind the same synthetic native generation the product requires for a
  // catalog prompt; this does not replace the reader or its SQLite checks.
  executionModule({
    encounterProtectedDataGeneration: async () =>
      '6aad0df3-00e8-4685-91af-04f04c5b1dd2',
  });
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  const dialog = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const fixture = await standaloneHealthSummaryFixture();
  bindCatalogDeletionSelection(fixture.row);
  jest.mocked(openGeneratedReportReader).mockResolvedValue(fixture.reader);
  const controller = createNavigationController<
    'generated-report-detail' | 'other'
  >('generated-report-detail');
  const view = await render(
    <SafeAreaInsetsContext.Provider value={safe}>
      <NavigationRouteAdapter
        controller={controller}
        compactChrome
        scrollable
        surface={NavigationGlassFallbackSurface}
      >
        {actions =>
          actions.route.name === 'generated-report-detail' ? (
            <GeneratedReportDetailDestination
              row={fixture.row}
              active
              ownership={actions.ownership}
              onDeleted={actions.onBack}
            />
          ) : (
            <View testID="other-route" />
          )
        }
      </NavigationRouteAdapter>
    </SafeAreaInsetsContext.Provider>,
  );
  try {
    await screen.findByText(historicalSummaryText);
    const before = await fixture.body();
    await observeNativeViewport();
    await admitExistingHeading(8, 60);
    expect(upper().top).toBe(59);
    expect(upper().overflow).toBeUndefined();
    expect(
      screen.getAllByTestId('generated-material-detail-title'),
    ).toHaveLength(1);
    expect(
      screen.getAllByTestId('generated-material-detail-delete'),
    ).toHaveLength(1);
    expect(
      within(overlay()).getByTestId('generated-material-detail-delete'),
    ).toHaveStyle({ width: 44, height: 44 });
    expect(screen.getByText(historicalSummaryText)).toBeVisible();
    await fireEvent.press(
      within(overlay()).getByTestId('generated-material-detail-delete'),
    );
    await waitFor(() => expect(dialog).toHaveBeenCalledTimes(1));
    const cancel = dialog.mock.calls[0]?.[2]?.find(
      button => button.style === 'cancel',
    );
    expect(cancel).toBeDefined();
    await act(() => {
      cancel?.onPress?.();
    });
    expect(await fixture.body()).toEqual(before);
    await act(() => {
      controller.push('other');
    });
    expect(screen.queryByTestId('generated-material-detail-delete')).toBeNull();
  } finally {
    await view.unmount();
    AppState.currentState = previous;
    fixture.close();
    dialog.mockRestore();
    measure.mockRestore();
  }
});
