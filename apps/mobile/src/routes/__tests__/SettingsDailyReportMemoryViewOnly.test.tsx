import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { t } from '../../i18n';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { SettingsDailyReportMemorySection } from '../SettingsDailyReportMemorySection';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(() => async () => true),
}));
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(() => null),
}));
jest.mock('../../memory/openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: jest.fn(),
}));

const ownership = { isCurrent: () => true, subscribe: () => () => {} };

test.each([true, false])(
  'a verified display-only Daily value cannot be changed (%s)',
  async enabled => {
    const previousPhase = AppState.currentState;
    AppState.currentState = 'active';
    const connection = openSqliteTestDatabase(':memory:');
    const change = jest.fn(async () => ({ saved: false, receipt: undefined }));
    jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
      ...withUnownedBookmarkCatalogFixture(
        createConversationArtifactStorage(connection.database),
      ),
      readAutomaticDailyReportMemorySettings: async () => ({
        enabled,
        presentationVerified: true,
      }),
      changeAutomaticDailyReportMemorySettings: change,
    });
    try {
      const view = await render(
        <SettingsDailyReportMemorySection ownership={ownership} />,
      );
      try {
        const toggle = await screen.findByTestId(
          'settings-daily-report-memory-toggle',
        );
        expect(toggle.props.value).toBe(enabled);
        expect(toggle.props.accessibilityState).toEqual({ disabled: true });
        expect(
          screen.getByText(t('settings.dailyReportMemory.viewOnly')),
        ).toBeVisible();
        await fireEvent(toggle, 'valueChange', !enabled);
        expect(change).not.toHaveBeenCalled();
        expect(toggle.props.value).toBe(enabled);
      } finally {
        view.unmount();
      }
    } finally {
      AppState.currentState = previousPhase;
      connection.close();
    }
  },
);

test('an older healthy callback cannot write after same-owner view-only recovery', async () => {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const connection = openSqliteTestDatabase(':memory:');
  const change = jest.fn(async () => ({ saved: false, receipt: undefined }));
  const read = jest
    .fn()
    .mockResolvedValueOnce({ enabled: true })
    .mockResolvedValue({ enabled: true, presentationVerified: true });
  let visible = true;
  let routeChanged: (() => void) | undefined;
  const sameOwner = {
    isCurrent: () => visible,
    subscribe(listener: () => void) {
      routeChanged = listener;
      return () => {
        routeChanged = undefined;
      };
    },
  };
  jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
    ...withUnownedBookmarkCatalogFixture(
      createConversationArtifactStorage(connection.database),
    ),
    readAutomaticDailyReportMemorySettings: read,
    changeAutomaticDailyReportMemorySettings: change,
  });
  try {
    const view = await render(
      <SettingsDailyReportMemorySection ownership={sameOwner} />,
    );
    try {
      const healthy = await screen.findByTestId(
        'settings-daily-report-memory-toggle',
      );
      const oldChange = healthy.props.onChange as (event: {
        nativeEvent: { value: boolean };
      }) => void;
      expect(oldChange).toEqual(expect.any(Function));
      expect(healthy.props.disabled).toBe(false);
      await act(async () => {
        visible = false;
        routeChanged?.();
        visible = true;
        routeChanged?.();
      });
      const recovered = await screen.findByTestId(
        'settings-daily-report-memory-toggle',
      );
      expect(recovered.props.disabled).toBe(true);
      await act(async () => oldChange({ nativeEvent: { value: false } }));
      await fireEvent(recovered, 'valueChange', false);
      expect(change).not.toHaveBeenCalled();
    } finally {
      view.unmount();
    }
  } finally {
    AppState.currentState = previousPhase;
    connection.close();
  }
});

test('native loss blocks a held OFF write and retains the last confirmed setting', async () => {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const connection = openSqliteTestDatabase(':memory:');
  let release!: (available: boolean) => void;
  const held = new Promise<boolean>(resolve => {
    release = resolve;
  });
  const confirm = jest
    .fn()
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true)
    .mockReturnValueOnce(held);
  let retire: (() => void) | undefined;
  jest.mocked(bindLocalProtectedDataGeneration).mockReturnValueOnce(confirm);
  jest.mocked(createNativeProtectedDataWitness).mockReturnValueOnce({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss: loss => {
      retire = loss;
      return () => {
        retire = undefined;
      };
    },
  });
  const change = jest.fn(async () => ({ saved: false, receipt: undefined }));
  const read = jest.fn(async () => ({ enabled: true }));
  jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
    ...withUnownedBookmarkCatalogFixture(
      createConversationArtifactStorage(connection.database),
    ),
    readAutomaticDailyReportMemorySettings: read,
    changeAutomaticDailyReportMemorySettings: change,
  });
  try {
    const view = await render(
      <SettingsDailyReportMemorySection ownership={ownership} />,
    );
    try {
      const key = 'settings-daily-report-memory-toggle';
      const toggle = await screen.findByTestId(key);
      await fireEvent(toggle, 'valueChange', false);
      expect(screen.getByTestId(key).props.disabled).toBe(true);
      await act(async () => retire?.());
      expect(screen.getByTestId(key)).toBe(toggle);
      expect(toggle.props.value).toBe(true);
      expect(
        screen.queryByText(t('settings.automaticMemory.unavailable')),
      ).toBeNull();
      await act(async () => release(true));
      expect(change).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(key)).toBe(toggle);
    } finally {
      view.unmount();
    }
  } finally {
    AppState.currentState = previousPhase;
    connection.close();
  }
});

test('Daily Memory retries a failed current read without writing a default', async () => {
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  const connection = openSqliteTestDatabase(':memory:');
  const change = jest.fn(async () => ({ saved: false, receipt: undefined }));
  const read = jest
    .fn()
    .mockRejectedValueOnce(new Error('Synthetic settings read failure'))
    .mockResolvedValue({ enabled: true });
  const open = jest.mocked(openSavedGeneratedReportReferences);
  open.mockClear();
  open.mockResolvedValue({
    ...withUnownedBookmarkCatalogFixture(
      createConversationArtifactStorage(connection.database),
    ),
    readAutomaticDailyReportMemorySettings: read,
    changeAutomaticDailyReportMemorySettings: change,
  });
  try {
    const view = await render(
      <SettingsDailyReportMemorySection ownership={ownership} />,
    );
    try {
      const retry = await screen.findByTestId(
        'settings-daily-report-memory-recover',
      );
      expect(
        screen.queryByTestId('settings-daily-report-memory-toggle'),
      ).toBeNull();
      expect(read).toHaveBeenCalledTimes(1);
      await fireEvent.press(retry);
      const toggle = await screen.findByTestId(
        'settings-daily-report-memory-toggle',
      );
      expect(toggle.props.value).toBe(true);
      expect(toggle.props.disabled).toBe(false);
      expect(open).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(2);
      expect(change).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  } finally {
    AppState.currentState = previousPhase;
    connection.close();
  }
});
