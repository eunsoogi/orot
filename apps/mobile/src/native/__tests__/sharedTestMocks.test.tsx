import { render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import {
  conversationExecutionNativeMock,
  protectedExecutionMock,
} from '../../../test-support/conversationExecutionNativeMock';
import { appSymbolMock } from '../../../test-support/appSymbolMock';
import {
  keychainMock,
  missingAccessibilityKeychainMock,
  resettableKeychainMock,
  readyDatabaseKeychainMock,
  writableKeychainMock,
} from '../../../test-support/keychainMock';
import {
  mockMeasureInWindow,
  measuredHost,
} from '../../../test-support/measureInWindow';
import { navigationMock } from '../../../test-support/navigationMock';
import {
  edgeSafeAreaMock,
  fixedSafeAreaMock,
  framedSafeAreaMock,
  measuredSafeAreaMock,
  safeAreaMock,
} from '../../../test-support/safeAreaMock';
import {
  secureDatabaseMock,
  checkpointDatabaseMock,
  unavailableOverviewMock,
  sourcePresenceMock,
} from '../../../test-support/secureDatabaseMock';

test.each(['one', 'two'])(
  'factory %s has no inherited calls, responses or extra ports',
  () => {
    const execution =
      conversationExecutionNativeMock().conversationExecutionNative;
    const storage = secureDatabaseMock('openLocalStorage');
    const keychain = keychainMock();
    for (const mock of [
      execution,
      storage.openLocalStorage,
      keychain.getGenericPassword,
    ]) {
      expect(mock).not.toHaveBeenCalled();
      expect(mock()).toBeUndefined();
      mock.mockReturnValueOnce('previous');
    }
    expect(storage).not.toHaveProperty('openLocalAgentMemoryDatabase');
    expect(keychain).not.toHaveProperty('setGenericPassword');
    const writable = writableKeychainMock();
    expect(writable).not.toHaveProperty('STORAGE_TYPE');
    expect(writable.setGenericPassword).not.toHaveBeenCalled();
    expect(writable.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY).toBe(
      'device-only',
    );
  },
);

test('a changing protection witness is read at access time', async () => {
  let available = true;
  const read = jest.fn(async () => available);
  const execution = protectedExecutionMock(
    () => read,
    () => available,
    true,
  );
  const first = execution.conversationExecutionNative();
  expect(first.protectedDataAvailable).toBe(read);
  expect(first.bridgeAvailable).toBe(true);
  available = false;
  expect(execution.conversationExecutionNative().bridgeAvailable).toBe(false);
  await expect(first.protectedDataAvailable!()).resolves.toBe(false);
  const repository = await sourcePresenceMock(
    id => id === 'present',
  ).openLocalStorage();
  await expect(repository.hasStoredRecordId('missing')).resolves.toBe(false);
});

test('focus stays live and symbol identity is opt-in', async () => {
  let focused = false;
  const navigation = navigationMock(() => focused);
  const readFocus = navigation.useIsFocused;
  expect(readFocus()).toBe(false);
  focused = true;
  expect(readFocus()).toBe(true);
  expect(navigation).not.toHaveProperty('NavigationContainer');
  const { AppSymbol: Hidden } = appSymbolMock();
  const { AppSymbol: Named } = appSymbolMock('symbol-');
  await render(
    <>
      <Hidden name="hidden" />
      <Named name="visible" />
    </>,
  );
  expect(screen.queryByTestId('symbol-hidden')).toBeNull();
  expect(screen.getByTestId('symbol-visible')).toBeTruthy();
});

test('fixed safe areas use independent contexts and forward an optional host', async () => {
  const inset = fixedSafeAreaMock(34);
  const flat = fixedSafeAreaMock(0, true);
  const readInsets = inset.useSafeAreaInsets;
  expect(readInsets().bottom).toBe(34);
  expect(inset.SafeAreaInsetsContext).not.toBe(flat.SafeAreaInsetsContext);
  expect(safeAreaMock().SafeAreaProvider).toBeDefined();
  await render(
    <flat.SafeAreaView testID="host">
      <View testID="child" />
    </flat.SafeAreaView>,
  );
  expect(screen.getByTestId('host')).toBeTruthy();
  expect(screen.getByTestId('child')).toBeTruthy();
});

test('measurement preserves the native receiver and restores the prototype', () => {
  const view = View as unknown as {
    prototype: { measureInWindow: (callback: jest.Mock) => void };
  };
  const original = view.prototype.measureInWindow;
  const spy = mockMeasureInWindow(function (this: { x: number }, callback) {
    callback(this.x, 2, 3, 4);
  });
  const result = jest.fn();
  try {
    view.prototype.measureInWindow.call({ x: 1 }, result);
    expect(result).toHaveBeenCalledWith(1, 2, 3, 4);
  } finally {
    spy.mockRestore();
  }
  expect(view.prototype.measureInWindow).toBe(original);
  measuredHost(callback => callback(5, 6, 7, 8)).measureInWindow(result);
  expect(result).toHaveBeenLastCalledWith(5, 6, 7, 8);
});

test('the two keychain services and checkpoint storage keep distinct contracts', async () => {
  const keys = readyDatabaseKeychainMock();
  await expect(
    keys.getGenericPassword({ service: 'initialization' }),
  ).resolves.toMatchObject({ username: 'state' });
  await expect(
    keys.getGenericPassword({ service: 'data' }),
  ).resolves.toMatchObject({ username: 'database' });
  expect(checkpointDatabaseMock()).not.toHaveProperty('readIsolatedOverview');
  const write = jest.fn();
  const first = unavailableOverviewMock(() => ({ value: 'initial' }), write);
  const repository = await first.openLocalStorage();
  await expect(repository.getSyncCheckpoint()).resolves.toEqual({
    value: 'initial',
  });
  await repository.transaction(async writer => {
    const save = writer as {
      putSyncCheckpoint(entry: { value: string }): Promise<void>;
    };
    await save.putSyncCheckpoint({ value: 'saved' });
  });
  expect(write).toHaveBeenCalledWith({ value: 'saved' });
  await expect(first.readIsolatedOverview()).resolves.toBe('unavailable');
  expect(unavailableOverviewMock().readIsolatedOverview).not.toHaveBeenCalled();
});

test('keychain variants preserve missing policy fields and isolate resets', () => {
  const first = resettableKeychainMock('device', false);
  expect(first).not.toHaveProperty('STORAGE_TYPE');
  first.resetGenericPassword('first');
  const second = resettableKeychainMock();
  expect(second.resetGenericPassword).not.toHaveBeenCalled();
  expect(second.STORAGE_TYPE?.AES_GCM_NO_AUTH).toBe('KeystoreAESGCM_NoAuth');
  const legacy = missingAccessibilityKeychainMock();
  expect(legacy.ACCESSIBLE).toEqual({});
  expect(legacy).not.toHaveProperty('resetGenericPassword');
});

test('edge hosts expose only the requested margins and read changing geometry', async () => {
  const surface = edgeSafeAreaMock();
  expect(surface).not.toHaveProperty('useSafeAreaInsets');
  const measured = measuredSafeAreaMock(34);
  const read = measured.useSafeAreaInsets;
  expect(read()).not.toBe(read());
  let right = 4;
  const frame = framedSafeAreaMock(
    { width: 466, height: 678 },
    () => ({ top: 0, right, left: 0, bottom: 34 }),
    true,
  );
  const insets = frame.useSafeAreaInsets;
  expect(insets().right).toBe(4);
  right = 12;
  expect(insets().right).toBe(12);
  await render(
    <surface.SafeAreaView edges={['top', 'bottom']} testID="margin" />,
  );
  expect(screen.getByTestId('margin').props.accessibilityHint).toBe(
    'top,bottom',
  );
});
