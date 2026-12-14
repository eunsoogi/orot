import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { t } from '../../i18n';
import { SettingsDailyReportMemorySection } from '../SettingsDailyReportMemorySection';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));
jest.mock('../../memory/openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: jest.fn(),
}));
jest.mock('../../storage/nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));

const ownership = { isCurrent: () => true, subscribe: () => () => {} };
const key = 'settings-daily-report-memory';
const registerTail = () => {
  let retire: (() => void) | undefined;
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss(loss) {
      retire = loss;
      return () => {
        retire = undefined;
      };
    },
  });
  return () => retire?.();
};

test.each(['protection loss', 'owner replacement'] as const)(
  'Daily read %s shows Retry and admits no stale value or write',
  async invalidation => {
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const db = openSqliteTestDatabase(':memory:');
    const held = Promise.withResolvers<void>();
    const expire = registerTail();
    let protectedData = true;
    let confirmations = 0;
    let retired = false;
    let queuedRetirement = false;
    const change = jest.fn(async () => ({ saved: false, receipt: undefined }));
    let readCalls = 0;
    const reader = jest.fn(async () => {
      readCalls += 1;
      const { rows } = await db.database.execute(
        'SELECT enabled FROM synthetic_daily_setting',
      );
      if (invalidation === 'protection loss' && readCalls === 1)
        await held.promise;
      return { enabled: rows[0]?.enabled === 1 };
    });
    const open = jest
      .mocked(openSavedGeneratedReportReferences)
      .mockImplementation(async () => {
        const replacement = retired;
        return {
          ...withUnownedBookmarkCatalogFixture(
            createConversationArtifactStorage(db.database),
          ),
          isCurrentDatabase() {
            // Replace after the helper's last database check and before the view adopts it.
            if (
              invalidation === 'owner replacement' &&
              confirmations >= 2 &&
              !queuedRetirement
            ) {
              queuedRetirement = true;
              queueMicrotask(() => {
                retired = true;
              });
            }
            return replacement || !retired;
          },
          readAutomaticDailyReportMemorySettings: reader,
          changeAutomaticDailyReportMemorySettings: change,
        };
      });
    open.mockClear();
    jest
      .mocked(bindLocalProtectedDataGeneration)
      .mockImplementation(() => async () => {
        confirmations += 1;
        return protectedData;
      });
    try {
      await db.database.execute(
        'CREATE TABLE synthetic_daily_setting (enabled INTEGER)',
      );
      await db.database.execute(
        'INSERT INTO synthetic_daily_setting VALUES (1)',
      );
      const view = await render(
        <SettingsDailyReportMemorySection ownership={ownership} />,
      );
      try {
        await waitFor(() => expect(reader).toHaveBeenCalledTimes(1));
        if (invalidation === 'protection loss') {
          expect(
            screen.getByText(t('settings.automaticMemory.checking')),
          ).toBeVisible();
          await act(async () => {
            protectedData = false;
            expire();
          });
          expect(screen.queryByTestId(`${key}-toggle`)).toBeNull();
          await fireEvent.press(await screen.findByTestId(`${key}-recover`));
          expect(reader).toHaveBeenCalledTimes(1);
          protectedData = true;
          await act(async () => held.resolve());
          expect(reader).toHaveBeenCalledTimes(1);
        }
        expect(screen.queryByTestId(`${key}-toggle`)).toBeNull();
        expect(
          await screen.findByText(t('settings.automaticMemory.unavailable')),
        ).toBeVisible();
        await fireEvent.press(await screen.findByTestId(`${key}-recover`));
        const toggle = await screen.findByTestId(`${key}-toggle`);
        expect(toggle.props.value).toBe(true);
        expect(reader).toHaveBeenCalledTimes(2);
        expect(change).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      held.resolve();
      AppState.currentState = phase;
      db.close();
    }
  },
);
