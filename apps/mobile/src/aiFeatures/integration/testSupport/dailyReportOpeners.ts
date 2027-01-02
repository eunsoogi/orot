import type { SqlDatabase } from '@orot/storage';
import {
  openDailyReportDatabase,
  openDailyReportPresentationOwner,
} from '../openDailyReportDatabase';

/** Both openers of the mocked report store give this database, as in the app. */
export function giveDailyReportDatabase(
  database: SqlDatabase,
  current = () => true,
) {
  jest.mocked(openDailyReportDatabase).mockImplementation(async capture => {
    capture?.(current);
    return database;
  });
  jest
    .mocked(openDailyReportPresentationOwner)
    .mockResolvedValue({ database, current });
}
