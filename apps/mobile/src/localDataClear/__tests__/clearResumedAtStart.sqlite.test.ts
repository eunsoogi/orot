import {
  LOCAL_DATA_CLEAR_CHECKPOINT,
  createAppointmentRepository,
} from '@orot/storage';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import {
  isCalendarImportOff,
  storeCalendarImportOff,
} from '../../calendar/calendarImportSwitch';
import { withClearOpening } from '../testSupport/clearDatabaseOpening';
import { installNotificationDevice } from '../testSupport/notificationDevice';
import {
  everythingUnfinished,
  type UnfinishedClear,
  readUnfinishedClear,
  writeUnfinishedClear,
} from '../clearMarker';

const installRecorder = mockNativeModulePerTest('RecordingModule');

/** The app closed right after the records were deleted. Whoever opens the
 * database next gets it only when the rest is done. */
test('opening the database first finishes a clear that was cut off', () =>
  withReopenableDatabase(async fixture => {
    await writeUnfinishedClear(fixture.database, everythingUnfinished);
    await storeCalendarImportOff(fixture.database);
    fixture.disconnect();

    await withClearOpening(
      fixture.filename,
      async ({ storage, statements }) => {
        const files = new Set(['support/Recordings/synthetic.m4a']);
        let canRemove = false;
        const removeLocalDataFiles = jest.fn(
          async (_paths: readonly string[] | null) => {
            if (!canRemove) throw new Error('Synthetic protected files.');
            files.clear();
            return [];
          },
        );
        installRecorder({ removeLocalDataFiles });
        const { device, uninstall } = installNotificationDevice();
        device.scheduled = 'synthetic reminder';
        try {
          // While the files cannot be handled, nothing may read or save.
          await expect(storage.openLocalStorage()).rejects.toThrow(
            'Synthetic protected files.',
          );
          canRemove = true;
          const opened = await storage.openLocalStorage();
          expect(removeLocalDataFiles).toHaveBeenLastCalledWith(null);
          expect(files.size).toBe(0);
          expect(device.scheduled).toBeNull();
          expect(statements).toContain('VACUUM');
          expect(isCalendarImportOff()).toBe(true);
          const database = await storage.openLocalAgentMemoryDatabase();
          expect(await readUnfinishedClear(database)).toBeUndefined();
          expect(await opened.list('source_record')).toEqual([]);
          const { rows } = await database.execute(
            'SELECT count(*) AS n FROM healthkit_sync_checkpoints WHERE checkpoint_key = ?',
            [LOCAL_DATA_CLEAR_CHECKPOINT],
          );
          expect(rows).toEqual([{ n: 0 }]);
        } finally {
          uninstall();
        }
      },
    );
  }));

const oldPath = 'support/Recordings/synthetic.m4a';
const newPath = 'support/Recordings/new.m4a';

const markerCases: readonly {
  name: string;
  marker: UnfinishedClear;
  fault: 'INSERT' | 'DELETE';
  keepVisit?: boolean;
  staysAll?: boolean;
  lostAnswer?: boolean;
}[] = [
  {
    name: 'notification-only final removal',
    marker: { files: [], compact: false, notices: ['visit'] },
    fault: 'DELETE',
  },
  {
    name: 'unsettled notification final write',
    marker: { files: [], compact: false, notices: ['visit'] },
    fault: 'INSERT',
    keepVisit: true,
  },
  {
    name: 'exact files pre-rewrite write',
    marker: { files: [oldPath], compact: false, notices: [] },
    fault: 'INSERT',
  },
  {
    name: 'compaction-only pre-rewrite write',
    marker: { files: [], compact: true, notices: [] },
    fault: 'INSERT',
  },
  {
    name: 'final removal after narrowing all',
    marker: everythingUnfinished,
    fault: 'DELETE',
  },
  {
    name: 'narrowing committed but its answer was lost',
    marker: everythingUnfinished,
    fault: 'INSERT',
    lostAnswer: true,
  },
  {
    name: 'all remains owed when narrowing fails',
    marker: everythingUnfinished,
    fault: 'INSERT',
    staysAll: true,
  },
];

test.each(markerCases)(
  'recovering a marker failure: $name',
  ({ marker, fault, keepVisit, staysAll, lostAnswer }) =>
    withReopenableDatabase(async fixture => {
      await writeUnfinishedClear(fixture.database, marker);
      fixture.disconnect();
      const files = new Set<string>([oldPath]);
      const removeLocalDataFiles = jest.fn(
        async (paths: readonly string[] | null) => {
          for (const path of paths ?? [...files]) files.delete(path);
          return [];
        },
      );
      installRecorder({ removeLocalDataFiles });
      const { device, uninstall } = installNotificationDevice();
      if (keepVisit) device.failing.add('visit');
      device.scheduled = 'synthetic reminder';
      const shouldFail = (query: string, params?: readonly unknown[]) =>
        query.trim().startsWith(fault) &&
        query.includes('healthkit_sync_checkpoints') &&
        params?.[0] === LOCAL_DATA_CLEAR_CHECKPOINT
          ? lostAnswer
            ? ('after' as const)
            : true
          : false;
      let created: string | undefined;
      let attempts = 0;
      try {
        await withClearOpening(
          fixture.filename,
          async ({ storage, statements }) => {
            if (staysAll) {
              await expect(storage.openLocalStorage()).rejects.toThrow(
                'Synthetic note failure.',
              );
              await expect(
                storage.openLocalAgentMemoryDatabase(),
              ).rejects.toThrow('Synthetic note failure.');
            } else {
              const opened = await storage.openLocalStorage();
              const database = await storage.openLocalAgentMemoryDatabase();
              const markerAfter = await readUnfinishedClear(database);
              expect(markerAfter).toBeDefined();
              expect(markerAfter?.files).not.toBe('all');
              if (fault === 'INSERT')
                expect(statements).not.toContain('VACUUM');
              created = (
                await createAppointmentRepository(opened, database).create({
                  clinicLabel: 'synthetic after clear',
                  effectiveAt: '2099-01-03T09:00:00.000Z',
                })
              ).id;
              files.add(newPath);
            }
            attempts = removeLocalDataFiles.mock.calls.length;
          },
          true,
          shouldFail,
        );
        // Check the exact durable note via a different SQLite connection.
        fixture.reopen();
        const retained = await readUnfinishedClear(fixture.database);
        expect(retained).toEqual(
          (fault === 'DELETE' || lostAnswer) && marker.files === 'all'
            ? { files: [], compact: true, notices: [] }
            : marker,
        );
        fixture.disconnect();
        device.failing.clear();
        await withClearOpening(
          fixture.filename,
          async ({ storage }) => {
            const opened = await storage.openLocalStorage();
            const database = await storage.openLocalAgentMemoryDatabase();
            expect(await readUnfinishedClear(database)).toBeUndefined();
            if (created)
              expect(
                (
                  await createAppointmentRepository(opened, database).list()
                ).map(row => row.id),
              ).toContain(created);
          },
          true,
        );
        expect(files.has(newPath)).toBe(Boolean(created));
        if (
          (marker.files === 'all' && staysAll) ||
          (Array.isArray(marker.files) && marker.files.length)
        ) {
          expect(removeLocalDataFiles.mock.calls.length).toBeGreaterThan(
            attempts,
          );
          expect(files.has(oldPath)).toBe(false);
        }
        const retryCount = removeLocalDataFiles.mock.calls.length;
        const noticeCount = device.replace.mock.calls.length;
        await withClearOpening(
          fixture.filename,
          async ({ storage, statements }) => {
            await storage.openLocalStorage();
            expect(statements).not.toContain('VACUUM');
          },
          true,
        );
        expect(removeLocalDataFiles.mock.calls.length).toBe(retryCount);
        expect(device.replace.mock.calls.length).toBe(noticeCount);
      } finally {
        uninstall();
      }
    }),
);
