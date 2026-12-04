import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import App from '../App';
import { openOpSqliteFileQueue } from '../test-support/opSqliteFileQueueFixture';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import { guardedNativeDatabase } from '../src/storage/protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../src/storage/workoutStepAnchorContract';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import { agentMemoryDatabaseFacade } from '../src/storage/agentMemoryDatabaseFacade';
import { notifyRecentSourceSaved } from '../src/storage/recentSourceEvents';
import { SqlCipherAgentMemoryStorage } from '../src/storage/agentMemoryStorage';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import { recentTestExecution } from '../src/routes/testSupport/recentRecordsRouteTestSupport';
import { healthKit as nativeHealthKit } from '../src/healthkit/nativeBridge';
import { page } from '../src/healthkit/commonObservations/testSyncSupport';
import {
  healthKitAutoSyncCheckpointKey,
  healthKitAutoSyncStatusCheckpointKey,
} from '../src/healthkit/autoSyncCheckpoint';
import { healthKitSampleChangesCheckpointKey } from '../src/healthkit/sampleChangesCheckpoint';

let mockDatabase: ReturnType<typeof guardedNativeDatabase>;
let mockRepository: ReturnType<typeof bindProtectedLocalRepositories>;
jest.mock('../src/storage/secureDatabase', () => ({
  ...jest.requireActual('../src/storage/secureDatabase'),
  openLocalAgentMemoryDatabase: async () => mockDatabase,
  isCurrentLocalAgentMemoryDatabase: (database: typeof mockDatabase) =>
    database === mockDatabase,
  openLocalStorage: async () => mockRepository,
}));
// The installed package is ESM; mock its normal resolved entry, not a virtual ID.
jest.mock('@op-engineering/op-sqlite', () => ({
  IOS_LIBRARY_PATH: 'synthetic-library',
  isSQLCipher: () => true,
  open: jest.fn(),
}));
jest.mock('../src/ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../src/healthkit/nativeBridge', () => ({
  ...jest.requireActual('../src/healthkit/nativeBridge'),
  healthKit: {
    ...jest.requireActual('../src/healthkit/nativeBridge').healthKit,
    querySampleChanges: jest.fn(),
  },
}));
jest.mock('../src/healthkit/foregroundWorkoutObservation', () => ({
  observeForegroundWorkoutChanges: jest.fn(() => () => undefined),
}));
jest.mock('../src/backup/backupSupport', () => ({
  prepareBackupSupport: jest.fn(async () => 'ready'),
}));
// Keep lazy-import wiring out of this Jest VM; the adapters delegate to the
// stock SQLite readers and sync engine, with an explicit synthetic owner lease.
jest.mock(
  '../src/routes/recentSourceReader',
  () => require('../test-support/appRecordsForegroundAdapters').recentSource,
);
jest.mock(
  '../src/healthkit/autoSyncLocal',
  () => require('../test-support/appRecordsForegroundAdapters').automaticSync,
);
jest.mock(
  '../src/storage/useLegacyMemoryMaintenance',
  () => require('../test-support/appRecordsForegroundAdapters').maintenance,
);
jest.mock('../src/routes/RecordsSnapshotSurface');
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const before = '2026-12-01T00:00:00.000Z';
const mediaTitle = 'Synthetic foreground document';
const mediaId = 'synthetic-foreground-document';
const memoryId = 'synthetic-foreground-memory';
const memoryRow = 'records-recent-source-memory:agent:' + memoryId;
const key = 'unchanged-anchor';

/** Observe the stock App callback and source readers; only native inputs are fake. */
test.each([false, true])(
  'App foreground status-only writer (enabled = %s)',
  async requested => {
    const db = openOpSqliteFileQueue();
    mockDatabase = guardedNativeDatabase(
      db.database,
      undefined,
      async (work, observe) => {
        // Model the native terminal receipt only after fixture SQLite settles.
        await db.database.transaction(work);
        observe('committed');
      },
    );
    await runMigrations(mockDatabase);
    mockRepository = bindProtectedLocalRepositories(
      createRecordRepository(mockDatabase),
      mockDatabase,
      () => true,
    );
    const source: Parameters<typeof mockRepository.put<'source_record'>>[1] = {
      id: mediaId,
      sourceKind: 'medical_document',
      ingestedAt: before,
      title: mediaTitle,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    };
    await mockRepository.put('source_record', source);
    await new SqlCipherAgentMemoryStorage(mockDatabase).append({
      id: memoryId,
      text: 'Synthetic body',
      vector: new Float32Array([1]),
      tags: [],
      entities: [],
      importance: 0.5,
      createdAt: Date.parse(before),
      reinforcements: 0,
      meta: {
        memoryKey: 'synthetic-foreground-memory',
        kind: 'preference',
        provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      },
    });
    const statusKey = healthKitAutoSyncStatusCheckpointKey;
    if (requested) {
      await mockRepository.putSyncCheckpoint({
        key: healthKitAutoSyncCheckpointKey('workouts'),
        value: 'requested',
        updatedAt: before,
      });
      await mockRepository.putSyncCheckpoint({
        key: healthKitSampleChangesCheckpointKey('workouts', 'workouts'),
        value: key,
        updatedAt: before,
      });
    }
    const samples = jest.mocked(nativeHealthKit.querySampleChanges);
    samples.mockClear().mockResolvedValue(page({ cursor: key }));
    let media = 0;
    let stamps = 0;
    db.observeSubmit(query => {
      if (
        query.includes('total_changes() AS local, schema_version, data_version')
      )
        stamps++;

      if (
        query.includes(
          'FROM source_records INDEXED BY source_records_recent_page_idx',
        )
      )
        media++;
    });
    const listeners = new Set<(phase: AppStateStatus) => void>();
    const lifecycle = new Set<
      Parameters<
        NonNullable<ReturnType<typeof conversationExecutionNative>>['subscribe']
      >[0]
    >();
    const appSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((name, listener) => {
        if (name === 'change') listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      });
    const starting = AppState.currentState;
    AppState.currentState = 'active';
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...recentTestExecution,
      currentPhase: () =>
        AppState.currentState === 'active' ? 'active' : 'background',
      protectedDataAvailable: async () => AppState.currentState === 'active',
      subscribe(listener) {
        lifecycle.add(listener);
        return () => {
          lifecycle.delete(listener);
        };
      },
    });
    const appointments = createAppointmentStore();
    const view = await render(
      <App loadAppointments={async () => appointments.repository} />,
    );
    try {
      if (requested) {
        await waitFor(async () =>
          expect(
            (await mockRepository.getSyncCheckpoint(statusKey))?.value,
          ).toBe('complete'),
        );
      }
      await fireEvent.press(
        await screen.findByTestId('navigation-tab-records'),
      );
      await screen.findByText(mediaTitle);
      const baseline = media;
      const beforeProof = stamps;
      expect(baseline).toBeGreaterThan(0);
      const initialStatus = (await mockRepository.getSyncCheckpoint(statusKey))
        ?.updatedAt;
      const phase = (next: 'active' | 'background') =>
        act(async () => {
          AppState.currentState = next;
          for (const listener of [...lifecycle]) listener({ kind: 'phase' });
          for (const listener of [...listeners]) listener(next);
          if (next === 'active')
            for (const listener of [...lifecycle])
              listener({ kind: 'foreground' });
        });
      await phase('background');
      await phase('active');
      if (requested) {
        await waitFor(async () => {
          expect(
            (await mockRepository.getSyncCheckpoint(statusKey))?.updatedAt,
          ).not.toBe(initialStatus);
          expect(samples).toHaveBeenCalledTimes(2);
        });
      } else {
        expect(samples).not.toHaveBeenCalled();
      }
      await screen.findByText(mediaTitle);
      await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
      await fireEvent.press(screen.getByTestId('navigation-tab-records'));
      await screen.findByText(mediaTitle);
      expect(media).toBe(baseline);
      // The active writer shares this SQL stamp with other consumers. The
      // writer-free run isolates return, and both runs count the media query.
      if (!requested) expect(stamps).toBe(beforeProof);
      expect(
        (
          await mockRepository.getSyncCheckpoint(
            healthKitSampleChangesCheckpointKey('workouts', 'workouts'),
          )
        )?.value,
      ).toBe(requested ? key : undefined);
      if (!requested) {
        await screen.findByTestId(memoryRow);
        const hidden = { includeHiddenElements: true };
        const writer = openSqliteTestDatabase(db.filename);
        const editedTitle = 'Synthetic revised foreground document';
        try {
          await phase('background');
          expect(screen.getByText(mediaTitle, hidden)).toBeOnTheScreen();
          expect(
            screen.getByTestId('records-recent-sources', hidden),
          ).toHaveProp('pointerEvents', 'none');
          expect(media).toBe(baseline);
          expect(stamps).toBe(beforeProof);
          await act(async () => {
            await createRecordRepository(writer.database).put('source_record', {
              ...source,
              title: editedTitle,
            });
            notifyRecentSourceSaved();
          });
          expect(screen.queryByText(mediaTitle, hidden)).toBeNull();
          await phase('active');
          await screen.findByText(editedTitle);
          await screen.findByTestId(memoryRow);

          await phase('background');
          expect(screen.getByTestId(memoryRow, hidden)).toBeOnTheScreen();
          // A different facade of the canonical owner publishes the real
          // durable memory event while the Records action lease is absent.
          const memory = new SqlCipherAgentMemoryStorage(
            agentMemoryDatabaseFacade(mockDatabase),
          );
          await act(async () => memory.tombstone(memoryId));
          expect(screen.queryByTestId(memoryRow, hidden)).toBeNull();
          await phase('active');
          await screen.findByText(editedTitle);
          expect(screen.queryByTestId(memoryRow, hidden)).toBeNull();
        } finally {
          writer.close();
        }
      }
    } finally {
      await view.unmount();
      appSpy.mockRestore();
      AppState.currentState = starting;
      await db.close();
    }
  },
);
