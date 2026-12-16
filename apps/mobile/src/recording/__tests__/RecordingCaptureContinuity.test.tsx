import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import {
  captureDisplayTransitions,
  displayTransitions,
} from '../../../test-support/displayTransitions';
import { requireNativeModule } from '../recordingNativeModule';
import { recordingService } from '../recordingService';
import { completed, idle, savedSource } from '../recordingScreenSupport';
import RecordingScreen from '../RecordingScreen';
import {
  formatRecordingDuration,
  type RecordingSnapshot,
} from '../recordingTypes';

jest.mock('../recordingNativeModule', () => ({
  requireNativeModule: jest.fn(),
  getNativeRecordingModule: jest.fn(),
}));
jest.mock('../bindAutomaticRecordingVisit', () => ({
  selectRecordingVisitWithinDeadline: async () => null,
  bindAutomaticRecordingVisit: async () => {},
}));

// Only the recorder hardware and persistence are synthetic. Commands and
// state events pass through the shipping screen, service and RN bridge.
function capture() {
  let state: RecordingSnapshot = idle;
  let seconds = 0;
  const frames: number[] = [];
  const saved: number[][] = [];
  const snapshot = (status: RecordingSnapshot['status']) => {
    state = {
      id: completed.id,
      durationMs: frames.length * 1000,
      status,
      consentAcknowledged: true,
    };
    return state;
  };
  const native = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getState: jest.fn(async () => state),
    startRecording: jest.fn(async () => {
      frames.length = 0;
      return snapshot('recording');
    }),
    pauseRecording: jest.fn(async () => snapshot('paused')),
    resumeRecording: jest.fn(async () => snapshot('recording')),
    stopRecording: jest.fn(async () => {
      saved.push([...frames]);
      const result = {
        ...completed,
        durationMs: state.durationMs,
        completedAt: new Date(
          Date.parse(completed.startedAt) + seconds * 1000,
        ).toISOString(),
      };
      state = idle;
      return result;
    }),
    getRecordingDuration: jest.fn(),
  };
  jest.mocked(requireNativeModule).mockReturnValue(native);
  const saveSource = jest.fn(async () => savedSource);
  return {
    native,
    saved,
    saveSource,
    service: { ...recordingService, saveSource },
    tick() {
      seconds++;
      if (state.status !== 'recording') return;
      frames.push(seconds);
      DeviceEventEmitter.emit('RecordingStateChanged', snapshot('recording'));
    },
  };
}

test.each(['running', 'paused'] as const)(
  'the same %s take survives switcher, background and lock until explicit Stop',
  async mode => {
    const app = captureDisplayTransitions();
    const f = capture();
    const paused = mode === 'paused';
    const press = (id: string) => fireEvent.press(screen.getByTestId(id));
    const microphone = 'recording-microphone-control';
    const view = await render(
      <RecordingScreen onBack={jest.fn()} service={f.service} />,
    );
    try {
      await screen.findByTestId('recording-status');
      await press('recording-consent');
      await press(microphone);
      await waitFor(() =>
        expect(f.native.startRecording).toHaveBeenCalledWith(true),
      );
      await act(async () => f.tick());
      if (paused) await press('recording-pause');
      const timer = screen.getByTestId('recording-duration');
      const status = screen.getByTestId('recording-status');
      const steps = displayTransitions;
      for (const [index, phase] of steps.entries()) {
        await act(async () => {
          if (phase === 'lock' || phase === 'unlock') app[phase]();
          else app.move(phase);
        });
        expect(screen.getByTestId('recording-status')).toBe(status);
        expect(status).toHaveTextContent(paused ? '일시 정지됨' : '녹음 중');
        expect(screen.getByTestId('recording-duration')).toBe(timer);
        expect(timer).toHaveTextContent(
          formatRecordingDuration((paused ? 1 : index + 1) * 1000),
        );
        await act(async () => f.tick());
        expect(timer).toHaveTextContent(
          formatRecordingDuration((paused ? 1 : index + 2) * 1000),
        );
        expect(f.native.stopRecording).not.toHaveBeenCalled();
        expect(f.native.startRecording).toHaveBeenCalledTimes(1);
        expect(f.native.pauseRecording).toHaveBeenCalledTimes(paused ? 1 : 0);
        expect(f.native.resumeRecording).not.toHaveBeenCalled();
        expect(f.native.getState).toHaveBeenCalledTimes(1);
        expect(f.native.getRecordingDuration).not.toHaveBeenCalled();
        expect(f.saveSource).not.toHaveBeenCalled();
      }
      await press(microphone);
      const length = paused ? 1 : steps.length + 1;
      expect(f.native.stopRecording).toHaveBeenCalledTimes(1);
      expect(f.saved).toEqual([
        Array.from({ length }, (_, index) => index + 1),
      ]);
      expect(f.saveSource).toHaveBeenCalledTimes(1);
      expect(f.saveSource).toHaveBeenCalledWith(
        expect.objectContaining({
          id: completed.id,
          startedAt: completed.startedAt,
          durationMs: length * 1000,
          fileProtection: 'complete',
          excludedFromBackup: false,
        }),
      );
      expect(
        await screen.findByTestId('recording-saved-duration'),
      ).toHaveTextContent(new RegExp(formatRecordingDuration(length * 1000)));
    } finally {
      await view.unmount();
      app.restore();
    }
  },
);
