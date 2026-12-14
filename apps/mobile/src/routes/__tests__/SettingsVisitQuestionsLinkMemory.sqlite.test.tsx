import '../testSupport/activeMemorySettings';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  authoredNoteMemoryDeviceOwner,
  authoredRoutineMemoryDeviceOwner,
  captureOrdinaryConversationMemoryAdmission,
  visitQuestionsLinkMemoryDeviceOwner,
} from '../../storage/ordinaryConversationMemoryDeviceOwner';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { SettingsMemoryRoute } from '../SettingsMemoryRoute';

jest.mock('../SettingsDailyReportMemorySection', () => ({
  SettingsDailyReportMemorySection: () => null,
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));

const visitService = 'com.orot.mobile.visit-questions-link-memory-authority.v1';
const visitId = 'settings-visit-questions-link-memory';

function setupHarness() {
  const fixture = openSqliteTestDatabase(':memory:');
  const keychain = new Map<
    string,
    Awaited<ReturnType<typeof getGenericPassword>>
  >();
  let failNextWrite = false;
  let deferredWrite: Promise<void> | undefined;
  let resolveDeferred: (() => void) | undefined;
  const write = jest.mocked(setGenericPassword);
  write.mockReset().mockImplementation(async (username, password, options) => {
    if (!options?.service) throw new Error('Scoped service required.');
    if (deferredWrite) {
      const pending = deferredWrite;
      deferredWrite = undefined;
      await pending;
    }
    if (failNextWrite) {
      failNextWrite = false;
      throw new Error('Keychain write failed.');
    }
    const result = {
      service: options.service,
      storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    };
    keychain.set(options.service, { username, password, ...result });
    return result;
  });
  jest
    .mocked(getGenericPassword)
    .mockReset()
    .mockImplementation(
      async options => keychain.get(options?.service ?? '') ?? false,
    );
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(fixture.database);
  return {
    fixture,
    keychain,
    write,
    failWriteOnce() {
      failNextWrite = true;
    },
    deferWrite() {
      deferredWrite = new Promise<void>(resolve => {
        resolveDeferred = resolve;
      });
      return () => resolveDeferred?.();
    },
  };
}

test('default-off, disclosure alert, device-only write, scope isolation, reopen, and revocation', async () => {
  const h = setupHarness();
  const alertSpy = jest.spyOn(Alert, 'alert');
  const owner = { isCurrent: () => true, subscribe: () => () => {} };
  try {
    const view = await render(<SettingsMemoryRoute ownership={owner} />);
    const toggle = await screen.findByTestId(`${visitId}-toggle`);
    expect(toggle).toHaveProp('value', false);
    expect(
      await visitQuestionsLinkMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();

    // Disclosure alert explains scope without writing Keychain.
    await fireEvent.press(screen.getByTestId(`${visitId}-info`));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(h.write).not.toHaveBeenCalled();

    // Enabling Visit link writes device-only Keychain and does not authorize other scopes.
    await fireEvent(toggle, 'valueChange', true);
    await waitFor(() =>
      expect(screen.getByTestId(`${visitId}-toggle`)).toHaveProp('value', true),
    );
    expect(h.write).toHaveBeenCalledWith(
      'visit-questions-link-memory-authority',
      expect.any(String),
      expect.objectContaining({
        service: visitService,
        accessible: 'device-only',
      }),
    );
    const captured =
      await visitQuestionsLinkMemoryDeviceOwner.captureAdmission();
    expect(captured?.scope).toBe('visit-questions-link');
    expect(await captureOrdinaryConversationMemoryAdmission()).toBeUndefined();
    expect(
      await authoredRoutineMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();
    expect(
      await authoredNoteMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();

    // Reopen preserves ON state.
    await view.unmount();
    const reopened = await render(<SettingsMemoryRoute ownership={owner} />);
    const toggle2 = await screen.findByTestId(`${visitId}-toggle`);
    expect(toggle2).toHaveProp('value', true);

    // Revoking turns OFF and invalidates prior captured admission.
    await fireEvent(toggle2, 'valueChange', false);
    await waitFor(() =>
      expect(screen.getByTestId(`${visitId}-toggle`)).toHaveProp(
        'value',
        false,
      ),
    );
    expect(captured?.isCurrent()).toBe(false);
    expect(
      await visitQuestionsLinkMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();
    await reopened.unmount();
  } finally {
    alertSpy.mockRestore();
    h.fixture.close();
  }
});

test('Keychain revoke error still clears SQLite, foreign device fails closed, and route leave cancels enable', async () => {
  const h = setupHarness();
  let active = true;
  const listeners = new Set<() => void>();
  const owner = {
    isCurrent: () => active,
    subscribe: (cb: () => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
  try {
    const view = await render(<SettingsMemoryRoute ownership={owner} />);
    const toggle = await screen.findByTestId(`${visitId}-toggle`);
    await fireEvent(toggle, 'valueChange', true);
    await waitFor(() =>
      expect(screen.getByTestId(`${visitId}-toggle`)).toHaveProp('value', true),
    );

    // Keychain revoke failure surfaces alert status AND clears SQLite so future captures fail.
    h.failWriteOnce();
    await fireEvent(
      screen.getByTestId(`${visitId}-toggle`),
      'valueChange',
      false,
    );
    expect(await screen.findByTestId(`${visitId}-status`)).toHaveProp(
      'accessibilityRole',
      'alert',
    );
    expect(
      await visitQuestionsLinkMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();

    // Foreign-device Keychain mismatch fails closed as unavailable.
    h.keychain.set(visitService, {
      username: 'visit-questions-link-memory-authority',
      password: JSON.stringify({
        version: 1,
        status: 'active',
        generation: 'f'.repeat(64),
      }),
      service: visitService,
      storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    });
    expect(
      await visitQuestionsLinkMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();
    await view.unmount();

    // Route-owner change during enable cancels without authorizing.
    h.keychain.clear();
    const view2 = await render(<SettingsMemoryRoute ownership={owner} />);
    const toggle2 = await screen.findByTestId(`${visitId}-toggle`);
    const release = h.deferWrite();
    await act(async () => {
      fireEvent(toggle2, 'valueChange', true);
      active = false;
      listeners.forEach(cb => cb());
      release();
    });
    expect(
      await visitQuestionsLinkMemoryDeviceOwner.captureAdmission(),
    ).toBeUndefined();
    await view2.unmount();
  } finally {
    h.fixture.close();
  }
});
