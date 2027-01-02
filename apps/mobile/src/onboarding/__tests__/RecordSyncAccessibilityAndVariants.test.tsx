import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

jest.mock('../../navigation/MeasuredNavigationSurface', () =>
  require('../../../test-support/safeAreaMock').framedSafeAreaMock(
    { width: 390, height: 844 },
    () => ({ top: 47, right: 0, left: 0, bottom: 34 }),
  ),
);
import { AccessibilityInfo, AppState } from 'react-native';
import * as RN from 'react-native';
import type { SharedCalendarSyncOutcome } from '../../calendar/sharedCalendarAutoSync';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { RecordSyncOnboardingScreen } from '../RecordSyncOnboardingScreen';
import { RecordSyncProgressView } from '../RecordSyncProgressView';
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

test('calendarOnly variant hides list/summary, shows 3-item guidance card, and runs 1-unit 0%->100% progress', async () => {
  jest.useFakeTimers();
  try {
    let finishCalendar!: (r: SharedCalendarSyncOutcome) => void;
    port.requestCalendarAccessAndSync.mockImplementation(
      onAccess =>
        new Promise(resolve => {
          onAccess?.('fullAccess');
          finishCalendar = resolve;
        }),
    );

    const onDone = jest.fn();
    await render(
      <NavigationMotionContext.Provider value>
        <RecordSyncOnboardingScreen
          port={port}
          features={[]}
          initialSelection={[]}
          variant="calendarOnly"
          step={1}
          totalSteps={1}
          onDone={onDone}
        />
      </NavigationMotionContext.Provider>,
    );

    expect(
      screen.getByRole('header', {
        name: '캘린더 일정을 자동으로 확인할까요?',
      }),
    ).toBeTruthy();
    expect(screen.queryByTestId('onboarding-sync-summary')).toBeNull();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByTestId('onboarding-sync-calendar-notes')).toBeTruthy();
    expect(
      screen.getByText(
        '다음 화면에서 iOS가 캘린더 접근을 물어봐요. 설정 > 권한에서 언제든 바꿀 수 있어요.',
      ),
    ).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));
    expect(port.configure).not.toHaveBeenCalled();
    expect(await screen.findByText('1개 중 0개 완료')).toBeTruthy();
    expect(
      screen.getByTestId('onboarding-sync-progress-number'),
    ).toHaveTextContent('0%');

    await act(async () => {
      finishCalendar({ status: 'synced', access: 'fullAccess' });
    });
    expect(await screen.findByText('동기화를 마쳤어요')).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      '동기화를 마쳤어요',
    );

    // Reduce Motion holds 100% for 400ms before auto-entering.
    await act(async () => {
      jest.advanceTimersByTime(420);
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(port.writeCalendarMark).toHaveBeenCalledWith('completed');
    expect(port.writeMark).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('calendarOnly declined enters immediately without progress screen', async () => {
  port.requestCalendarAccessAndSync.mockImplementation(async onAccess => {
    onAccess?.('denied');
    return { status: 'declined', access: 'denied' };
  });
  const onDone = jest.fn();
  await render(
    <RecordSyncOnboardingScreen
      port={port}
      features={[]}
      initialSelection={[]}
      variant="calendarOnly"
      step={1}
      totalSteps={1}
      onDone={onDone}
    />,
  );
  await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByTestId('onboarding-sync-progress-stage')).toBeNull();
  expect(onDone).toHaveBeenCalledTimes(1);
});

test('combined select screen names both Settings > Health data and Settings > Permissions', async () => {
  await render(
    <RecordSyncOnboardingScreen
      port={port}
      features={['steps']}
      initialSelection={['steps']}
      variant="combined"
      step={3}
      totalSteps={3}
      onDone={jest.fn()}
    />,
  );
  expect(screen.getByTestId('onboarding-sync-group-health')).toBeTruthy();
  expect(screen.getByTestId('onboarding-sync-group-calendar')).toBeTruthy();
  expect(
    screen.getByText(
      '다음 화면에서 iOS가 건강 앱 읽기 권한과 캘린더 접근을 차례로 물어봐요. 설정 > 건강 데이터와 설정 > 권한에서 언제든 바꿀 수 있어요.',
    ),
  ).toBeTruthy();
});

test('progress view falls back to outer-indicator scroll at AX5 fontScale and 320pt width', async () => {
  const spy = jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({
    width: 320,
    height: 568,
    scale: 2,
    fontScale: 2.0,
  });
  try {
    await render(
      <RecordSyncProgressView
        progress={{
          stage: 'partialFailure',
          slow: false,
          succeeded: 2,
          total: 5,
          attempt: 1,
        }}
        step={3}
        totalSteps={3}
        onEnterApp={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(screen.getByTestId('onboarding-sync-progress-scroll')).toBeTruthy();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '앱으로 들어가기' }),
    ).toBeTruthy();
  } finally {
    spy.mockRestore();
  }
});

test('keeps displayed progress intact across background and foreground transitions', async () => {
  port.getHealthKitProgress.mockReturnValue({
    phase: 'running',
    features: [
      { feature: 'bloodPressure', state: 'complete' },
      { feature: 'sleep', state: 'running' },
    ],
    succeededCount: 1,
    failedCount: 0,
  });
  port.configure.mockImplementation(
    (_selected, onAuth) =>
      new Promise(() => {
        onAuth();
      }),
  );

  await render(
    <RecordSyncOnboardingScreen
      port={port}
      features={['bloodPressure', 'sleep']}
      initialSelection={['bloodPressure', 'sleep']}
      variant="healthOnly"
      step={3}
      totalSteps={3}
      onDone={jest.fn()}
    />,
  );
  await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));
  expect(await screen.findByText('2개 중 1개 완료')).toBeTruthy();

  // Simulate app background -> active; displayed progress must never clear or reset to 0.
  await act(async () => {
    (AppState as unknown as { currentState: string }).currentState =
      'background';
    (AppState as unknown as { currentState: string }).currentState = 'active';
  });
  expect(screen.getByText('2개 중 1개 완료')).toBeTruthy();
});

test('unchecking Calendar skips EventKit permission entirely', async () => {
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
  await fireEvent.press(screen.getByTestId('onboarding-sync-feature-calendar'));
  expect(screen.getByText('선택한 항목 2 / 3')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '동기화 켜기' }));
  expect(port.requestCalendarAccessAndSync).not.toHaveBeenCalled();
  expect(await screen.findByText('동기화를 마쳤어요')).toBeTruthy();
  expect(onDone).not.toHaveBeenCalled();
});
