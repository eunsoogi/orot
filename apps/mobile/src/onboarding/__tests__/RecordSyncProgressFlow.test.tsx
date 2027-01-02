import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').framedSafeAreaMock(
    { width: 390, height: 844 },
    () => ({ top: 47, right: 0, left: 0, bottom: 34 }),
  ),
);
import { AccessibilityInfo } from 'react-native';
import type { SharedCalendarSyncOutcome } from '../../calendar/sharedCalendarAutoSync';
import type { HealthKitAutoSyncConfigurationResult } from '../../healthkit/autoSyncSettings';
import {
  HEALTHKIT_SYNC_SCREEN_WAIT_MS,
  type HealthKitSyncProgress,
  type HealthKitSyncProgressListener,
} from '../../healthkit/syncProgress';
import { RecordSyncOnboardingScreen } from '../RecordSyncOnboardingScreen';
import {
  mockOnboardingPort,
  resetOnboardingPort,
} from '../testSupport/onboardingPortMock';

const port = mockOnboardingPort;

beforeEach(() => {
  jest.clearAllMocks();
  resetOnboardingPort();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest
    .mocked(AccessibilityInfo.addEventListener)
    .mockReturnValue({ remove: jest.fn() });
});

async function renderCombined(onDone = jest.fn()) {
  const view = await render(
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
  return { view, onDone };
}

test('requests HealthKit before Calendar sequentially and tracks real unit counts without timer fake-fills', async () => {
  jest.useFakeTimers();
  try {
    const order: string[] = [];
    let authHealth!: () => void;
    let finishHealth!: (r: HealthKitAutoSyncConfigurationResult) => void;
    let finishCalendar!: (r: SharedCalendarSyncOutcome) => void;
    let listener: HealthKitSyncProgressListener | null = null;

    port.subscribeHealthKitProgress.mockImplementation(fn => {
      listener = fn;
      return () => {
        listener = null;
      };
    });
    port.getHealthKitProgress.mockReturnValue({
      phase: 'preparing',
      features: [],
      succeededCount: 0,
      failedCount: 0,
    });
    port.configure.mockImplementation(
      (_selected, onAuth) =>
        new Promise(resolve => {
          order.push('health:start');
          authHealth = () => {
            order.push('health:authorized');
            onAuth();
          };
          finishHealth = resolve;
        }),
    );
    port.requestCalendarAccessAndSync.mockImplementation(
      onAccess =>
        new Promise(resolve => {
          order.push('calendar:start');
          onAccess?.('fullAccess');
          finishCalendar = resolve;
        }),
    );

    const { onDone } = await renderCombined();
    await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));
    expect(order).toEqual(['health:start']);
    expect(port.requestCalendarAccessAndSync).not.toHaveBeenCalled();

    await act(async () => {
      authHealth();
    });
    expect(order).toEqual([
      'health:start',
      'health:authorized',
      'calendar:start',
    ]);

    // Preparing state while prior automatic run is still active.
    expect(await screen.findByText('준비하고 있어요')).toBeTruthy();
    expect(
      screen.getByTestId('onboarding-sync-progress-number'),
    ).toHaveTextContent('…');

    // Passing time without unit completion must never increment percentage.
    await act(async () => {
      jest.advanceTimersByTime(10_000);
    });
    expect(
      screen.getByTestId('onboarding-sync-progress-number'),
    ).toHaveTextContent('…');

    // Emit 1 of 3 units completed (bloodPressure).
    const runningSnapshot: HealthKitSyncProgress = {
      phase: 'running',
      features: [
        { feature: 'bloodPressure', state: 'complete' },
        { feature: 'sleep', state: 'running' },
      ],
      succeededCount: 1,
      failedCount: 0,
    };
    await act(async () => {
      listener?.(runningSnapshot, {
        type: 'featureSettled',
        feature: 'bloodPressure',
        outcome: 'complete',
      });
    });
    expect(screen.getByText('3개 중 1개 완료')).toBeTruthy();
    expect(
      screen.getByLabelText('기록 동기화 중').props.accessibilityValue,
    ).toEqual({ min: 0, max: 100, now: 33 });

    // 30s threshold switches to slow-wait copy and primary Enter App button without failing or auto-leaving.
    await act(async () => {
      jest.advanceTimersByTime(HEALTHKIT_SYNC_SCREEN_WAIT_MS);
    });
    expect(
      screen.getByText(
        '기록이 많아 시간이 더 걸리고 있어요. 먼저 시작해도 동기화는 계속돼요.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '앱으로 들어가기' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('onboarding-sync-partial-banner')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();

    // Finish remaining units -> 100% then auto-enter after <= 1s.
    await act(async () => {
      finishHealth({
        status: 'complete',
        attemptedFeatures: ['bloodPressure', 'sleep'],
      });
      finishCalendar({ status: 'synced', access: 'fullAccess' });
    });
    expect(await screen.findByText('동기화를 마쳤어요')).toBeTruthy();
    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('Start without waiting enters immediately and calendar denial continues HealthKit without extra prompt', async () => {
  port.configure.mockImplementation(
    (_selected, onAuth) =>
      new Promise(() => {
        onAuth();
      }),
  );
  port.requestCalendarAccessAndSync.mockImplementation(async onAccess => {
    onAccess?.('denied');
    return { status: 'declined', access: 'denied' };
  });

  const { onDone } = await renderCombined();
  await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));

  // Calendar was declined -> total is 2 (HealthKit only), no nagging alert.
  expect(await screen.findByText('2개 중 0개 완료')).toBeTruthy();
  await fireEvent.press(
    screen.getByRole('button', { name: '기다리지 않고 시작하기' }),
  );
  await act(async () => {
    await Promise.resolve();
  });
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(port.writeMark).toHaveBeenLastCalledWith('completed');
  expect(port.writeCalendarMark).toHaveBeenLastCalledWith('completed');
});
