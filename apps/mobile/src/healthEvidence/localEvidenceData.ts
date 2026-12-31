import { readMedicalDocumentAvailableFrom } from './medicalDocumentAvailability';
import { createTypedHeartRateEvidenceReader } from './typedHeartRateEvidence';
import { historyStalenessRead } from './historyObservationHydrationOwner';
import {
  readAvailableHealthContextWindow,
  type ResolveHealthContextWindow,
} from './healthContext/availableWindow';
import { ensureMemoryOnlyTempStore } from '../storage/memoryOnlyTempStore';
import type { SqlDatabase } from '@orot/storage';
import { createManualHistoryRepository } from '@orot/storage';
import type { ManualHistoryRepository } from '@orot/storage';
import type { EvidenceChunk } from '@orot/rag';
import {
  findEvidenceIdentifiers,
  readEvidenceCandidates,
} from './evidenceCandidates';
import type { LocalEvidenceCandidates } from './evidenceCandidates';
import type { EvidenceCandidateScope } from './evidenceCandidateScope';
import { readManualHistoryCandidates } from './manualHistoryCandidates';
import type { ManualHistoryCandidateSelection } from './manualHistoryCandidates';
import {
  readCurrentEvidenceChunks,
  readSelectedStaleArtifacts,
} from './currentEvidenceChunks';
import type { EvidenceRecordIdentity } from './currentEvidenceChunks';
import { readSelectedHealthRecords } from './selectedHealthRecords';
import { readDailyReportSnapshot } from './healthContext/dailyReportSnapshot';
import {
  createSavedRecordingFinder,
  type FindSavedRecordings,
} from './savedRecordingCatalog';
import { readMealTimeSource } from './mealTimeSource';
import { holdRecords, type HoldRecords } from '../storage/readRecordsDeleted';
import { t } from '../i18n';
import {
  createHealthContextReader,
  type HealthContextReader,
} from './healthContext/reader';

export interface LocalEvidenceData {
  /** Whether a record that a request read is deleted from now on. */
  readonly holdRecords?: HoldRecords;
  /** Exact ticked rows; optional so other evidence owners need no new port. */
  readonly readSelectedHealthRecords?: (
    ...args: Parameters<typeof readSelectedHealthRecords> extends [
      unknown,
      ...infer A,
    ]
      ? A
      : never
  ) => ReturnType<typeof readSelectedHealthRecords>;
  readonly readTypedHeartRateEvidence?: ReturnType<
    typeof createTypedHeartRateEvidenceReader
  >;
  readonly readDailyReportSnapshot?: (
    ...args: Parameters<typeof readDailyReportSnapshot> extends [
      unknown,
      ...infer A,
    ]
      ? A
      : never
  ) => ReturnType<typeof readDailyReportSnapshot>;
  readonly readHealthContext?: HealthContextReader;
  readonly resolveHealthContextWindow?: ResolveHealthContextWindow;
  /** Earliest exam date (or import time) of a current imported medical document. */
  readonly readMedicalDocumentAvailableFrom?: (
    endAt: string,
    signal?: AbortSignal,
  ) => Promise<string | null>;
  /** Finds saved recordings by the title, time or visit the user said. */
  readonly findSavedRecordings?: FindSavedRecordings;
  readonly manualHistory: ManualHistoryRepository;
  /** Opens the meal behind a saved meal-time citation after a user tap. */
  readonly readMealTimeSource?: (
    meal: Parameters<typeof readMealTimeSource>[1],
    signal: AbortSignal,
  ) => ReturnType<typeof readMealTimeSource>;
  readManualHistoryCandidates(
    query: string,
    signal?: AbortSignal,
    scope?: EvidenceCandidateScope,
  ): Promise<ManualHistoryCandidateSelection>;
  readCandidates(
    query: string,
    signal?: AbortSignal,
    scope?: EvidenceCandidateScope,
  ): Promise<LocalEvidenceCandidates>;
  loadCurrentChunks(
    identities: readonly EvidenceRecordIdentity[],
    signal?: AbortSignal,
  ): Promise<EvidenceChunk[]>;
  loadStaleArtifacts(
    identities: readonly EvidenceRecordIdentity[],
    signal?: AbortSignal,
  ): Promise<readonly EvidenceRecordIdentity[]>;
  findIdentifiers(
    text: string,
    signal?: AbortSignal,
  ): Promise<readonly string[]>;
}

const boundedObservationChunkReaders = new WeakMap<
  LocalEvidenceData['loadCurrentChunks'],
  LocalEvidenceData['loadCurrentChunks']
>();

/** Share the bounded observation read only with the canonical database owner. */
export function loadInitialPersonalEvidenceChunks(
  data: Pick<LocalEvidenceData, 'loadCurrentChunks'>,
  identities: readonly EvidenceRecordIdentity[],
  signal: AbortSignal,
) {
  const admitted = boundedObservationChunkReaders.get(data.loadCurrentChunks);
  return admitted
    ? admitted(identities, signal)
    : data.loadCurrentChunks(identities, signal);
}

const typedKey = ({ kind, id }: EvidenceRecordIdentity) =>
  JSON.stringify([kind, id]);

/** Only this database-owned reader can narrow an already admitted snapshot later. */
export function bindSelectedCurrentEvidenceChunks(
  data: Pick<LocalEvidenceData, 'loadCurrentChunks'>,
  admitted: readonly EvidenceRecordIdentity[],
) {
  const owned = data.loadCurrentChunks;
  const bounded = boundedObservationChunkReaders.get(owned);
  if (!bounded) return undefined;
  const allowed = new Set(admitted.map(typedKey));
  return (
    identities: readonly EvidenceRecordIdentity[],
    signal: AbortSignal,
  ) =>
    signal.aborted ||
    data.loadCurrentChunks !== owned ||
    !identities.every(identity => allowed.has(typedKey(identity)))
      ? Promise.resolve([])
      : bounded(identities, signal);
}

/** Shares bounded evidence reads between all AI routes without opening another storage copy. */
export function createLocalEvidenceData(
  database: SqlDatabase,
): LocalEvidenceData {
  let prepared: Promise<void> | undefined;
  const readHealthContext = createHealthContextReader(database);
  const manualHistory = createManualHistoryRepository(database);
  const loadCurrentChunks: LocalEvidenceData['loadCurrentChunks'] = (
    identities,
    signal,
  ) => readCurrentEvidenceChunks(database, identities, signal);
  boundedObservationChunkReaders.set(loadCurrentChunks, (identities, signal) =>
    readCurrentEvidenceChunks(database, identities, signal, true),
  );
  const prepare = () => {
    // SQL ranking may sort private values. Keep temporary query state off plaintext disk.
    prepared ??= ensureMemoryOnlyTempStore(database).catch(error => {
      prepared = undefined;
      throw error;
    });
    return prepared;
  };
  return {
    holdRecords: reads => holdRecords(database, reads),
    manualHistory,
    readMealTimeSource: (meal, signal) =>
      readMealTimeSource(database, meal, signal),
    readSelectedHealthRecords: (selected, signal) =>
      readSelectedHealthRecords(database, selected, signal),
    readTypedHeartRateEvidence: createTypedHeartRateEvidenceReader(database),
    readDailyReportSnapshot: (calendar, scope, signal) =>
      readDailyReportSnapshot(database, calendar, scope, signal),
    readManualHistoryCandidates: (query, signal, scope) =>
      readManualHistoryCandidates(manualHistory, query, signal, scope),
    async resolveHealthContextWindow(signal, endAt, timeZone) {
      await prepare();
      let window: Awaited<ReturnType<ResolveHealthContextWindow>> = null;
      await database.transaction(async tx => {
        window = await readAvailableHealthContextWindow(
          tx,
          signal,
          endAt,
          timeZone,
        );
      });
      return window;
    },
    async readMedicalDocumentAvailableFrom(endAt, signal) {
      await prepare();
      let from: string | null = null;
      await database.transaction(async tx => {
        from = await readMedicalDocumentAvailableFrom(tx, endAt, signal);
      });
      return from;
    },
    // The reader already prepares private temporary storage and generation guards.
    // Keep its factory identity so history operations can share reports without
    // treating arbitrary wrappers as trusted owners or caching source validity.
    readHealthContext,
    findSavedRecordings: createSavedRecordingFinder(database, () =>
      t('ragConversation.recording.unnamed'),
    ),
    async readCandidates(query, signal, scope) {
      await prepare();
      return readEvidenceCandidates(database, query, signal, scope);
    },
    loadCurrentChunks,
    loadStaleArtifacts: historyStalenessRead(
      (identities, signal) =>
        readSelectedStaleArtifacts(database, identities, signal),
      database,
    ),
    findIdentifiers: (text, signal) =>
      findEvidenceIdentifiers(database, text, signal),
  };
}
