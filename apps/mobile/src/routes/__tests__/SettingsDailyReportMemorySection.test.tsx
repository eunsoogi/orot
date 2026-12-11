import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { dailyReportDeviceAuthorityFixture } from '../../storage/testSupport/dailyReportDeviceAuthorityFixture';
import { runMigrations } from '@orot/storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { getGenericPassword, setGenericPassword } from 'react-native-keychain';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { captureDailyReportMemoryTap } from '../../storage/dailyReportMemoryTap';
import { SettingsDailyReportMemorySection } from '../SettingsDailyReportMemorySection';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(() => async () => true),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(() => null),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../agent/execution/consentGeneration', () => {
  let sequence = 0;
  return {
    createConsentGeneration: () => (++sequence).toString(16).padStart(64, '0'),
  };
});
jest.mock('../../memory/openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: jest.fn(),
}));
const ownership = { isCurrent: () => true, subscribe: () => () => {} };
beforeEach(() => {
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
  jest
    .spyOn(AppState, 'addEventListener')
    .mockReturnValue({ remove: jest.fn() });
});
afterEach(() => jest.restoreAllMocks());
test.each([true, false])('final proof gates handoff (%s)', async proof => {
  dailyReportDeviceAuthorityFixture();
  const before = AppState.currentState;
  AppState.currentState = 'active';
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const repository = createConversationArtifactStorage(connection.database);
  if (!proof) {
    await repository.changeAutomaticDailyReportMemory(false, () => true);
    // Reject the same bound generation only after the real SQLite commit.
    jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(async () => {
      const { rows } = await connection.database.execute(
        'SELECT enabled FROM daily_report_automatic_memory',
      );
      return rows[0]?.enabled !== 1;
    });
  }
  jest
    .mocked(openSavedGeneratedReportReferences)
    .mockResolvedValue(withUnownedBookmarkCatalogFixture(repository));
  try {
    const view = await render(
      <SettingsDailyReportMemorySection ownership={ownership} />,
    );
    try {
      const toggle = await screen.findByTestId(
        'settings-daily-report-memory-toggle',
      );
      expect(toggle.props.value).toBe(false);
      expect(await repository.readAutomaticDailyReportMemory()).toBe(false);
      await fireEvent(toggle, 'valueChange', true);
      const tap = captureDailyReportMemoryTap();
      if (!proof) {
        expect(tap).toBeUndefined();
        expect(
          screen.queryByTestId('settings-daily-report-memory-toggle'),
        ).toBeNull();
        return;
      }
      // The dashboard's next direct action captures without reopening storage.
      const lease = { id: 'ready-report-session', version: 0 };
      expect(tap).toBeDefined();
      expect(
        repository.admitAutomaticDailyReportMemory(
          { artifactId: 'ready-report', lease },
          tap!,
        ),
      ).not.toBeNull();
      // Reading an existing grant with a forged receipt is only observational.
      expect(
        await repository.readAutomaticDailyReportMemorySettings(() => true, {}),
      ).toEqual({ enabled: true });
      const enabled = screen.getByTestId('settings-daily-report-memory-toggle');
      expect(enabled.props.value).toBe(true);
      await fireEvent(enabled, 'valueChange', false);
      expect(captureDailyReportMemoryTap()).toBeUndefined();
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = before;
    connection.close();
  }
});
test('retains a settled toggle through plain background and opens only for an explicit change', async () => {
  dailyReportDeviceAuthorityFixture();
  const before = AppState.currentState;
  AppState.currentState = 'active';
  let appChanged: (state: 'active' | 'background') => void = () => {};
  const listener = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, callback) => {
      appChanged = callback as typeof appChanged;
      return { remove: jest.fn() };
    });
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const repository = createConversationArtifactStorage(connection.database);
  await repository.changeAutomaticDailyReportMemory(false, () => true);
  const open = jest.mocked(openSavedGeneratedReportReferences);
  open
    .mockClear()
    .mockResolvedValue(withUnownedBookmarkCatalogFixture(repository));
  try {
    const view = await render(
      <SettingsDailyReportMemorySection ownership={ownership} />,
    );
    try {
      const toggle = () =>
        screen.getByTestId('settings-daily-report-memory-toggle');
      expect(toggle().props.value).toBe(false);
      expect(open).toHaveBeenCalledTimes(1);
      for (const phase of ['background', 'active'] as const) {
        await act(async () => {
          AppState.currentState = phase;
          appChanged(phase);
        });
        expect(toggle().props.value).toBe(false);
        expect(open).toHaveBeenCalledTimes(1);
      }
      await fireEvent(toggle(), 'valueChange', true);
      expect(await repository.readAutomaticDailyReportMemory()).toBe(true);
      expect(toggle().props.value).toBe(true);
      expect(open).toHaveBeenCalledTimes(2);
    } finally {
      await view.unmount();
    }
  } finally {
    listener.mockRestore();
    AppState.currentState = before;
    connection.close();
  }
});
test('keeps the cached preference on protected-data lock and drops it on authoritative local clear', async () => {
  const before = AppState.currentState;
  AppState.currentState = 'active';
  let emit: (event: ConversationExecutionEvent) => void = () => {};
  const close = jest.fn();
  const native = jest.mocked(conversationExecutionNative);
  native.mockReturnValue({
    bridgeAvailable: true,
    subscribe: (listener: (event: ConversationExecutionEvent) => void) => {
      emit = listener;
      return close;
    },
  } as unknown as NonNullable<ReturnType<typeof conversationExecutionNative>>);
  const open = jest.mocked(openSavedGeneratedReportReferences);
  const readAutomaticDailyReportMemory = jest.fn().mockResolvedValue(true);
  open.mockClear().mockResolvedValue({
    readAutomaticDailyReportMemorySettings: async () => ({
      enabled: await readAutomaticDailyReportMemory(),
    }),
  } as unknown as Awaited<
    ReturnType<typeof openSavedGeneratedReportReferences>
  >);

  try {
    const view = await render(
      <SettingsDailyReportMemorySection ownership={ownership} />,
    );
    try {
      const toggle = () =>
        screen.queryByTestId('settings-daily-report-memory-toggle');
      expect(toggle()?.props.value).toBe(true);
      await act(async () => emit({ kind: 'protectedData', available: false }));
      expect(toggle()?.props.value).toBe(true);
      readAutomaticDailyReportMemory.mockResolvedValue(false);
      await act(async () => {
        emit({ kind: 'protectedData', available: true });
      });
      expect(toggle()?.props.value).toBe(true);
      expect(open).toHaveBeenCalledTimes(1);
      // An authoritative local clear rereads.
      await act(async () => notifyLocalDataCleared());
      expect(toggle()?.props.value).toBe(false);
      expect(open).toHaveBeenCalledTimes(2);
    } finally {
      await view.unmount();
    }
    expect(close).not.toHaveBeenCalled();
  } finally {
    AppState.currentState = before;
    native.mockReturnValue(null);
  }
});
test('malformed device authority cannot authorize enabling Daily Memory', async () => {
  const before = AppState.currentState;
  AppState.currentState = 'active';
  dailyReportDeviceAuthorityFixture();
  jest.mocked(getGenericPassword).mockResolvedValue({
    username: 'daily-report-link-authority',
    password: '{"unexpected":true}',
  } as never);
  const setter = jest.mocked(setGenericPassword);
  setter.mockClear();
  const connection = openSqliteTestDatabase(':memory:');
  await runMigrations(connection.database);
  const repository = createConversationArtifactStorage(connection.database);
  jest
    .mocked(openSavedGeneratedReportReferences)
    .mockResolvedValue(withUnownedBookmarkCatalogFixture(repository));
  try {
    expect(await repository.readAutomaticDailyReportMemory()).toBe(false);
    const view = await render(
      <SettingsDailyReportMemorySection ownership={ownership} />,
    );
    try {
      const id = 'settings-daily-report-memory';
      expect(await screen.findByTestId(`${id}-status`)).toHaveProp(
        'accessibilityRole',
        'alert',
      );
      expect(screen.queryByTestId(`${id}-toggle`)).toBeNull();
      expect(screen.queryByTestId(`${id}-retry`)).toBeNull();
      expect(screen.queryByTestId(`${id}-disable`)).toBeNull();
      expect(setter).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = before;
    connection.close();
  }
});
