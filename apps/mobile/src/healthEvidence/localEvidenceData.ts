import { acquireIndependentReadEpoch } from '../storage/protectedReadEpoch';
import { createTypedHeartRateEvidenceReader } from './typedHeartRateEvidence';
import { historyStalenessRead } from './historyObservationHydrationOwner';
import {
  readAvailableHealthContextWindow,
  type ResolveHealthContextWindow,
} from './healthContext/availableWindow';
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
import { readDailyReportSnapshot } from './healthContext/dailyReportSnapshot';
import {
  createHealthContextReader,
  type HealthContextReader,
} from './healthContext/reader';

export interface LocalEvidenceData {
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
  readonly acquireHeartRateSourceEpoch?: () => ReturnType<
    typeof acquireIndependentReadEpoch
  >;
  readonly resolveHealthContextWindow?: ResolveHealthContextWindow;
  readonly manualHistory: ManualHistoryRepository;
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

const protectedChunkReaders = new WeakSet<
  LocalEvidenceData['loadCurrentChunks']
>();
const initialPersonalChunkReaders = new WeakMap<
  LocalEvidenceData['loadCurrentChunks'],
  LocalEvidenceData['loadCurrentChunks']
>();

/** Optimize the initial ordinary personal-record snapshot only. Subsequent
 * source and provider reproof still use the original current-chunk reader. */
export function loadInitialPersonalEvidenceChunks(
  data: Pick<LocalEvidenceData, 'loadCurrentChunks'>,
  identities: readonly EvidenceRecordIdentity[],
  signal: AbortSignal,
) {
  const admitted = initialPersonalChunkReaders.get(data.loadCurrentChunks);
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
  if (!protectedChunkReaders.has(owned)) return undefined;
  const allowed = new Set(admitted.map(typedKey));
  return (
    identities: readonly EvidenceRecordIdentity[],
    signal: AbortSignal,
  ) =>
    signal.aborted ||
    data.loadCurrentChunks !== owned ||
    !identities.every(identity => allowed.has(typedKey(identity)))
      ? Promise.resolve([])
      : owned(identities, signal);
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
  protectedChunkReaders.add(loadCurrentChunks);
  initialPersonalChunkReaders.set(loadCurrentChunks, (identities, signal) =>
    readCurrentEvidenceChunks(database, identities, signal, true),
  );
  const prepare = () => {
    // SQL ranking may sort private values. Keep temporary query state off plaintext disk.
    prepared ??= database
      .execute('PRAGMA temp_store = MEMORY')
      .then(() => undefined)
      .catch(error => {
        prepared = undefined;
        throw error;
      });
    return prepared;
  };
  return {
    manualHistory,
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
    // The reader already prepares private temporary storage and generation guards.
    // Keep its factory identity so history operations can share reports without
    // treating arbitrary wrappers as trusted owners or caching source validity.
    readHealthContext,
    acquireHeartRateSourceEpoch: () => acquireIndependentReadEpoch(database),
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
