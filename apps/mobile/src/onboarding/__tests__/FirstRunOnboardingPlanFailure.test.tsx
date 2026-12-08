import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, NativeModules } from 'react-native';
import { AppText } from '../../layout/AppText';
import { AssistantAppearanceProvider } from '../../assistantAppearance/AssistantAppearanceProvider';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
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
  // Planning fails before any step is chosen.
  port.supportedFeatures.mockImplementation(() => {
    throw new Error('plan');
  });
});

function launch() {
  return render(
    <AssistantAppearanceProvider>
      <AppText>앱 화면</AppText>
    </AssistantAppearanceProvider>,
  );
}

test('a new user whose plan fails still gets Welcome and Assistant, not an empty screen', async () => {
  store.load.mockResolvedValue(null);
  store.save.mockResolvedValue({ avatar: 'star', name: null });
  await launch();
  await screen.findByRole('header', { name: '환영합니다' });
  expect(screen.getByLabelText('2단계 중 1단계')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: '시작하기' }));
  expect(screen.getByLabelText('2단계 중 2단계')).toBeTruthy();
  await fireEvent.press(screen.getByRole('radio', { name: '별' }));
  await fireEvent.press(
    screen.getByRole('button', { name: '설정하고 시작하기' }),
  );
  await screen.findByText('앱 화면');
  expect(screen.queryByTestId('first-run-onboarding')).toBeNull();
  expect(port.writeMark).not.toHaveBeenCalled();
  expect(port.configure).not.toHaveBeenCalled();
});

test('an existing user whose plan fails enters the app without writing', async () => {
  store.load.mockResolvedValue({ avatar: 'leaf', name: null });
  await launch();
  await screen.findByText('앱 화면');
  expect(screen.queryByTestId('first-run-onboarding')).toBeNull();
  expect(port.writeMark).not.toHaveBeenCalled();
});
