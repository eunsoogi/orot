import { fireEvent, render, screen } from '@testing-library/react-native';
import RecordingScreen from '../RecordingScreen';
import {
  completed,
  createService,
  savedSource,
} from '../recordingScreenSupport';

jest.mock('../nativeRecordingBridge', () => ({
  nativeRecordingBridge: {},
  isSyntheticRecordingProbeAvailable: jest.fn(() => false),
  prepareSyntheticRecordingProbe: jest.fn(),
  simulateRecordingInterruption: jest.fn(),
}));

// Two screen mounts and the async retry path need more than Jest's 5-second default.
test('keeps a backup-eligible recording retryable after metadata storage fails', async () => {
  const { service } = createService();
  const eligibleRecording = { ...completed, excludedFromBackup: false };
  service.stop = jest.fn(async () => eligibleRecording);
  (service.saveSource as jest.Mock)
    .mockRejectedValueOnce(new Error('local database unavailable'))
    .mockResolvedValueOnce(savedSource);

  const view = await render(
    <RecordingScreen onBack={jest.fn()} service={service} />,
  );
  await screen.findByTestId('recording-status');
  await fireEvent.press(screen.getByTestId('recording-consent'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));

  expect(await screen.findByTestId('recording-retry-save')).toBeTruthy();
  expect(screen.queryByTestId('recording-back')).toBeNull();
  expect(screen.queryByTestId('recording-microphone-control')).toBeNull();
  expect(screen.queryByTestId('recording-new-take')).toBeNull();

  await view.unmount();
  await render(<RecordingScreen onBack={jest.fn()} service={service} />);
  expect(await screen.findByTestId('recording-retry-save')).toBeTruthy();
  expect(screen.queryByTestId('recording-back')).toBeNull();

  await fireEvent.press(screen.getByTestId('recording-retry-save'));
  expect(await screen.findByText('녹음을 이 기기에 저장했어요.')).toBeTruthy();
  expect(screen.getByTestId('recording-back')).toBeTruthy();
  expect(service.saveSource).toHaveBeenNthCalledWith(2, eligibleRecording);
}, 10000);

test('a failed Stop can save the same closed take after remount without starting the microphone', async () => {
  const { service, emit } = createService();
  const recording = { ...completed, excludedFromBackup: false };
  const paused = {
    status: 'paused' as const,
    id: recording.id,
    durationMs: recording.durationMs,
    consentAcknowledged: false,
    retryStop: true,
  };
  jest
    .mocked(service.stop)
    .mockImplementationOnce(async () => {
      emit(paused);
      throw new Error('Synthetic file protection failure');
    })
    .mockResolvedValueOnce(recording);
  const view = await render(
    <RecordingScreen onBack={jest.fn()} service={service} />,
  );
  await fireEvent.press(await screen.findByTestId('recording-consent'));
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  await screen.findByTestId('recording-pause');
  await fireEvent.press(screen.getByTestId('recording-microphone-control'));
  expect(await screen.findByTestId('recording-retry-stop')).toBeEnabled();
  expect(screen.getByTestId('recording-status')).toHaveTextContent(
    '저장 대기 중',
  );
  expect(service.saveSource).not.toHaveBeenCalled();
  await view.unmount();

  jest.mocked(service.getState).mockResolvedValue(paused);
  await render(<RecordingScreen onBack={jest.fn()} service={service} />);
  const retry = await screen.findByRole('button', { name: '기록 다시 저장' });
  expect(screen.getByTestId('recording-status')).toHaveTextContent(
    '저장 대기 중',
  );
  expect(
    screen.getByRole('alert', {
      name: '녹음이 저장 대기 중이에요. 같은 녹음을 다시 저장해 주세요.',
    }),
  ).toBeTruthy();
  expect(screen.queryByText('일시 정지됨')).toBeNull();
  expect(screen.queryByTestId('recording-resume')).toBeNull();
  expect(screen.queryByTestId('recording-microphone-control')).toBeNull();
  expect(service.stop).toHaveBeenCalledTimes(1);
  await fireEvent.press(retry);
  expect(await screen.findByText('녹음을 이 기기에 저장했어요.')).toBeTruthy();
  expect(service.saveSource).toHaveBeenCalledTimes(1);
  expect(service.saveSource).toHaveBeenCalledWith(recording);
  expect(service.start).toHaveBeenCalledTimes(1);
  expect(service.resume).not.toHaveBeenCalled();
}, 10000);
