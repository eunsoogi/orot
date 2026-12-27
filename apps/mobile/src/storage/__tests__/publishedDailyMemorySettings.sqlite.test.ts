import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../nativeProtectedData';
import { attachProtectedReadEpoch } from '../protectedReadLease';
import { setupDailyReportAutomaticMemory } from '../dailyReportAutomaticMemorySetting';
import { createDailyMemorySettingsReader } from '../dailyReportMemorySettingsReader';
import { publishDailyReportMemoryTap } from '../dailyReportMemoryTap';
import { registerPublishedDailyMemorySnapshot } from '../publishedDailyMemorySnapshot';
import {
  CanonicalRetentionOwnerRetired,
  readRetentionSchemaCookie,
} from '../canonicalRetentionSchema';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';

jest.mock('../../encounterReview/localEncounterProtection', () => ({
  bindLocalProtectedDataGeneration: jest.fn(),
}));
jest.mock('../nativeProtectedData', () => ({
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../dailyReportMemoryTap', () => ({
  publishDailyReportMemoryTap: jest.fn(),
}));

afterEach(() => jest.clearAllMocks());

test.each([false, true])(
  'a published Daily settings read cannot grant its writer or retain a foreign change (%s)',
  async foreignChange => {
    const uri = `file:published-daily-settings-${foreignChange}?mode=memory&cache=shared`;
    const file = openSqliteTestDatabase(uri);
    const foreign = openSqliteTestDatabase(uri);
    const db = file.database;
    const localGeneration = 'a'.repeat(64);
    const write = jest.fn();
    const authority = createConsentAuthority(
      {
        read: async () => ({
          status: 'active',
          version: 1,
          generation: localGeneration,
        }),
        write,
      },
      () => 'b'.repeat(64),
    );
    const ensure = jest.fn(async () => {
      throw new CanonicalRetentionOwnerRetired();
    });
    try {
      attachProtectedReadEpoch(db, {
        ownerIdentity: {},
        active: 0,
        mutation: 0,
        recordMutation: 0,
        workoutMutation: 0,
        pendingWorkoutMetadata: 0,
        pending: 0,
        dirtyTransactions: 0,
      });
      await setupDailyReportAutomaticMemory(db);
      await db.execute(
        'INSERT INTO daily_report_automatic_memory VALUES (1, 1, 1, ?)',
        [localGeneration],
      );
      const cookie = await readRetentionSchemaCookie(db);
      registerPublishedDailyMemorySnapshot(db, {
        startupCurrent: () => false,
        publishedCurrent: () => true,
        committedCookie: () => cookie,
      });
      jest
        .mocked(bindLocalProtectedDataGeneration)
        .mockReturnValue(async () => true);
      jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
        isForeground: () => true,
        readAvailability: async () => true,
        confirmAvailable: async () => true,
        subscribeToLoss: () => () => {},
      });
      const read = createDailyMemorySettingsReader(
        db,
        ensure,
        () => authority,
        { epoch: 0, blocked: false },
        new WeakMap(),
      );
      const setting = read(
        () => true,
        undefined,
        async () => {
          if (foreignChange)
            await foreign.database.execute(
              'UPDATE daily_report_automatic_memory SET generation = 2',
            );
          return true;
        },
      );
      if (foreignChange)
        await expect(setting).rejects.toThrow('settings are unavailable');
      else
        await expect(setting).resolves.toEqual({
          enabled: true,
          presentationVerified: true,
        });
      expect(ensure).toHaveBeenCalledTimes(1);
      expect(authority.witness(localGeneration)()).toBe(false);
      expect(write).not.toHaveBeenCalled();
      expect(publishDailyReportMemoryTap).not.toHaveBeenCalled();
      await expect(read(() => true, {})).rejects.toThrow(
        'retention owner retired',
      );
    } finally {
      foreign.close();
      file.close();
    }
  },
);
