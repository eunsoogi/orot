import '../../../test-support/mocks/hiddenSymbols';
import {
  device,
  KEY_SERVICE,
  MARKER_SERVICE,
  resetDevice,
  setKey,
  setMarker,
  SURVIVING_KEY,
} from '../../storage/testSupport/startupDeviceFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert, AppState, Linking, NativeModules } from 'react-native';
import { installDisplayTransitions } from '../../../test-support/displayTransitions';
import { t } from '../../i18n';
import { AssistantAppearanceProvider } from '../AssistantAppearanceProvider';
import { ICLOUD_RESTORE_GUIDE_URL } from '../../appEntry/StartupStoredDataRecoveryScreen';

/* The test iPhone's state: no `orot-secure.db` in a new container while iOS
 * kept the Keychain key and marker. The real secure open, first-run path and
 * migrations run; the native driver, Keychain and file state are simulated. */

jest.setTimeout(60_000);
jest.mock('../appearanceStore', () => {
  const actual = jest.requireActual('../appearanceStore');
  return {
    ...actual,
    appearanceStore: actual.createAppearanceStore(() =>
      require('../../storage/secureDatabase').openLocalAgentMemoryDatabase(),
    ),
  };
});
jest.mock('../../layout/SafeAreaLayout', () => {
  const { createElement } = require('react') as typeof import('react');
  const { View } = require('react-native') as typeof import('react-native');
  return (p: { children: never; scrollTestID?: string }) =>
    createElement(View, { testID: p.scrollTestID }, p.children);
});

const { keychain } = device;
const native = NativeModules as unknown as Record<string, unknown>;

const transitions = installDisplayTransitions();
beforeEach(() => {
  jest.clearAllMocks();
  resetDevice();
  AppState.currentState = 'active';
  native.ConversationExecutionModule = {
    protectedDataAvailable: jest.fn(async () => true),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  native.SettingsManager = { settings: {} };
});
afterEach(resetDevice);

/** Opens the system confirmation; nothing may have changed yet. */
async function askStartFresh() {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => {
    fireEvent.press(screen.getByTestId('startup-stored-data-start'));
  });
  expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  return alert;
}

/** Opens the system confirmation and presses its destructive button. */
async function confirmStartFresh() {
  const buttons = (await askStartFresh()).mock.calls[0]?.[2] ?? [];
  await act(async () => {
    buttons.find(b => b.style === 'destructive')?.onPress?.();
  });
}

/** Leaving, locking and returning neither change the screen nor read again,
 * and checking again opens, creates and writes nothing. */
async function stayAndCheckAgain(title: string) {
  const shown = screen.toJSON();
  device.getDatabaseFileState.mockClear();
  await transitions(() => expect(screen.toJSON()).toEqual(shown));
  expect(device.getDatabaseFileState).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('startup-stored-data-check'));
  await waitFor(() => screen.getByText(title));
  expect(device.getDatabaseFileState).toHaveBeenCalled();
  expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  expect(device.openNative).not.toHaveBeenCalledWith('first-install');
  expect(device.open).not.toHaveBeenCalled();
}

async function launch() {
  await render(
    <AssistantAppearanceProvider>{null}</AssistantAppearanceProvider>,
  );
  await waitFor(
    () =>
      expect(screen.getByTestId('startup-stored-data-recovery')).toBeTruthy(),
    { timeout: 20_000 },
  );
}

test.each([
  ['a ready marker', 'ready'],
  ['no marker', null],
] as const)(
  'a missing database with a surviving key and %s puts the iCloud restore first',
  async (_, marker) => {
    if (marker === null) setMarker(null);
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await launch();
    expect(screen.queryByText(t('assistantAppearance.loadError'))).toBeNull();
    expect(
      screen.getByText(t('storageRecovery.fileMissing.title')),
    ).toBeTruthy();
    for (const key of [
      'storageRecovery.check.body',
      'storageRecovery.restore.body',
      'storageRecovery.warning',
    ] as const)
      expect(screen.getByText(t(key))).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('startup-stored-data-restore-guide'));
    });
    expect(open).toHaveBeenCalledWith(ICLOUD_RESTORE_GUIDE_URL);
    expect(screen.getByTestId('startup-recovery-code')).toHaveTextContent(
      /storage-open\/native-open\/DATABASE_FILE_MISSING\/-\/ExistingDatabaseFileMissingError\/[0-9a-f]{8}/,
    );
    // Checking again with the same files stays on this screen, and nothing
    // was created, replaced or removed.
    await act(async () => {
      fireEvent.press(screen.getByTestId('startup-stored-data-check'));
    });
    await waitFor(() =>
      expect(screen.getByTestId('startup-stored-data-recovery')).toBeTruthy(),
    );
    expect(keychain.setGenericPassword).not.toHaveBeenCalled();
    expect(device.openNative).not.toHaveBeenCalled();
    expect(device.items.get(KEY_SERVICE)?.password).toBe(SURVIVING_KEY);
  },
);

test('a database that appeared before the confirmation is never replaced', async () => {
  await launch();
  // A restore finished meanwhile: the file is present again.
  device.fileState = 'present';
  await confirmStartFresh();
  await waitFor(() =>
    expect(
      screen.getByText(t('storageRecovery.startFreshFailed')),
    ).toBeTruthy(),
  );
  expect(keychain.setGenericPassword).not.toHaveBeenCalled();
  expect(device.items.get(MARKER_SERVICE)?.password).toBe('ready');
  expect(device.openNative).not.toHaveBeenCalledWith('first-install');
});

test('a partial store offers checking again but never starting fresh', async () => {
  device.fileState = 'partial';
  await launch();
  const title = t('storageRecovery.partial.title');
  expect(screen.getByText(title)).toBeTruthy();
  expect(screen.getByText(t('storageRecovery.restore.body'))).toBeTruthy();
  expect(screen.queryByTestId('startup-stored-data-start')).toBeNull();
  await stayAndCheckAgain(title);
});

test('a store without its key keeps everything until a fresh start is confirmed', async () => {
  device.fileState = 'present';
  setMarker(null);
  device.items.delete(KEY_SERVICE);
  await launch();
  const title = t('storageRecovery.keyMissing.title');
  expect(
    screen.getByText(t('storageRecovery.keyMissing.moved.body')),
  ).toBeTruthy();
  await stayAndCheckAgain(title);
  // Cancel is a button without an action: nothing is moved or written.
  const alert = await askStartFresh();
  const [, body, buttons] = alert.mock.calls[0]!;
  expect(body).toBe(t('storageRecovery.confirm.keyMissingBody'));
  expect(buttons?.[0]).toEqual({
    text: t('storageRecovery.cancel'),
    style: 'cancel',
  });
  expect(device.setDatabaseAsideWithoutKey).not.toHaveBeenCalled();
  expect(device.items.size).toBe(0);
  // A move that fails keeps the file and the screen, and says so.
  device.setDatabaseAsideWithoutKey.mockRejectedValueOnce(new Error('x'));
  await act(async () => buttons?.[1]?.onPress?.());
  await screen.findByText(t('storageRecovery.startFreshFailed'));
  expect(screen.getByText(title)).toBeTruthy();
  expect(device.items.size).toBe(0);
  expect(device.openNative).not.toHaveBeenCalledWith('first-install');
  // A key that turned up opens its records instead of starting fresh.
  setKey();
  const reads = device.getDatabaseFileState.mock.calls.length;
  device.openNative.mockRejectedValue(new Error('synthetic records'));
  await act(async () => buttons?.[1]?.onPress?.());
  await waitFor(() =>
    expect(device.getDatabaseFileState.mock.calls.length).toBeGreaterThan(
      reads,
    ),
  );
  expect(device.setDatabaseAsideWithoutKey).toHaveBeenCalledTimes(1);
  expect(device.openNative).not.toHaveBeenCalledWith('first-install');
});

// Last: a successful open stays cached for the rest of this module.
test('starting fresh needs one confirmation, keeps the key, and opens setup on a new database', async () => {
  await launch();
  await confirmStartFresh();
  // A fresh database starts first-run onboarding from Welcome.
  const start = 'onboarding-welcome-start';
  await waitFor(() => screen.getByTestId(start), { timeout: 20_000 });
  await fireEvent.press(screen.getByTestId(start));
  expect(screen.getByText(t('assistantAppearance.start'))).toBeTruthy();
  // Only the device-only marker was written; the surviving key was reused.
  expect(
    keychain.setGenericPassword.mock.calls.map(call => call[2].service),
  ).toEqual([MARKER_SERVICE]);
  expect(device.items.get(KEY_SERVICE)?.password).toBe(SURVIVING_KEY);
  expect(device.items.get(MARKER_SERVICE)?.password).toBe('ready');
  expect(device.openNative).toHaveBeenCalledWith('first-install');
  const version = await device.stored!.database.execute('PRAGMA user_version');
  expect(Number(version.rows[0]?.user_version)).toBeGreaterThanOrEqual(22);
});
