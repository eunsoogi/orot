import { act, render, screen, waitFor } from '@testing-library/react-native';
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
import { startupMigrationProgress } from '../../storage/startupMigrationProgress';

/* Lifetime and unknown-protection boundaries of the settings load: an
 * unmounted provider releases its observers and stays silent, and an
 * unreadable protected-data state never holds the loading screen forever.
 * Synthetic values only. */

jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock(
  '../../layout/SafeAreaLayout',
  () =>
    ({ children }: never) =>
      children,
);

const load = jest.mocked(appearanceStore.load);
const native = NativeModules as unknown as Record<string, unknown>;
const prevSettingsManager = native.SettingsManager;
const prevConversationModule = native.ConversationExecutionModule;
let lifecycle: ((phase: AppStateStatus) => void)[] = [];
const settingsError = () =>
  screen.queryByText(t('assistantAppearance.loadError'));
const keychainLocked = () => Object.assign(new Error('x'), { code: '-25308' });

function Content() {
  return <AppText>{`main:${useAssistantAppearance()?.value.avatar}`}</AppText>;
}

async function show() {
  return render(
    <AssistantAppearanceProvider>
      <Content />
    </AssistantAppearanceProvider>,
  );
}

async function enter(phase: AppStateStatus, protectedData: boolean) {
  await act(async () => {
    AppState.currentState = phase;
    DeviceEventEmitter.emit('ConversationExecutionChanged', {
      kind: 'protectedData',
      available: protectedData,
    });
    lifecycle.slice().forEach(listener => listener(phase));
  });
}

beforeEach(() => {
  load.mockReset();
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
    protectedDataAvailable: jest.fn(async () => true),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  native.SettingsManager = { settings: {} };
});

afterEach(() => {
  jest.restoreAllMocks();
  DeviceEventEmitter.removeAllListeners('ConversationExecutionChanged');
  native.SettingsManager = prevSettingsManager;
  native.ConversationExecutionModule = prevConversationModule;
});

test('unmounting during the read releases every observer and settles silently', async () => {
  native.SettingsManager = {
    settings: { OROT_STORAGE_DIAGNOSTICS: 'enabled' },
  };
  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  const readAvailMock = jest.fn(async () => true);
  native.ConversationExecutionModule = {
    protectedDataAvailable: readAvailMock,
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };

  let activeMigrationSubscribers = 0;
  const origSubscribe = startupMigrationProgress.subscribe.bind(
    startupMigrationProgress,
  );
  jest
    .spyOn(startupMigrationProgress, 'subscribe')
    .mockImplementation(listener => {
      activeMigrationSubscribers += 1;
      const unsub = origSubscribe(listener);
      return () => {
        activeMigrationSubscribers -= 1;
        unsub();
      };
    });

  let rejectLoad!: (err: unknown) => void;
  load.mockImplementationOnce(
    () => new Promise((_, reject) => (rejectLoad = reject)),
  );
  const view = await show();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));

  expect(lifecycle.length).toBe(1);
  expect(DeviceEventEmitter.listenerCount('ConversationExecutionChanged')).toBe(
    1,
  );
  expect(activeMigrationSubscribers).toBeGreaterThanOrEqual(1);

  await view.unmount();

  expect(lifecycle.length).toBe(0);
  expect(DeviceEventEmitter.listenerCount('ConversationExecutionChanged')).toBe(
    0,
  );
  expect(activeMigrationSubscribers).toBe(0);

  const availCallsAfterUnmount = readAvailMock.mock.calls.length;
  const errorsAfterUnmount = errorSpy.mock.calls.length;
  await act(async () => {
    rejectLoad(new Error('late reject after unmount'));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(readAvailMock.mock.calls.length).toBe(availCallsAfterUnmount);
  expect(errorSpy.mock.calls.length).toBe(errorsAfterUnmount);
});

test('an unreadable protection state after an active Keychain refusal reaches recovery', async () => {
  native.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => {
      throw new Error('bridge failure');
    }),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  load.mockRejectedValue(keychainLocked());
  await show();
  await act(async () => Promise.resolve());
  await enter('active', true);
  await waitFor(() => expect(settingsError()).toBeTruthy(), { timeout: 1500 });
  expect(load).toHaveBeenCalledTimes(2);
});

test('an unknown protection state after a background launch resumes in the foreground', async () => {
  AppState.currentState = 'background';
  native.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => undefined),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  load
    .mockRejectedValueOnce(keychainLocked())
    .mockResolvedValueOnce({ avatar: 'leaf', name: null });
  await show();
  await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
  await act(async () => Promise.resolve());
  await enter('active', true);
  await waitFor(() => expect(screen.getByText('main:leaf')).toBeTruthy(), {
    timeout: 1500,
  });
});
