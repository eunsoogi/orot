import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import RecordingScreen from '../RecordingScreen';
import { completed, createService } from '../recordingScreenSupport';

jest.mock('../nativeRecordingBridge', () => ({
  nativeRecordingBridge: {},
  isSyntheticRecordingProbeAvailable: jest.fn(() => false),
  prepareSyntheticRecordingProbe: jest.fn(),
  simulateRecordingInterruption: jest.fn(),
}));

const originalWindow = Dimensions.get('window');

async function setWindow(
  width: number,
  fontScale: number,
  height = originalWindow.height,
) {
  await act(() =>
    Dimensions.set({ window: { ...originalWindow, width, height, fontScale } }),
  );
}

// Resolve composed styles so layout assertions do not depend on style-array shape.
function expectVerticalContentFlow() {
  expect(
    StyleSheet.flatten(
      screen.getByTestId('recording-content-columns').props.style,
    ),
  ).toMatchObject({ flexDirection: 'column' });
}

afterEach(async () => {
  await act(() => Dimensions.set({ window: originalWindow }));
});

test('keeps consent and active recording state through width and text-scale reflow', async () => {
  // Page sections stay vertical at wide widths as well as with large text.
  await setWindow(664, 1);
  const { service, emit } = createService();
  await render(<RecordingScreen onBack={jest.fn()} service={service} />);

  await screen.findByTestId('recording-status');
  expectVerticalContentFlow();
  expect(screen.getByTestId('recording-microphone-control')).toBeDisabled();

  await fireEvent.press(screen.getByTestId('recording-consent'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  expect(service.start).toHaveBeenCalledWith(true);
  expect(await screen.findByTestId('recording-status')).toHaveTextContent(
    '녹음 중',
  );
  await act(() =>
    emit({
      status: 'recording',
      id: completed.id,
      durationMs: 5_000,
      consentAcknowledged: true,
    }),
  );

  await setWindow(320, 1);
  expectVerticalContentFlow();
  expect(screen.getByTestId('recording-status')).toHaveTextContent('녹음 중');
  expect(screen.getByTestId('recording-duration')).toHaveTextContent('00:05');
  expect(screen.getByTestId('recording-consent-status')).toHaveTextContent(
    '동의 확인됨',
  );
  expect(screen.getByTestId('recording-consent')).toBeDisabled();

  await setWindow(983, 1.5);
  expectVerticalContentFlow();
  expect(screen.getByTestId('recording-status')).toHaveTextContent('녹음 중');
  expect(screen.getByTestId('recording-duration')).toHaveTextContent('00:05');
  expect(screen.getByTestId('recording-consent-status')).toHaveTextContent(
    '동의 확인됨',
  );
});

test('uses side-by-side capture controls in short landscape without remounting the session', async () => {
  await setWindow(844, 1.3, 390);
  const { service } = createService();
  await render(
    <RecordingScreen
      onBack={jest.fn()}
      service={service}
      onOpenSavedRecordings={jest.fn()}
    />,
  );
  expect(await screen.findByTestId('recording-status')).toBeTruthy();
  expect(
    StyleSheet.flatten(
      screen.getByTestId('recording-content-columns').props.style,
    ),
  ).toMatchObject({ flexDirection: 'row' });
  expect(screen.queryByTestId('recording-controls-scroll')).toBeNull();
  await fireEvent.press(screen.getByTestId('recording-consent'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  await setWindow(390, 2, 844);
  expectVerticalContentFlow();
  expect(screen.getByTestId('recording-microphone-control')).toBeEnabled();
  expect(screen.getByTestId('recording-status')).toHaveTextContent('녹음 중');
});

test('keeps the microphone outside the scrollable consent copy at accessibility XXXL', async () => {
  await setWindow(402, 3.571, 874);
  const { service } = createService();
  await render(
    <RecordingScreen
      onBack={jest.fn()}
      onOpenSavedRecordings={jest.fn()}
      service={service}
    />,
  );

  const reading = within(
    screen.getByTestId('recording-capture-reading-scroll'),
  );
  const microphone = screen.getByTestId('recording-microphone-control');
  expect(reading.getByTestId('recording-title')).toBeVisible();
  expect(reading.getByTestId('recording-status')).toBeVisible();
  expect(reading.queryByTestId('recording-microphone-control')).toBeNull();
  expect(microphone).toBeDisabled();

  await fireEvent.press(reading.getByTestId('recording-consent'));
  expect(reading.getByTestId('recording-consent-status')).toHaveTextContent(
    '동의 확인됨',
  );
  expect(microphone).toBeEnabled();
  await fireEvent.press(microphone);
  expect(service.start).toHaveBeenCalledWith(true);
});
