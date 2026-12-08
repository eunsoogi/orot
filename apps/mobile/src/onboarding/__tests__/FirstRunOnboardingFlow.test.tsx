import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, NativeModules } from 'react-native';
import { AppText } from '../../layout/AppText';
import { AssistantAppearanceProvider } from '../../assistantAppearance/AssistantAppearanceProvider';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
import type { HealthKitAutoSyncConfigurationResult } from '../../healthkit/autoSyncSettings';
import {
  mockOnboardingPort,
  resetOnboardingPort,
} from '../testSupport/onboardingPortMock';

jest.mock('../../assistantAppearance/appearanceStore', () => ({
  appearanceStore: { load: jest.fn(), save: jest.fn(), clear: jest.fn() },
}));
jest.mock('../recordSyncOnboardingPort', () => ({
  ...jest.requireActual('../recordSyncOnboardingPort'),
  recordSyncOnboardingPort: jest.requireActual(
    '../testSupport/onboardingPortMock',
  ).mockOnboardingPort,
}));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () =>
    ({ children }: { children: React.ReactNode }) =>
      children,
);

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

test('a new install shows Welcome, Assistant and Record Sync in order and enters when the access sheet returns', async () => {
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
  expect(screen.queryByText('함께할 비서를 골라주세요')).toBeNull();
  // Welcome asks for nothing and stores nothing.
  expect(port.writeMark).not.toHaveBeenCalled();
  expect(port.configure).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));

  expect(screen.getByLabelText('3단계 중 2단계')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '건너뛰기' })).toBeNull();
  expect(
    screen.getByRole('button', { name: '설정하고 계속하기' }).props
      .accessibilityState.disabled,
  ).toBe(true);
  await chooseAssistant('설정하고 계속하기');

  await screen.findByRole('header', {
    name: '건강 앱 기록을 자동으로 가져올까요?',
  });
  expect(screen.getByLabelText('3단계 중 3단계')).toBeTruthy();
  // The app behind the step is mounted but hidden from touch and VoiceOver.
  expect(screen.queryByText('앱 화면')).toBeNull();
  const boxes = screen.getAllByRole('checkbox');
  expect(boxes).toHaveLength(9);
  for (const box of boxes) expect(box).toBeChecked();
  expect(screen.getByText('선택한 항목 9 / 9')).toBeTruthy();

  const enable = screen.getByRole('button', { name: '동기화 켜기' });
  await fireEvent.press(enable);
  await fireEvent.press(enable);
  expect(port.configure).toHaveBeenCalledTimes(1);
  expect(port.configure.mock.calls[0]?.[0]).toHaveLength(9);
  expect(port.writeMark.mock.calls).toEqual([['pending']]);
  expect(screen.getByRole('button', { name: '나중에 하기' })).toBeDisabled();

  // The sheet returned; the first import is still running.
  authorize();
  await screen.findByText('앱 화면');
  expect(screen.queryByTestId('first-run-onboarding')).toBeNull();
  expect(port.writeMark.mock.calls).toEqual([['pending'], ['completed']]);
  finishImport({ status: 'complete', attemptedFeatures: [] });
  expect(port.configure).toHaveBeenCalledTimes(1);
});

test('a device without Health app records shows two steps and the original start label', async () => {
  port.isHealthDataAvailable.mockResolvedValue(false);
  store.load.mockResolvedValue(null);
  store.save.mockResolvedValue({ avatar: 'star', name: null });
  await launch();
  await screen.findByLabelText('2단계 중 1단계');
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(screen.getByLabelText('2단계 중 2단계')).toBeTruthy();
  await chooseAssistant('설정하고 시작하기');
  await screen.findByText('앱 화면');
  expect(screen.queryByText('건강 앱 기록을 자동으로 가져올까요?')).toBeNull();
  expect(port.writeMark).not.toHaveBeenCalled();
});

test('an existing user with every category off sees Record Sync alone, and Later asks nothing', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: '오롯' });
  await launch();
  await screen.findByRole('header', {
    name: '건강 앱 기록을 자동으로 가져올까요?',
  });
  expect(screen.queryByText('환영합니다')).toBeNull();
  expect(screen.queryByText('함께할 비서를 골라주세요')).toBeNull();
  expect(screen.queryByTestId('onboarding-step-indicator')).toBeNull();
  await fireEvent.press(screen.getByRole('button', { name: '나중에 하기' }));
  await screen.findByText('앱 화면');
  expect(port.writeMark.mock.calls).toEqual([['completed']]);
  expect(port.configure).not.toHaveBeenCalled();
  expect(store.save).not.toHaveBeenCalled();
});

test('an existing user who already opted in sees no onboarding', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  port.readSelection.mockResolvedValue(['steps']);
  await launch();
  await screen.findByText('앱 화면');
  expect(screen.queryByText('건강 앱 기록을 자동으로 가져올까요?')).toBeNull();
  expect(port.writeMark.mock.calls).toEqual([['completed']]);
});

test('removing every category disables Enable and explains why', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  await launch();
  await screen.findByText('선택한 항목 9 / 9');
  for (const box of screen.getAllByRole('checkbox')) await fireEvent.press(box);
  expect(screen.getByText('선택한 항목 0 / 9')).toBeTruthy();
  expect(screen.getByText('가져올 기록을 하나 이상 골라 주세요.')).toBeTruthy();
  const enable = screen.getByRole('button', { name: '동기화 켜기' });
  expect(enable).toBeDisabled();
  await fireEvent.press(enable);
  expect(port.configure).not.toHaveBeenCalled();
  expect(port.writeMark).not.toHaveBeenCalled();
  expect(
    screen.getByRole('button', { name: '나중에 하기' }),
  ).not.toBeDisabled();
});

test.each([
  [
    'the selection cannot be saved',
    { status: 'selection_save_failed', attemptedFeatures: [] },
    '선택한 자동 동기화 설정을 저장하지 못했어요. 다시 시도해 주세요.',
  ],
  [
    'the access request or sync fails after saving',
    { status: 'retryable', attemptedFeatures: [] },
    '설정은 저장했지만 동기화하지 못했어요.',
  ],
] as const)(
  'stays on Record Sync when %s and can retry or leave',
  async (_name, result, message) => {
    store.load.mockResolvedValue({ avatar: 'leaf', name: null });
    port.configure.mockResolvedValueOnce(result);
    await launch();
    await fireEvent.press(
      await screen.findByRole('button', { name: '동기화 켜기' }),
    );
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByText('앱 화면')).toBeNull();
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
  expect(screen.queryByText('환영합니다')).toBeNull();
  expect(screen.queryByText('함께할 비서를 골라주세요')).toBeNull();
  expect(screen.queryByTestId('first-run-onboarding')).toBeNull();
  expect(port.isHealthDataAvailable).not.toHaveBeenCalled();
  expect(port.readMark).not.toHaveBeenCalled();
});
