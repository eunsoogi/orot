import '../../../test-support/mocks/hiddenSymbols';
import '../testSupport/mockFirstRunPorts';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, NativeModules } from 'react-native';
import { AppText } from '../../layout/AppText';
import { AssistantAppearanceProvider } from '../../assistantAppearance/AssistantAppearanceProvider';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
import type { HealthKitAutoSyncConfigurationResult } from '../../healthkit/autoSyncSettings';
import {
  mockOnboardingPort,
  resetOnboardingPort,
} from '../testSupport/onboardingPortMock';

const store = jest.mocked(appearanceStore);
const port = mockOnboardingPort;
const nativeModules = NativeModules as unknown as Record<string, unknown>;

beforeEach(() => {
  jest.resetAllMocks();
  resetOnboardingPort();
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockResolvedValue(false);
  jest
    .mocked(AccessibilityInfo.addEventListener)
    .mockReturnValue({ remove: jest.fn() });
  nativeModules.SettingsManager = { settings: {} };
});

function launch() {
  return render(
    <AssistantAppearanceProvider>
      <AppText>앱 화면</AppText>
    </AssistantAppearanceProvider>,
  );
}

async function chooseAssistant(button: string) {
  await fireEvent.press(screen.getByRole('radio', { name: '별' }));
  await fireEvent.press(screen.getByRole('button', { name: button }));
}

test('a new install shows Welcome, Assistant and combined Record Sync, then completes initial sync', async () => {
  jest.useFakeTimers();
  try {
    store.load.mockResolvedValue(null);
    store.save.mockResolvedValue({ avatar: 'star', name: null });
    let authorize!: () => void;
    let finishImport!: (value: HealthKitAutoSyncConfigurationResult) => void;
    port.configure.mockImplementation(
      (_selected, onAuthorizationCompleted) =>
        new Promise(resolve => {
          authorize = onAuthorizationCompleted;
          finishImport = resolve;
        }),
    );
    await launch();
    await screen.findByRole('header', { name: '환영합니다' });
    expect(screen.getByLabelText('3단계 중 1단계')).toBeTruthy();
    expect(port.writeMark).not.toHaveBeenCalled();
    expect(port.configure).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));

    expect(screen.getByLabelText('3단계 중 2단계')).toBeTruthy();
    await chooseAssistant('설정하고 계속하기');

    await screen.findByRole('header', {
      name: '건강 앱 기록과 캘린더 일정을 가져올까요?',
    });
    expect(screen.getByLabelText('3단계 중 3단계')).toBeTruthy();
    expect(screen.queryByText('앱 화면')).toBeNull();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(10);
    for (const box of boxes) expect(box).toBeChecked();
    expect(screen.getByText('선택한 항목 10 / 10')).toBeTruthy();

    const enable = screen.getByRole('button', { name: '동기화 켜기' });
    await fireEvent.press(enable);
    await fireEvent.press(enable);
    expect(port.configure).toHaveBeenCalledTimes(1);
    expect(port.configure.mock.calls[0]?.[0]).toHaveLength(9);
    expect(port.writeMark.mock.calls).toEqual([['pending']]);

    await act(async () => {
      authorize();
    });
    await screen.findByTestId('onboarding-sync-progress-stage');
    expect(port.requestCalendarAccessAndSync).toHaveBeenCalledTimes(1);
    expect(port.writeMark).not.toHaveBeenCalledWith('completed');

    await act(async () => {
      finishImport({ status: 'complete', attemptedFeatures: [] });
    });
    expect(await screen.findByText('동기화를 마쳤어요')).toBeTruthy();

    await act(async () => {
      jest.advanceTimersByTime(650);
    });
    await screen.findByText('앱 화면');
    expect(screen.queryByTestId('first-run-onboarding')).toBeNull();
    expect(port.writeMark.mock.calls).toEqual([['pending'], ['completed']]);
    expect(port.writeCalendarMark.mock.calls).toEqual([['completed']]);
  } finally {
    jest.useRealTimers();
  }
});

test('a device without HealthKit and with decided Calendar shows two steps', async () => {
  port.isHealthDataAvailable.mockResolvedValue(false);
  port.readCalendarAccess.mockResolvedValue('denied');
  store.load.mockResolvedValue(null);
  store.save.mockResolvedValue({ avatar: 'star', name: null });
  await launch();
  await screen.findByLabelText('2단계 중 1단계');
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(screen.getByLabelText('2단계 중 2단계')).toBeTruthy();
  await chooseAssistant('설정하고 시작하기');
  await screen.findByText('앱 화면');
  expect(port.writeMark).not.toHaveBeenCalled();
});

test('an existing user with every category off sees combined Record Sync alone, and Later asks nothing', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: '오롯' });
  await launch();
  await screen.findByRole('header', {
    name: '건강 앱 기록과 캘린더 일정을 가져올까요?',
  });
  expect(screen.queryByTestId('onboarding-step-indicator')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '나중에 하기' }));
  await screen.findByText('앱 화면');
  expect(port.writeMark.mock.calls).toEqual([['completed']]);
  expect(port.writeCalendarMark.mock.calls).toEqual([['completed']]);
  expect(port.configure).not.toHaveBeenCalled();
  expect(port.requestCalendarAccessAndSync).not.toHaveBeenCalled();
});

test('an existing user who already opted in and decided Calendar sees no onboarding', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  port.readSelection.mockResolvedValue(['steps']);
  port.readCalendarAccess.mockResolvedValue('fullAccess');
  await launch();
  await screen.findByText('앱 화면');
  expect(port.writeMark.mock.calls).toEqual([['completed']]);
  expect(port.writeCalendarMark.mock.calls).toEqual([['completed']]);
});

test('removing every category disables Enable and explains why', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  await launch();
  await screen.findByText('선택한 항목 10 / 10');
  for (const box of screen.getAllByRole('checkbox')) await fireEvent.press(box);
  expect(screen.getByText('선택한 항목 0 / 10')).toBeTruthy();
  expect(screen.getByText('항목을 하나 이상 골라 주세요.')).toBeTruthy();
  const enable = screen.getByRole('button', { name: '동기화 켜기' });
  expect(enable).toBeDisabled();
  await fireEvent.press(enable);
  expect(port.configure).not.toHaveBeenCalled();
});

test.each([
  [
    'the selection cannot be saved',
    { status: 'selection_save_failed', attemptedFeatures: [] },
    '선택한 자동 동기화 설정을 저장하지 못했어요. 다시 시도해 주세요.',
  ],
  [
    'the access request fails after saving',
    { status: 'retryable', attemptedFeatures: [] },
    '설정은 저장했지만 동기화하지 못했어요.',
  ],
] as const)(
  'stays on Record Sync when %s and does not ask Calendar',
  async (_name, result, message) => {
    store.load.mockResolvedValue({ avatar: 'leaf', name: null });
    port.configure.mockResolvedValueOnce(result);
    await launch();
    await fireEvent.press(
      await screen.findByRole('button', { name: '동기화 켜기' }),
    );
    expect(await screen.findByText(message)).toBeTruthy();
    expect(port.requestCalendarAccessAndSync).not.toHaveBeenCalled();
    expect(port.writeMark).not.toHaveBeenCalledWith('completed');
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: '나중에 하기' }));
    await screen.findByText('앱 화면');
    expect(port.writeMark).toHaveBeenLastCalledWith('completed');
  },
);

test('a failed pending write is reported as a save failure without asking for access', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  port.writeMark.mockRejectedValueOnce(new Error('write'));
  await launch();
  await fireEvent.press(
    await screen.findByRole('button', { name: '동기화 켜기' }),
  );
  expect(
    await screen.findByText(
      '선택한 자동 동기화 설정을 저장하지 못했어요. 다시 시도해 주세요.',
    ),
  ).toBeTruthy();
  expect(port.configure).not.toHaveBeenCalled();
});

test('relaunching after the app closed during the access sheet shows the saved choice', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  port.readMark.mockResolvedValue('pending');
  port.readCalendarMark.mockResolvedValue('completed');
  port.readSelection.mockResolvedValue(['sleep', 'steps']);
  await launch();
  await screen.findByText('선택한 항목 2 / 9');
  expect(screen.getByRole('checkbox', { name: '수면' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: '혈압' })).not.toBeChecked();
});

test.each([
  [
    'an unreadable appearance shows the recovery screen, not onboarding',
    new Error('read'),
    '비서 설정을 불러오지 못했어요.',
  ],
  [
    'a missing database file shows the stored data recovery screen, not onboarding',
    Object.assign(new Error('missing'), {
      code: 'EXISTING_DATABASE_FILE_MISSING',
    }),
    undefined,
  ],
] as const)('%s', async (_name, error, text) => {
  store.load.mockRejectedValue(error);
  await launch();
  if (text) await screen.findByText(text);
  else await screen.findByTestId('startup-stored-data-start');
  expect(screen.queryByTestId('first-run-onboarding')).toBeNull();
  expect(port.isHealthDataAvailable).not.toHaveBeenCalled();
});
