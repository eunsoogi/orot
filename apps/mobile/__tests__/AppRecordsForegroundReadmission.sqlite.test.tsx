import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules, type AppStateStatus } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import App from '../App';
import { openOpSqliteFileQueue } from '../test-support/opSqliteFileQueueFixture';
import { createAppointmentStore } from '../test-helpers/appointmentStore';
import { guardedNativeDatabase } from '../src/storage/protectedReadEpoch';
import { bindProtectedLocalRepositories } from '../src/storage/workoutStepAnchorContract';
import {
  expectCoveredRecordsInvalidation,
  seedCoveredRecordsMemory,
} from '../test-support/appRecordsCoveredInvalidation';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import { recentTestExecution } from '../src/routes/testSupport/recentRecordsRouteTestSupport';
import { notifyWorkoutObservationSelectionCommitted } from '../src/healthkit/foregroundWorkoutObservation';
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
const mockEnableWorkoutObserver = jest.fn();
jest.mock('../src/healthkit/nativeBridge', () => ({
  ...jest.requireActual('../src/healthkit/nativeBridge'),
  workoutChangeBridge: () => ({
    subscribe: () => () => {},
    setEnabled: mockEnableWorkoutObserver,
  }),
  healthKit: {
    ...jest.requireActual('../src/healthkit/nativeBridge').healthKit,
    querySampleChanges: jest.fn(),
  },
}));
jest.mock('../src/healthkit/workoutAnchoredObservation', () => ({
  ...jest.requireActual('../src/healthkit/workoutAnchoredObservation'),
  loadWorkoutObservationStorage: async () =>
    require('../src/storage/secureDatabase'),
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
jest.mock('../src/generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: (before: undefined, options: unknown) =>
    require('../src/generatedReports/certifiedRecentMaterialPage').readProtectedRecentMaterialPage(
      { database: mockDatabase, isCurrent: () => true },
      before,
      options,
    ),
}));
jest.mock('../src/routes/RecordsSnapshotSurface');
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const before = '2026-12-01T00:00:00.000Z';
const mediaTitle = 'Synthetic foreground document';
const memoryId = 'synthetic-foreground-memory';
const memoryRow = 'records-recent-source-memory:agent:' + memoryId;
const key = 'unchanged-anchor';

/** Observe the stock App callback and source readers; only native inputs are fake. */
test.each([false, true])(
  'App retains Records after startup sync and foreground return (enabled = %s)',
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
      id: 'synthetic-foreground-document',
      sourceKind: 'medical_document',
      ingestedAt: before,
      title: mediaTitle,
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    };
    await mockRepository.put('source_record', source);
    await seedCoveredRecordsMemory(mockDatabase, memoryId, before);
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
    mockEnableWorkoutObserver.mockClear();
    const samples = jest.mocked(nativeHealthKit.querySampleChanges);
    samples.mockClear().mockResolvedValue(page({ cursor: key }));
    let media = 0;
    let stamps = 0;
    let materials = 0;
    const statements: string[] = [];
    db.observeControl(query => statements.push(query));
    db.observeSubmit(query => {
      statements.push(query);
      if (
        query.includes(
          'SELECT id, recent_created_at_ms AS clock FROM agent_memory_records',
        )
      )
        materials++;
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
    const native = NativeModules.ConversationExecutionModule;
    NativeModules.ConversationExecutionModule = {
      addListener: jest.fn(),
      removeListeners: jest.fn(),
      protectedDataAvailable: jest.fn(async () => true),
    };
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
      const shown = await screen.findByText(mediaTitle);
      await screen.findByTestId(memoryRow);
      const baseline = media;
      const beforeProof = stamps;
      const initialMaterials = materials;
      const originalMemory = screen.getByTestId(memoryRow);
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
      const returnStart = statements.length;
      await phase('background');
      await phase('active');
      expect(samples).toHaveBeenCalledTimes(requested ? 1 : 0);
      await screen.findByText(mediaTitle);
      await fireEvent.press(screen.getByTestId('navigation-tab-overview'));
      await fireEvent.press(screen.getByTestId('navigation-tab-records'));
      expect(screen.getByText(mediaTitle)).toBe(shown);
      if (!requested) {
        await act(async () => {
          for (const notify of [...lifecycle])
            notify({ kind: 'protectedData', available: false });
        });
        expect(screen.getByText(mediaTitle)).toBe(shown);
        await act(async () => {
          for (const notify of [...lifecycle])
            notify({ kind: 'protectedData', available: true });
        });
      }
      expect(statements.slice(returnStart)).toEqual([]);
      expect(
        (await mockRepository.getSyncCheckpoint(statusKey))?.updatedAt,
      ).toBe(initialStatus);
      expect(screen.getByTestId(memoryRow)).toBe(originalMemory);
      expect(screen.getByText(mediaTitle)).toBe(shown);
      expect(screen.queryByTestId('records-recent-sources-loading')).toBeNull();
      expect(media).toBe(baseline);
      expect(materials).toBe(initialMaterials);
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
      if (!requested)
        await expectCoveredRecordsInvalidation({
          queue: db,
          database: mockDatabase,
          phase,
          source,
          mediaTitle,
          memoryId,
          memoryRow,
          expectNoReads() {
            expect(media).toBe(baseline);
            expect(stamps).toBe(beforeProof);
          },
        });
      mockEnableWorkoutObserver.mockClear();
      await act(async () => {
        await mockRepository.putSyncCheckpoint({
          key: healthKitAutoSyncCheckpointKey('workouts'),
          value: requested ? 'disabled' : 'requested',
          updatedAt: new Date().toISOString(),
        });
        notifyWorkoutObservationSelectionCommitted();
      });
      await waitFor(() =>
        expect(mockEnableWorkoutObserver).toHaveBeenLastCalledWith(!requested),
      );
    } finally {
      await view.unmount();
      appSpy.mockRestore();
      AppState.currentState = starting;
      NativeModules.ConversationExecutionModule = native;
      await db.close();
    }
  },
);
