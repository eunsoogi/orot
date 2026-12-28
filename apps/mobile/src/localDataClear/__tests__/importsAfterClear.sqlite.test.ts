import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import type { RecordRepository } from '@orot/storage';
import { chunkStructuredRecord } from '@orot/rag';
import { deferred } from '../../../test-support/deferred';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { createCalendarBridge } from '../../calendar/calendarBridge';
import { noteCalendarImport } from '../../calendar/calendarImportSwitch';
import {
  loadHealthKitAutoSyncSelection,
  saveHealthKitAutoSyncSelection,
} from '../../healthkit/autoSyncCheckpoint';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  observedAt,
  page,
} from '../../healthkit/commonObservations/testSupport/sync';
import { syncCommonObservationChanges } from '../../healthkit/commonObservations/sync';
import type { HealthKitNativeModule } from '../../healthkit/types';
import { removeAllLocalDataWithMemory } from '../../memory/removeAllLocalDataWithMemory';
import {
  document,
  installFingerprint,
  store,
} from '../../storage/testSupport/vectorStore';
import { readClearReceipts } from '../clearMarker';
import {
  serveLocalDatabase,
  withAppDatabase,
} from '../testSupport/localDataClearFixture';

beforeEach(() => noteCalendarImport(false));

const feature = 'heartRate' as const;
const now = () => observedAt;
const removeFiles = async () => [];
const samples = [1, 2, 3].map(index =>
  healthKitSample(feature, {
    id: `00000000-0000-4000-8000-00000000000${index}`,
    startDate: `2026-10-0${index}T10:00:00.000Z`,
    endDate: `2026-10-0${index}T10:00:00.000Z`,
  }),
);

/** Answers like Health: everything from the start, nothing after its cursor. */
const health = (wait?: Promise<void>) => {
  const cursors: (string | null)[] = [];
  const querySampleChanges: HealthKitNativeModule['querySampleChanges'] =
    async request => {
      cursors.push(request.cursor ?? null);
      await wait;
      return page({
        addedSamples: request.cursor ? [] : samples,
        cursor: 'synthetic-end',
      });
    };
  return { cursors, healthKit: { querySampleChanges } };
};

const importHealth = (
  repository: RecordRepository,
  { healthKit }: ReturnType<typeof health>,
) =>
  syncCommonObservationChanges({
    feature,
    repository,
    healthKit,
    permissionPreviouslyRequested: true,
    now,
  });

const withApp = (run: Parameters<typeof withAppDatabase<void>>[0]) =>
  withAppDatabase(async fixture => {
    await saveHealthKitAutoSyncSelection(fixture.repository, [feature], now);
    await run(fixture);
  });

const imported = async (repository: RecordRepository) =>
  (await repository.list('health_observation')).map(record => record.id).sort();

test('Health import is off after a clear and starts over when it is turned on', () =>
  withApp(async ({ repository }) => {
    await importHealth(repository, health());
    const ids = await imported(repository);
    expect(ids).toHaveLength(samples.length);
    // A record that was deleted by itself before must come back as well.
    await commitHealthKitChanges(repository, async writer =>
      Number(await writer.delete('health_observation', ids[0]!)),
    );
    expect(await imported(repository)).toHaveLength(samples.length - 1);

    await removeAllLocalDataWithMemory({ removeFiles });
    expect(await loadHealthKitAutoSyncSelection(repository)).toEqual([]);
    await expect(importHealth(repository, health())).rejects.toThrow();
    expect(await imported(repository)).toEqual([]);

    await saveHealthKitAutoSyncSelection(repository, [feature], now);
    const again = health();
    await importHealth(repository, again);
    expect(again.cursors[0]).toBeNull();
    expect(await imported(repository)).toEqual(ids);
  }));

test('a HealthKit record reimported under the same identity is indexed again', () =>
  withApp(async ({ repository, database }) => {
    installFingerprint();
    await importHealth(repository, health());
    const [before] = await repository.list('health_observation');
    const original = chunkStructuredRecord('health_observation', before);
    const { vectors } = store(database);
    await vectors.addDocuments([document(original)]);
    await removeAllLocalDataWithMemory({ removeFiles });
    await saveHealthKitAutoSyncSelection(repository, [feature], now);
    await importHealth(repository, health());
    const [after] = await repository.list('health_observation');
    expect(after.id).toBe(before.id);
    const current = chunkStructuredRecord('health_observation', after);
    await expect(vectors.addDocuments([document(current)])).resolves.toEqual([
      current.id,
    ]);
    expect(
      await vectors.similaritySearchVectorWithScore([1, 0], 1, {
        candidates: [current],
      }),
    ).toEqual([[document(current), 1]]);
  }));

test('an import that was reading during the clear stores nothing', () =>
  withApp(async ({ repository, database }) => {
    const answer = deferred();
    const reading = health(answer.promise);
    const importing = importHealth(repository, reading).then(
      () => 'stored',
      () => 'retired',
    );
    while (!reading.cursors.length) await Promise.resolve();
    await removeAllLocalDataWithMemory({ removeFiles });
    // Even when the person already turned the import on again.
    await saveHealthKitAutoSyncSelection(repository, [feature], now);
    answer.resolve();
    expect(await importing).toBe('retired');
    expect(await imported(repository)).toEqual([]);
    const { rows } = await database.execute(
      "SELECT checkpoint_key FROM healthkit_sync_checkpoints WHERE value = 'synthetic-end'",
    );
    expect(rows).toEqual([]);
  }));

test('Calendar stays unread after a clear, also after a restart, until it is asked for', () =>
  withApp(async fixture => {
    const events = [{ calendarEventIdentifier: 'synthetic-event' }];
    const result = { access: 'fullAccess' as const, events };
    const native = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      requestEventAccess: jest.fn(async () => 'fullAccess' as const),
      listUpcomingEvents: jest.fn(async () => result),
      requestAccessAndListUpcomingEvents: jest.fn(async () => result),
      findEvent: jest.fn(),
      readEventSourceState: jest.fn(async () => ({
        access: 'fullAccess' as const,
        generation: 'synthetic',
      })),
    };
    const restore = installNativeModule('EventKitCalendarModule', native);
    try {
      const calendar = createCalendarBridge();
      const changed = jest.fn();
      const listener = calendar.addEventStoreListener(changed);
      expect((await calendar.listUpcomingEvents()).events).toEqual(events);
      native.listUpcomingEvents.mockClear();

      await removeAllLocalDataWithMemory({ removeFiles });
      expect(changed).toHaveBeenCalledTimes(1);
      listener.remove();
      const expectOff = async () => {
        await expect(calendar.listUpcomingEvents()).resolves.toMatchObject({
          access: 'notDetermined',
          events: [],
        });
        await expect(calendar.readEventSourceState!()).resolves.toMatchObject({
          access: 'notDetermined',
        });
        expect(native.listUpcomingEvents).not.toHaveBeenCalled();
        expect(native.readEventSourceState).not.toHaveBeenCalled();
      };
      await expectOff();
      fixture.reopen();
      serveLocalDatabase(fixture.database);
      await readClearReceipts(fixture.database);
      await expectOff();

      await expect(calendar.requestEventAccess()).resolves.toBe('fullAccess');
      expect((await calendar.listUpcomingEvents()).events).toEqual(events);
      fixture.reopen();
      await readClearReceipts(fixture.database);
      expect((await calendar.listUpcomingEvents()).events).toEqual(events);
    } finally {
      restore();
    }
  }));
