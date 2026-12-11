import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import App from '../App';
import { prepareRecordingsForBackup } from '../src/backup/nativeBackupMigration';
import { prepareDatabaseForBackup } from '../src/storage/secureDatabase';

// Stub native edges while exercising the real App, its startup migration, and the backup page.
jest.mock('../src/backup/nativeBackupMigration', () => ({
  prepareRecordingsForBackup: jest.fn(),
}));

jest.mock('../src/storage/secureDatabase', () => ({
  prepareDatabaseForBackup: jest.fn(),
}));

jest.mock('../src/healthkit/commonObservations/importLocal', () => ({
  importLocalCommonObservations: jest.fn(),
}));

jest.mock('../src/healthkit/bloodPressure/importLocal', () => ({
  importLocalBloodPressure: jest.fn(),
  listLocalBloodPressureObservations: jest.fn(),
}));

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(prepareRecordingsForBackup).mockResolvedValue(1);
  jest.mocked(prepareDatabaseForBackup).mockResolvedValue(undefined);
});

test('migrates backup support at startup and opens 백업과 복구 from Settings', async () => {
  await render(<App />);

  await waitFor(() =>
    expect(prepareRecordingsForBackup).toHaveBeenCalledTimes(1),
  );
  expect(prepareDatabaseForBackup).toHaveBeenCalledTimes(1);
  expect(
    jest.mocked(prepareRecordingsForBackup).mock.invocationCallOrder[0],
  ).toBeLessThan(
    jest.mocked(prepareDatabaseForBackup).mock.invocationCallOrder[0],
  );
  await fireEvent.press(screen.getByTestId('navigation-tab-settings'));
  await fireEvent.press(
    await screen.findByTestId('settings-open-permissions-and-sync'),
  );
  await screen.findByTestId('settings-backup-title');
  // Jest has no native backup module, so this build cannot back up.
  expect(
    await screen.findByText('이 버전에서는 iCloud 백업을 쓸 수 없어요'),
  ).toBeTruthy();
  expect(screen.queryByTestId('settings-backup-auto-switch')).toBeNull();
  expect(screen.queryByTestId('settings-backup-notes')).toBeNull();
  expect(screen.queryByTestId('settings-backup-attention')).toBeNull();
});
