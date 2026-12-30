import { bindScopedPersonalMemoryReader } from '../../healthEvidence/scopedPersonalEvidenceRead';
import type { OverviewMetricLocalData } from './overviewStepChangeEvidence';
import { createProtectedNextAppointmentSource } from './conversationNextAppointment';
import {
  createCurrentProtectedOverviewSources,
  type createProtectedOverviewStepSource,
} from './stockProtectedOverviewSources';
import { providerVisiblePersistedMemory } from '../../memory/providerVisibleMemory';
import { createConversationLocalAccess } from './conversationLocalAccess';
import { registerConversationReadOperation } from './conversationReadOperation';
import {
  createConversationHistoryWrites,
  type ConversationHistoryWrites,
} from './conversationHistoryWrites';
import { createLocalE5RagService } from '../../rag/localE5RagService';
import type { LocalE5RagService } from '../../rag/localE5RagService';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { LocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { createLiveHealthProofLease } from '../../healthEvidence/healthContext/liveHealthProofLease';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { createSummaryArtifactDiscovery } from './summaryArtifactDiscovery';
import type { SymptomSummaryStorage } from '../../diseaseHypotheses/savedSummaries';
import type { createConversationArtifactDiscovery } from './conversationArtifactDiscovery';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { createResearchArtifactStorage } from '../../storage/researchArtifactStorage';
import type { createResearchArtifactDiscovery } from './researchArtifactDiscovery';
export type { StaleEvidenceArtifact } from './transcriptInvalidations';
export interface AiFeatureLocalData
  extends
    LocalEvidenceData,
    OverviewMetricLocalData,
    Partial<ConversationHistoryWrites> {
  readonly restoreOverviewStepSource?: import('./overviewStepEvidence').RestoreOverviewStepSource;
  readonly readOverviewStepSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewStepSource'];
  readonly nextAppointmentSource?: ReturnType<
    typeof createProtectedNextAppointmentSource
  >;
  /** Lend currentness only for the existing staged Live health source read. */
  readonly borrowLiveHealthProof?: ReturnType<
    typeof createLiveHealthProofLease
  >;
  /** Checks the protected original and source generation; this does not authorize a new transmission. */
  validateConversationPhotoInput?(
    input: import('../../ragConversation/conversationSubmittedInput').ConversationSubmittedInput,
    signal: AbortSignal,
  ): Promise<boolean>;
  readonly isCurrentDatabase?: () => boolean;
  readonly repository: LocalHealthEvidenceRepository;
  readonly rag: Pick<LocalE5RagService, 'index' | 'search'>;
  readonly memoryStorage: Pick<SqlCipherAgentMemoryStorage, 'listRecords'>;
  loadMemoryRecords(): Promise<readonly PersistedMemoryRecord[]>;
  summaryArtifactDiscovery?(
    registry: LocalEvidenceReferenceRegistry,
  ): Promise<ReturnType<typeof createSummaryArtifactDiscovery>>;
  conversationArtifactDiscovery?(
    registry: LocalEvidenceReferenceRegistry,
  ): Promise<ReturnType<typeof createConversationArtifactDiscovery>>;
  /** Opens the same encrypted database used by the other local AI repositories. */
  openConversationArtifactStorage?(): Promise<
    ReturnType<typeof createConversationArtifactStorage>
  >;
  openResearchArtifactStorage?(): Promise<
    ReturnType<typeof createResearchArtifactStorage>
  >;
  researchArtifactDiscovery?(): Promise<
    ReturnType<typeof createResearchArtifactDiscovery>
  >;
}
let opening: Promise<AiFeatureLocalData> | null = null;
let openedData: AiFeatureLocalData | null = null;
/** Shares one SQLCipher-backed local data surface across record, transcript, and reviewed-memory reads. */
export function openAiFeatureLocalData(): Promise<AiFeatureLocalData> {
  if (openedData?.isCurrentDatabase?.() === false) opening = openedData = null;
  opening ??= openDefault().catch(error => {
    opening = openedData = null;
    throw error;
  });
  return opening;
}
async function openDefault(): Promise<AiFeatureLocalData> {
  const database = await openLocalAgentMemoryDatabase();
  const repository = createLocalHealthEvidenceRepository(database);
  const rag = createLocalE5RagService(database);
  const memoryStorage = new SqlCipherAgentMemoryStorage(database);
  let summaryStorage: SymptomSummaryStorage | undefined;
  // One storage per open database: its first use sets its schema up, and a write
  // while a voice call proves its result unchanged would drop that result.
  let research: ReturnType<typeof createResearchArtifactStorage> | undefined;
  const researchStorage = async () => {
    const module = await import('../../storage/researchArtifactStorage');
    return (research ??= module.createResearchArtifactStorage(database));
  };
  const summaryDiscovery = async (
    scoped: AiFeatureLocalData,
    registry: LocalEvidenceReferenceRegistry,
  ) => {
    const [
      { createSummaryArtifactDiscovery },
      { createSymptomSummaryStorage },
    ] = await Promise.all([
      import('./summaryArtifactDiscovery'),
      import('../../storage/symptomSummaryStorage'),
    ]);
    return createSummaryArtifactDiscovery({
      database,
      // Share one lazy schema setup per protected database owner. Each
      // discovery still reads current rows with its own registry and readers.
      storage: (summaryStorage ??= createSymptomSummaryStorage(database)),
      data: scoped,
      registry,
    });
  };
  const current = () =>
    typeof isCurrentLocalAgentMemoryDatabase !== 'function' ||
    isCurrentLocalAgentMemoryDatabase(database);
  const data: AiFeatureLocalData = {
    // Only advertise Steps when this local storage adapter can issue its
    // guarded projection; unrelated startup/restore never needs that port.
    ...createCurrentProtectedOverviewSources(database),
    nextAppointmentSource: createProtectedNextAppointmentSource(current),
    borrowLiveHealthProof: createLiveHealthProofLease(
      database,
      isCurrentLocalAgentMemoryDatabase,
    ),
    repository,
    isCurrentDatabase: current,
    ...createConversationHistoryWrites(database),
    rag,
    memoryStorage,
    ...createLocalEvidenceData(database),
    loadMemoryRecords: async () =>
      (await memoryStorage.load(true)).filter(providerVisiblePersistedMemory),
    summaryArtifactDiscovery: registry => summaryDiscovery(data, registry),
    ...createConversationLocalAccess(
      database,
      () => data,
      undefined,
      isCurrentLocalAgentMemoryDatabase,
    ),
    async validateConversationPhotoInput(input, signal) {
      const [
        { createConversationArtifactStorage },
        { createConversationPhotoInputValidator },
      ] = await Promise.all([
        import('../../storage/conversationArtifactStorage'),
        import('./conversationPhotoInputValidation'),
      ]);
      return createConversationPhotoInputValidator(
        createConversationArtifactStorage(database),
      )(input, signal);
    },
    openResearchArtifactStorage: researchStorage,
    async researchArtifactDiscovery() {
      const [storage, { createResearchArtifactDiscovery }] = await Promise.all([
        researchStorage(),
        import('./researchArtifactDiscovery'),
      ]);
      return createResearchArtifactDiscovery(storage);
    },
  };
  registerConversationReadOperation(data, summaryDiscovery);
  bindScopedPersonalMemoryReader(data);
  openedData = data;
  return data;
}
