import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { Alert, Text } from 'react-native';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { t } from '../../i18n';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import {
  captureOrdinaryConversationMemoryAdmission,
  openOrdinaryConversationMemoryOwner,
  readOrdinaryConversationMemorySettings,
} from '../../storage/ordinaryConversationMemoryDeviceOwner';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { SettingsMemoryRoute } from '../SettingsMemoryRoute';
import { SettingsAutomaticMemorySection } from '../SettingsAutomaticMemorySection';
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../storage/inferenceConsentStorage', () => ({
  resetInferenceConsentReceipts: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => {
  const React = require('react') as typeof import('react');
  const insets = { top: 0, left: 0, right: 0, bottom: 34 };
  return {
    SafeAreaInsetsContext: React.createContext(insets),
    useSafeAreaInsets: () => insets,
    SafeAreaProvider: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
    SafeAreaView: ({ children }: { children?: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});
const memoryToggle = 'settings-automatic-memory-toggle';
const waitForMemoryValue = (value: boolean) =>
  waitFor(() =>
    expect(screen.getByTestId(memoryToggle)).toHaveProp('value', value),
  );
function toggleMemory(value: boolean) {
  return fireEvent(screen.getByTestId(memoryToggle), 'valueChange', value);
}
const service = 'com.orot.mobile.ordinary-conversation-memory-authority.v1';
type Route = 'home' | 'settings-memory' | 'elsewhere';
type Device = Awaited<ReturnType<typeof getGenericPassword>>;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(ready => {
    resolve = ready;
  });
  return { promise, resolve };
}
function fixture(
  beforeWrite: (status: string) => Promise<void> = async () => {},
) {
  const f = openSqliteTestDatabase(':memory:');
  const device: { value: Device } = { value: false };
  const controller = createNavigationController<Route>('home');
  const write = jest.mocked(setGenericPassword);
  write.mockClear();
  write.mockImplementation(async (username, password) => {
    await beforeWrite(JSON.parse(password).status);
    const result = { service, storage: STORAGE_TYPE.AES_GCM_NO_AUTH };
    device.value = { username, password, ...result };
    return result;
  });
  jest.mocked(getGenericPassword).mockImplementation(async () => device.value);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(f.database);
  return {
    ...f,
    device,
    controller,
    write,
    async open() {
      await render(
        <NavigationRouteAdapter controller={controller}>
          {actions =>
            actions.route.name === 'settings-memory' ? (
              <SettingsMemoryRoute ownership={actions.ownership} />
            ) : (
              <Text testID={actions.route.name}>{actions.route.name}</Text>
            )
          }
        </NavigationRouteAdapter>,
      );
      await act(async () => {
        controller.push('settings-memory');
      });
    },
  };
}
test('Memory route defaults off, information is separate, and an explicit switch grants only the local category', async () => {
  const f = fixture();
  try {
    await f.open();
    await waitForMemoryValue(false);
    expect(f.write).not.toHaveBeenCalled();
    expect(screen.getByText(t('settings.memory'))).toBeVisible();
    expect(screen.queryByText(t('settings.automaticMemory.off'))).toBeNull();
    expect(screen.queryByText(t('settings.routineMemory.off'))).toBeNull();
    expect(screen.getByTestId('settings-routine-memory')).toBeTruthy();
    expect(screen.getByTestId('settings-daily-report-memory')).toBeTruthy();
    expect(screen.queryByTestId('inference-consent-clear')).toBeNull();
    expect(screen.queryByText(t('settings.automaticMemory.backup'))).toBeNull();
    const info = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    try {
      await fireEvent.press(
        screen.getByTestId('settings-automatic-memory-info'),
      );
      expect(info.mock.lastCall?.slice(0, 2)).toEqual([
        t('settings.automaticMemory.title'),
        expect.stringContaining(t('settings.automaticMemory.backup')),
      ]);
      expect(f.write).not.toHaveBeenCalled();
    } finally {
      info.mockRestore();
    }
    await toggleMemory(true);
    await waitForMemoryValue(true);
    expect(screen.queryByText(t('settings.automaticMemory.on'))).toBeNull();
    expect(await captureOrdinaryConversationMemoryAdmission()).toBeDefined();
    expect(
      f.write.mock.calls.map(([, body]) => JSON.parse(body).status),
    ).toEqual(['suspended', 'active']);
    await toggleMemory(false);
    await waitForMemoryValue(false);
    expect(await captureOrdinaryConversationMemoryAdmission()).toBeUndefined();
    expect(JSON.parse(f.write.mock.lastCall![1]).status).toBe('revoked');
    expect(resetInferenceConsentReceipts).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
test('a logical route change while native enable is held invalidates the attempt and cannot activate it on return', async () => {
  const pending = deferred();
  const entered = deferred();
  const f = fixture(async status => {
    if (status !== 'suspended') return;
    entered.resolve();
    await pending.promise;
  });
  try {
    await f.open();
    await waitForMemoryValue(false);
    await toggleMemory(true);
    await entered.promise;
    expect(
      await screen.findByText(t('settings.automaticMemory.enabling')),
    ).toBeVisible();
    expect(screen.getByTestId(memoryToggle)).toHaveProp('value', false);
    const memory = f.controller.getSnapshot().currentRoute;
    await act(async () => {
      f.controller.push('elsewhere');
    });
    expect(await screen.findByTestId('elsewhere')).toBeTruthy();
    await act(async () => {
      const away = f.controller.getSnapshot().currentRoute;
      expect(f.controller.reconcileNativeBack(away.key)).toBe(true);
    });
    // The same logical route returning before the native save resolves must not resurrect the old attempt.
    expect(f.controller.getSnapshot().currentRoute.key).toBe(memory.key);
    await act(async () => {
      pending.resolve();
      await captureOrdinaryConversationMemoryAdmission();
    });
    expect(await captureOrdinaryConversationMemoryAdmission()).toBeUndefined();
    expect(
      f.write.mock.calls.map(([, body]) => JSON.parse(body).status),
    ).toEqual(['suspended']);
    await act(async () => {
      f.controller.replace('settings-memory');
    });
    await waitForMemoryValue(false);
  } finally {
    pending.resolve();
    f.close();
  }
});
test('disable immediately fences old captures but a rejected durable revocation does not display off', async () => {
  const held = deferred();
  const entered = deferred();
  const f = fixture(async status => {
    if (status !== 'revoked') return;
    entered.resolve();
    await held.promise;
    throw new Error('Synthetic native revocation refused');
  });
  try {
    await f.open();
    await waitForMemoryValue(false);
    await toggleMemory(true);
    await waitForMemoryValue(true);
    const old = await captureOrdinaryConversationMemoryAdmission();
    expect(old?.isCurrent()).toBe(true);
    await toggleMemory(false);
    expect(old?.isCurrent()).toBe(false);
    await entered.promise;
    await act(async () => held.resolve());
    expect(
      await screen.findByText(t('settings.automaticMemory.disableError')),
    ).toBeTruthy();
    expect(screen.queryByTestId(memoryToggle)).toBeNull();
    expect(
      await readOrdinaryConversationMemorySettings(
        await openOrdinaryConversationMemoryOwner(),
      ),
    ).toBe('unavailable');
    expect(f.device.value && JSON.parse(f.device.value.password).status).toBe(
      'active',
    );
  } finally {
    held.resolve();
    f.close();
  }
});
test('an unreadable device decision is visible and cannot become an opt-in action', async () => {
  const f = fixture();
  f.device.value = {
    service,
    storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    username: 'ordinary-conversation-memory-authority',
    password: '{"malformed":true}',
  };
  try {
    await f.open();
    expect(
      await screen.findByText(t('settings.automaticMemory.unavailable')),
    ).toBeTruthy();
    expect(screen.queryByTestId('settings-automatic-memory-toggle')).toBeNull();
    expect(f.write).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('keeps the same off switch mounted while Back readmission checks the device preference', async () => {
  const f = fixture();
  const pending = deferred();
  let active = true;
  const listeners = new Set<() => void>();
  const ownership = {
    isCurrent: () => active,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const focus = (value: boolean) => {
    active = value;
    listeners.forEach(listener => listener());
  };
  const view = await render(
    <SettingsAutomaticMemorySection ownership={ownership} />,
  );
  try {
    await waitForMemoryValue(false);
    const settled = screen.getByTestId(memoryToggle);
    jest.mocked(getGenericPassword).mockImplementation(async () => {
      await pending.promise;
      return f.device.value;
    });
    await act(() => focus(false));
    await act(() => focus(true));
    expect(screen.getByTestId(memoryToggle)).toBe(settled);
    expect(settled).toHaveProp('value', false);
    expect(settled).toBeDisabled();
    expect(f.write).not.toHaveBeenCalled();
    await act(() => pending.resolve());
    await waitFor(() => expect(settled).toBeEnabled());
  } finally {
    pending.resolve();
    await view.unmount();
    f.close();
  }
});
