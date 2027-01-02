import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import type { HealthKitAutoSyncResult } from '../../healthkit/autoSync';
import { RecordSyncOnboardingScreen } from '../RecordSyncOnboardingScreen';
import {
  mockOnboardingPort,
  resetOnboardingPort,
} from '../testSupport/onboardingPortMock';

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').framedSafeAreaMock(
    { width: 390, height: 844 },
    () => ({ top: 47, right: 0, left: 0, bottom: 34 }),
  ),
);

const port = mockOnboardingPort;

beforeEach(() => {
  jest.clearAllMocks();
  resetOnboardingPort();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest
    .mocked(AccessibilityInfo.addEventListener)
    .mockReturnValue({ remove: jest.fn() });
});

test('partial failure stays below 100%, shows warning alert, and Retry skips OS permission prompts', async () => {
  port.getHealthKitProgress.mockReturnValue({
    phase: 'running',
    features: [
      { feature: 'bloodPressure', state: 'complete' },
      { feature: 'sleep', state: 'retryable' },
    ],
    succeededCount: 1,
    failedCount: 1,
  });
  port.configure.mockImplementation(async (_selected, onAuth) => {
    onAuth();
    return {
      status: 'retryable',
      attemptedFeatures: ['bloodPressure', 'sleep'],
    };
  });
  port.requestCalendarAccessAndSync.mockImplementation(async onAccess => {
    onAccess?.('fullAccess');
    return { status: 'synced', access: 'fullAccess' };
  });

  const onDone = jest.fn();
  await render(
    <RecordSyncOnboardingScreen
      port={port}
      features={['bloodPressure', 'sleep']}
      initialSelection={['bloodPressure', 'sleep']}
      variant="combined"
      step={3}
      totalSteps={3}
      onDone={onDone}
    />,
  );
  await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));

  expect(await screen.findByText('동기화를 마치지 못했어요')).toBeTruthy();
  expect(screen.getByText('3개 중 2개 완료')).toBeTruthy();
  expect(screen.getByTestId('onboarding-sync-partial-banner')).toBeTruthy();
  expect(
    screen.getByTestId('onboarding-sync-progress-status-symbol'),
  ).toBeTruthy();
  expect(
    screen.getByLabelText('기록 동기화 일부 실패').props.accessibilityValue,
  ).toEqual({ min: 0, max: 100, now: 66 });
  expect(port.writeMark).not.toHaveBeenCalledWith('completed');

  // Retry must not prompt OS permissions again.
  let finishRetry!: (r: HealthKitAutoSyncResult) => void;
  port.retryHealthKitSync.mockImplementation(
    () =>
      new Promise(resolve => {
        finishRetry = resolve;
      }),
  );
  port.syncCalendarOnly.mockResolvedValue({
    status: 'synced',
    access: 'fullAccess',
  });

  await fireEvent.press(screen.getByRole('button', { name: '다시 시도' }));
  expect(port.configure).toHaveBeenCalledTimes(1);
  expect(port.requestCalendarAccessAndSync).toHaveBeenCalledTimes(1);
  expect(port.retryHealthKitSync).toHaveBeenCalledTimes(1);
  expect(port.syncCalendarOnly).toHaveBeenCalledTimes(1);

  await act(async () => {
    finishRetry({
      status: 'complete',
      attemptedFeatures: ['bloodPressure', 'sleep'],
    });
  });
  await fireEvent.press(
    screen.getByRole('button', { name: '기다리지 않고 시작하기' }),
  );
  expect(onDone).not.toHaveBeenCalled();
});
