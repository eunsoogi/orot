import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  type AppStateStatus,
} from 'react-native';
import { AppText } from '../../layout/AppText';
import { t } from '../../i18n';
import {
  AssistantAppearanceProvider,
  useAssistantAppearance,
} from '../AssistantAppearanceProvider';
import { appearanceStore } from '../appearanceStore';

/* Which settings load failures may wait for the next protected foreground
 * and which must reach the recovery screen. Synthetic values only. */

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () =>
    ({ children }: never) =>
      children,
);

const load = jest.mocked(appearanceStore.load);
const native = NativeModules as unknown as Record<string, unknown>;
let available = true;
let lifecycle: ((phase: AppStateStatus) => void)[] = [];
const settingsError = () =>
  screen.queryByText(t('assistantAppearance.loadError'));
const keychainLocked = () => Object.assign(new Error('x'), { code: '-25308' });
const configured = { avatar: 'leaf', name: null } as const;

function Content() {
  return <AppText>{`main:${useAssistantAppearance()?.value.avatar}`}</AppText>;
}

async function show() {
  await render(
    <AssistantAppearanceProvider>
      <Content />
    </AssistantAppearanceProvider>,
  );
}

async function enter(phase: AppStateStatus, protectedData: boolean) {
  await act(async () => {
    available = protectedData;
    AppState.currentState = phase;
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available: protectedData,
    });
    lifecycle.forEach(listener => listener(phase));
  });
}

beforeEach(() => {
  load.mockReset();
  available = true;
  AppState.currentState = 'active';
  lifecycle = [];
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    lifecycle.push(listener);
    return {
      remove: () => {
        lifecycle = lifecycle.filter(entry => entry !== listener);
      },
    };
  });
  native.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => available),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  native.SettingsManager = { settings: {} };
});

test('a failure while active and unlocked shows the recovery screen without rereading', async () => {
  load.mockRejectedValueOnce(new Error('Canonical database open failed'));
  await show();
  await waitFor(() => expect(settingsError()).toBeTruthy());
  await enter('active', true);
  expect(load).toHaveBeenCalledTimes(1);
  // The explicit Retry still reads again and opens the app.
  load.mockResolvedValueOnce(configured);
  await fireEvent.press(screen.getByText(t('assistantAppearance.retry')));
  await waitFor(() => expect(screen.getByText('main:leaf')).toBeTruthy());
});

test('losing protection during the read waits for the next protected foreground', async () => {
  let refuse!: (error: unknown) => void;
  load.mockImplementationOnce(
    () => new Promise((_, reject) => (refuse = reject)),
  );
  await show();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  // The device locks while the native opener still holds the attempt.
  await enter('background', false);
  await act(async () => refuse('Canonical startup owner retired'));
  expect(settingsError()).toBeNull();
  expect(screen.getByTestId('startup-surface')).toBeTruthy();
  load.mockResolvedValueOnce(configured);
  // Foreground alone is not enough while iOS still withholds protected data.
  await enter('active', false);
  expect(load).toHaveBeenCalledTimes(1);
  await enter('active', true);
  await waitFor(() => expect(screen.getByText('main:leaf')).toBeTruthy());
  expect(load).toHaveBeenCalledTimes(2);
  expect(settingsError()).toBeNull();
});

test('a Keychain lock refusal seen only in the error resumes once, then shows recovery', async () => {
  load.mockRejectedValue(keychainLocked());
  await show();
  // The app stayed active and unlocked as far as observed: one fresh read.
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(settingsError()).toBeTruthy());
  expect(load).toHaveBeenCalledTimes(2);
});

test('a stored row that cannot be read is never treated as a lock', async () => {
  const { AppearanceLoadError } = jest.requireActual(
    '../appearanceLoadDiagnostics',
  );
  load.mockRejectedValue(
    new AppearanceLoadError(
      'settings-row',
      new Error('Invalid appearance storage'),
    ),
  );
  await show();
  await waitFor(() => expect(settingsError()).toBeTruthy());
  expect(load).toHaveBeenCalledTimes(1);
});
