import type { SourceRecord } from '@orot/domain';
import {
  createRecordRepository,
  runMigrations,
  type RecordRepository,
  type SqlDatabase,
} from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  createOwnedMedicalDocumentDeletion,
  deleteMedicalDocument,
} from '../../medicalDocuments/medicalDocumentDeletion';
import { createMedicalDocumentImportService } from '../../medicalDocuments/medicalDocumentImportService';
import { medicalDocumentFileDeletion } from '../../medicalDocuments/medicalDocumentNativeBridge';
import {
  openStockRepository,
  removeStockSource,
} from '../../medicalDocuments/medicalDocumentSourceRemoval';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import {
  createRecordingLibraryService,
  recordingLibraryService,
} from '../../recording/recordingLibraryService';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { attachReadableRecordList } from '../../storage/readableRecordList';
import {
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { launch } from '../../storage/testSupport/deletedMemoryText';
import { openMemory } from '../../storage/testSupport/memoryMadeFromRecord';
import { finishStoppedDeletions } from '../finishStoppedDeletions';
import { removeLocalSourceWithMemory } from '../removeSourceWithMemory';
import {
  fileStore,
  save,
  syntheticSource,
  type Files,
  type Kind,
} from './syntheticSources';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));
jest.mock('../../storage/nativeProtectedData', () => ({
  ...jest.requireActual('../../storage/nativeProtectedData'),
  createNativeProtectedDataWitness: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalAgentMemoryDatabase',
    'openLocalStorage',
  ),
);
// The app loads these on use, which a Jest host cannot do.
jest.mock('../../medicalDocuments/medicalDocumentSourceRemoval', () => ({
  ...jest.requireActual('../../medicalDocuments/medicalDocumentSourceRemoval'),
  openStockRepository: jest.fn(),
  removeStockSource: jest.fn(),
}));

/** The lock of the phone, as the app hears of it. */
export function phoneLock(available = true) {
  const listeners = new Set<{ lost(): void; back?(): void }>();
  const lock = {
    available,
    asked: jest.fn(),
    set(value: boolean) {
      lock.available = value;
      for (const { lost, back } of [...listeners]) value ? back?.() : lost();
    },
  };
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    confirmAvailable: async () => {
      lock.asked();
      return lock.available;
    },
    subscribeToLoss(lost: () => void, back?: () => void) {
      const listener = { lost, back };
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as never);
  return lock;
}

export const withoutLockSignal = () =>
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue(null);

type Opened = {
  readonly database: SqlDatabase;
  readonly files: Files;
  readonly kind: Kind;
  /** Runs in step 2, inside the transaction that removes the rows. */
  readonly inStep2?: () => Promise<void> | void;
  readonly recordingStopped?: () => Promise<void>;
};

// The app keeps one search index for each database.
const step2Of = new WeakMap<SqlDatabase, () => Promise<void> | void>();

/** The app over one open database: its real services, with the synthetic files
 * and without the modules that need a phone. */
export function openApp({
  database,
  files: state,
  kind,
  inStep2 = () => {},
  recordingStopped = async () => {},
}: Opened) {
  const records = attachReadableRecordList(
    createRecordRepository(database),
    database,
  );
  const files = fileStore(state, kind);
  step2Of.set(database, inStep2);
  const memory = () => openMemory(database);
  jest.mocked(openLocalStorage).mockResolvedValue(records);
  jest.mocked(openStockRepository).mockResolvedValue(records);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest.mocked(createLocalE5RagService).mockReturnValue({
    prepare: async () => {},
    deleteChunks: async () => step2Of.get(database)!(),
  } as never);
  const removeSource = async (
    id: string,
    expected?: RecordRepository,
    verify?: (source: SourceRecord) => void,
  ) =>
    removeLocalSourceWithMemory(
      id,
      await memory(),
      undefined,
      expected,
      verify,
    );
  jest.mocked(removeStockSource).mockImplementation(removeSource);
  if (kind === 'document') Object.assign(medicalDocumentFileDeletion, files);
  const library = createRecordingLibraryService({
    loadRepository: async () => records,
    openMemory: memory,
    removeSource: removeLocalSourceWithMemory,
    audioDeletion: files as never,
    assertRecordingStopped: recordingStopped,
    finishStopped: finishStoppedDeletions,
  });
  Object.assign(recordingLibraryService, {
    finishStoppedDeletion: library.finishStoppedDeletion,
  });
  const documentService = (pick?: unknown) =>
    createMedicalDocumentImportService({
      loadRepository: async () => records,
      isCurrentRepository: () => true,
      retainedConversationSourceIds: async () => [],
      fileDeletion: {
        ...files,
        ensureOriginal: async () => {},
        discard: async () => {},
      } as never,
      pick: pick as never,
      finishStopped: finishStoppedDeletions,
    });
  const documents = documentService();
  const deleteListed = createOwnedMedicalDocumentDeletion({
    repository: async () => records,
    files: files as never,
    removeSource,
  });
  return {
    records,
    library,
    documents,
    documentService,
    /** What the app does as it opens the database. */
    start: () => finishStoppedDeletions(records),
    /** The rows of the library, as its screen gets them. */
    list: async (): Promise<readonly SourceRecord[]> =>
      kind === 'recording'
        ? (await library.listSummaries!()).map(item => item.source)
        : documents.listDocuments(),
    delete: (id: string, from: 'list' | 'detail', owns = () => true) => {
      if (kind === 'recording')
        return from === 'list'
          ? library.deleteRecording(id)
          : library.deleteRecordingFromDetail!(id);
      return from === 'detail'
        ? deleteMedicalDocument(id)
        : deleteListed({
            document: syntheticSource(id, kind) as never,
            expectedRepository: records,
            owns,
          });
    },
  };
}

/** The start of the app: a new connection, migrations and the real setup. */
export async function restart(filename: string) {
  const connection = openSqliteTestDatabase(filename);
  await runMigrations(connection.database);
  await launch(connection.database);
  return connection;
}

type StopAt = 'step 2 fails' | 'closed between the steps';
/** Delete as the person does, and stop after the marks. Closing the app is a
 * copy of the database and the files at that moment. `saveOver` stores first what
 * was made from the source. */
export async function stopDeletion(
  f: { database: SqlDatabase; filename: string },
  kind: Kind,
  at: StopAt,
  from: 'list' | 'detail' = 'list',
  saveOver?: (id: string, kept: string) => Promise<unknown>,
) {
  await launch(f.database);
  const id = await save(f.database, kind);
  const kept = await save(f.database, kind);
  await saveOver?.(id, kept);
  const files: Files = { [id]: 'original', [kept]: 'original' };
  const copy = `${f.filename}.closed`;
  let closedFiles: Files = {};
  const app = openApp({
    database: f.database,
    files,
    kind,
    inStep2: () => {
      throw new Error('Synthetic step 2 failure');
    },
  });
  const step2 = app.records.sourceRecords.delete;
  jest
    .spyOn(app.records.sourceRecords, 'delete')
    .mockImplementation(async (...args) => {
      await f.database.execute(`VACUUM INTO '${copy}'`);
      closedFiles = { ...files };
      return step2.apply(app.records.sourceRecords, args);
    });
  await expect(app.delete(id, from)).rejects.toThrow();
  const closed = at === 'closed between the steps';
  const left = closed ? closedFiles : files;
  expect(left[id]).toBe(closed ? 'pending' : 'original');
  return { id, kept, files: left, filename: closed ? copy : f.filename };
}
