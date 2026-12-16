import './mocks/backupReady';
import './mocks/bloodPressureImport';
import './mocks/observationImport';
import './mocks/safeArea';
import { render, fireEvent, screen } from '@testing-library/react-native';
import {
  Appearance,
  DeviceEventEmitter,
  Settings,
  useColorScheme,
} from 'react-native';
import App from '../App';
import { createAppointmentStore } from './appointmentStore';
import { AppText } from '../src/layout/AppText';

jest.mock('react-native/Libraries/Settings/NativeSettingsManager', () => ({
  getConstants: () => ({ settings: {} }),
  setValues: jest.fn(),
}));

jest.mock('react-native/Libraries/Utilities/useColorScheme', () =>
  jest.requireActual('react-native/Libraries/Utilities/useColorScheme'),
);

jest.mock('react-native/Libraries/Utilities/NativeAppearance', () => ({
  __esModule: true,
  default: {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    getColorScheme: () => mockEffectiveScheme(),
    setColorScheme: (style: 'auto' | 'light' | 'dark') => {
      mockAppearance = style;
      mockNotifyAppearance();
    },
  },
}));

export const key = 'orot.app.display-mode.v1';
let mockSystem: () => 'light' | 'dark';
let mockAppearance: 'light' | 'dark' | 'auto';

function mockEffectiveScheme() {
  return mockAppearance === 'auto' ? mockSystem() : mockAppearance;
}

export function mockNotifyAppearance() {
  DeviceEventEmitter.emit('appearanceChanged', {
    colorScheme: mockEffectiveScheme(),
  });
}

function ThemeObserver() {
  return (
    <AppText testID="current-app-color-scheme">{useColorScheme()}</AppText>
  );
}

export function resetDisplayMode(state: {
  system(): 'light' | 'dark';
  read(): unknown;
  store(value: unknown): void;
}) {
  mockSystem = state.system;
  mockAppearance = 'auto';
  mockNotifyAppearance();
  jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
  jest
    .spyOn(Settings, 'get')
    .mockImplementation(name => (name === key ? state.read() : undefined));
  jest.spyOn(Settings, 'set').mockImplementation(values => {
    state.store(key in values ? values[key] : undefined);
  });
  jest.spyOn(Appearance, 'setColorScheme');
}

afterEach(() => jest.restoreAllMocks());

export async function mountDisplayMode() {
  const appointments = createAppointmentStore();
  const mounted = await render(
    <>
      <ThemeObserver />
      <App
        loadAppointments={async () => appointments.repository}
        loadRecordings={async () => []}
      />
    </>,
  );
  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await fireEvent.press(screen.getByRole('button', { name: '화면 모드' }));
  return mounted;
}
