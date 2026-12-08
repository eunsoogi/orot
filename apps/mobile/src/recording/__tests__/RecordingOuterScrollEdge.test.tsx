import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import RecordingScreen from '../RecordingScreen';
import { createService } from '../recordingScreenSupport';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';

jest.mock('../nativeRecordingBridge', () => ({
  nativeRecordingBridge: {},
  isSyntheticRecordingProbeAvailable: jest.fn(() => false),
  prepareSyntheticRecordingProbe: jest.fn(),
  simulateRecordingInterruption: jest.fn(),
}));

// A Duo right rail: the route lane is 382pt and the 84pt rail strip follows it.
const viewport = { x: 0, y: 0, width: 466, height: 874 };
const frame: NavigationContentFrame = {
  side: 'right',
  windowFrame: viewport,
  viewportFrame: viewport,
  availableContentFrame: { ...viewport, width: 382 },
  reservedRegions: [
    {
      kind: 'occlusion',
      id: 'system-edge',
      frame: { ...viewport, x: 382, width: 84, height: 90 },
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      isActive: true,
    },
  ],
  navigationFrame: { x: 406, y: 90, width: 48, height: 270 },
};
const originalWindow = Dimensions.get('window');
// The capture frame keeps its own 12pt padding between the lane and scroller.
const reach = 84 + 12;

afterEach(async () => {
  await act(() => Dimensions.set({ window: originalWindow }));
});

async function renderInLane() {
  const { service } = createService();
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <RecordingScreen
        onBack={jest.fn()}
        onOpenSavedRecordings={jest.fn()}
        service={service}
      />
    </NavigationContentFrameContext.Provider>,
  );
  await screen.findByTestId('recording-status');
  return (width: number) =>
    fireEvent(screen.getByTestId('recording-controls-fullscreen'), 'layout', {
      nativeEvent: { layout: { width, height: 700 } },
    });
}

function expectEdge(id: string, distance: number | undefined) {
  const scroll = screen.getByTestId(id);
  expect(StyleSheet.flatten(scroll.props.style).marginRight).toBe(
    distance === undefined ? undefined : -distance,
  );
  expect(
    StyleSheet.flatten(scroll.props.contentContainerStyle).paddingRight,
  ).toBe(distance);
  if (distance === undefined) {
    expect(scroll.props.scrollIndicatorInsets).toBeUndefined();
  } else {
    expect(scroll.props.automaticallyAdjustsScrollIndicatorInsets).toBe(false);
    expect(scroll.props.scrollIndicatorInsets).toMatchObject({ right: 0 });
  }
}

test('the completed-take stage scrolls at the outer rail edge only while the capture frame fills the lane', async () => {
  const measure = await renderInLane();
  await fireEvent.press(screen.getByTestId('recording-consent'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  await screen.findByTestId('recording-result-stage');

  await measure(382);
  expectEdge('recording-result-stage', reach);
  expect(
    StyleSheet.flatten(
      screen.getByTestId('recording-result-stage').props.contentContainerStyle,
    ),
  ).toMatchObject({ alignItems: 'center', justifyContent: 'center' });
  // A narrower measured frame is a split pane: keep the local edge.
  await measure(290);
  expectEdge('recording-result-stage', undefined);
});

test('the pinned consent reading scroll uses the outer rail edge at accessibility sizes', async () => {
  await act(() =>
    Dimensions.set({
      window: { ...originalWindow, width: 402, height: 874, fontScale: 3 },
    }),
  );
  const measure = await renderInLane();
  await measure(382);
  expectEdge('recording-capture-reading-scroll', reach);
  // The microphone stays outside the widened reading viewport.
  expect(screen.getByTestId('recording-microphone-control')).toBeVisible();
  await measure(290);
  expectEdge('recording-capture-reading-scroll', undefined);
});
