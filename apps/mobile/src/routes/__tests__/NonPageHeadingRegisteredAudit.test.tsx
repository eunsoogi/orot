import '../../../test-support/mocks/bottomSafeArea';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/focusedNavigator';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet, type ViewStyle } from 'react-native';
import type { ReactElement } from 'react';
import RecordingControls from '../../recording/RecordingControls';
import { ConversationSummaryHistory } from '../../diseaseHypotheses/ConversationSummaryHistory';
import { SummaryHistoryScreen } from '../../diseaseHypotheses/SummaryHistoryScreen';
import { t } from '../../i18n';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import {
  appContentLayoutOwner,
  appRouteIsScrollable,
} from '../../navigation/appContentLayoutPolicy';
import { reportOrdinaryPhoneGeometry } from '../../../test-support/reportOrdinaryPhoneGeometry';
import { reportRegisteredActionHeading } from '../../navigation/testSupport/registeredActionHeading';

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
beforeEach(() => {
  mockMeasureInWindow();
  const viewport = { ...originalWindow, width: 390, height: 760, fontScale: 1 };
  Dimensions.set({ window: viewport, screen: viewport });
});
afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

async function mount(name: string, node: ReactElement) {
  await render(
    <NavigationRouteAdapter
      controller={createNavigationController(name)}
      compactChrome
      contentLayoutOwner={appContentLayoutOwner}
      scrollable={route => appRouteIsScrollable(route, 'records')}
    >
      {() => node}
    </NavigationRouteAdapter>,
  );
  await reportOrdinaryPhoneGeometry();
}

async function expectRegisteredAction(id: string) {
  expect(await screen.findByTestId(id)).toBeVisible();
  expect(screen.getAllByTestId(id)).toHaveLength(1);
  expect(
    within(screen.getByTestId('navigation-direct-pending-dock')).getByTestId(
      id,
    ),
  ).toHaveStyle({ width: 44, height: 44 });
  expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
  await reportRegisteredActionHeading(390, 760, 120);
  expect(
    within(screen.getByTestId('navigation-hosted-route-actions')).getByTestId(
      id,
    ),
  ).toHaveStyle({ width: 44, height: 44 });
}

async function mountRecording() {
  await mount(
    'recording',
    <RecordingControls
      onBack={jest.fn()}
      onOpenSavedRecordings={jest.fn()}
      stateReady
      status="idle"
      durationMs={0}
      consentAcknowledged
      onToggleConsent={jest.fn()}
      busy={false}
      onStart={jest.fn()}
      onPause={jest.fn()}
      onResume={jest.fn()}
      onStop={async () => {}}
      lastRecording={null}
      sourceSaved
      onRetrySourceSave={jest.fn()}
      error=""
      syntheticProbeAvailable={false}
      syntheticProbeReady={false}
      onPrepareSyntheticProbe={jest.fn()}
      onPrepareSyntheticStartFailure={jest.fn()}
      onSendInterruption={jest.fn()}
      probeError=""
      recordingLibraryService={{
        list: async () => [],
        deleteRecording: async () => ({ audioCleanupPending: false }),
      }}
    />,
  );
}

test.each([1, 2])(
  'live Recording capture keeps the existing microphone and title action at font scale %s',
  async fontScale => {
    const viewport = { ...Dimensions.get('window'), fontScale };
    Dimensions.set({ window: viewport, screen: viewport });
    await mountRecording();
    expect(screen.getByTestId('recording-title')).toBeVisible();
    expect(screen.getByTestId('recording-controls-fullscreen')).toBeVisible();
    const capture = screen.getByTestId('recording-controls-fullscreen');
    const microphone = screen.getByTestId('recording-microphone-control');
    if (fontScale === 1) {
      await expectRegisteredAction('recording-open-saved');
      expect(
        screen.queryByTestId('recording-capture-reading-scroll'),
      ).toBeNull();
      expect(screen.getByTestId('recording-microphone-control')).toBe(
        microphone,
      );
    } else {
      const reading = screen.getByTestId('recording-capture-reading-scroll');
      expect(
        within(reading).queryByTestId('recording-microphone-control'),
      ).toBeNull();
      expect(
        screen.getByTestId('navigation-registered-heading-band'),
      ).toBeTruthy();
      await reportRegisteredActionHeading(390, 760, 348);
      expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
      expect(
        within(
          screen.getByTestId('navigation-direct-pending-dock'),
        ).getByTestId('recording-open-saved'),
      ).toHaveStyle({ width: 44, height: 44 });
      expect(screen.getByTestId('recording-capture-reading-scroll')).toBe(
        reading,
      );
    }
    expect(screen.getByTestId('recording-controls-fullscreen')).toBe(capture);
    expect(screen.getByTestId('recording-microphone-control')).toBe(microphone);
    expect(screen.getAllByTestId('recording-title')).toHaveLength(1);
    expect(screen.getAllByTestId('recording-open-saved')).toHaveLength(1);
  },
);

function recordingTitleOffset() {
  let owner = screen.getByTestId('recording-title', {
    includeHiddenElements: true,
  });
  while (owner.parent) {
    const transform = StyleSheet.flatten<ViewStyle>(
      owner.props.style,
    )?.transform;
    if (Array.isArray(transform)) {
      for (const part of transform) {
        if ('translateY' in part && typeof part.translateY === 'number')
          return part.translateY;
      }
    }
    owner = owner.parent;
  }
  return 0;
}

test('new accessibility reading viewport owns its own native title offset', async () => {
  const changeScale = async (fontScale: number) => {
    const viewport = { ...Dimensions.get('window'), fontScale };
    await act(() => Dimensions.set({ window: viewport, screen: viewport }));
  };
  await changeScale(2);
  await mountRecording();
  const reading = screen.getByTestId('recording-capture-reading-scroll');
  expect(recordingTitleOffset()).toBe(0);
  await fireEvent.scroll(reading, {
    nativeEvent: { contentOffset: { x: 0, y: 80 } },
  });
  expect(recordingTitleOffset()).toBe(-80);
  await changeScale(1);
  expect(screen.queryByTestId('recording-capture-reading-scroll')).toBeNull();
  expect(screen.getByTestId('recording-title')).toBeVisible();
  await changeScale(2);
  const fresh = screen.getByTestId('recording-capture-reading-scroll');
  expect(fresh).not.toBe(reading);
  expect(fresh.props.contentOffset).toBeUndefined();
  expect(screen.getByTestId('recording-microphone-control')).toBeVisible();
  expect(recordingTitleOffset()).toBe(0);
  await fireEvent.scroll(fresh, {
    nativeEvent: { contentOffset: { x: 0, y: 35 } },
  });
  expect(recordingTitleOffset()).toBe(-35);
});

test.each(['summary-history', 'saved-analysis'])(
  'live %s read-error uses its natural title for the existing Reload action',
  async name => {
    const history = {
      list: jest
        .fn()
        .mockRejectedValueOnce(Error('Synthetic list failure'))
        .mockResolvedValue([]),
      read: jest.fn(async () => null),
    };
    await mount(
      name,
      name === 'summary-history' ? (
        <SummaryHistoryScreen history={history} onRestore={jest.fn()} />
      ) : (
        <ConversationSummaryHistory
          history={history}
          onOpenSource={jest.fn()}
          navigationRouteKey="route-1"
        />
      ),
    );
    expect(
      screen.getByText(
        t(
          name === 'summary-history'
            ? 'summaryHistory.title'
            : 'summaryHistory.conversationTitle',
        ),
      ),
    ).toBeVisible();
    const scroll = screen.getByTestId('summary-history-screen');
    await expectRegisteredAction('symptom-summary-reload');
    await reportRegisteredActionHeading(390, 760, 348);
    expect(screen.queryByTestId('navigation-top-chrome')).toBeNull();
    const dock = within(screen.getByTestId('navigation-direct-pending-dock'));
    expect(dock.getByTestId('symptom-summary-reload')).toHaveStyle({
      width: 44,
      height: 44,
    });
    await fireEvent.press(dock.getByTestId('symptom-summary-reload'));
    await waitFor(() =>
      expect(screen.queryByTestId('symptom-summary-reload')).toBeNull(),
    );
    expect(history.list).toHaveBeenCalledTimes(2);
    expect(history.read).not.toHaveBeenCalled();
    expect(screen.getByTestId('summary-history-screen')).toBe(scroll);
    expect(
      screen.queryByTestId('navigation-registered-heading-band'),
    ).toBeNull();
  },
);
