import type { VisitQuestionCaveat } from '@orot/domain';
import { visitConversationSources } from './conversationSources';
import type {
  AgentMemoryService,
  AgentMemoryStoreView,
} from '@orot/agent-memory';
import {
  openLocalAgentMemory,
  openLocalAgentMemoryStore,
} from '../../memory/localAgentMemory';
import type { LocalE5EmbeddingProvider } from '../../rag/localE5EmbeddingProvider';
import { localMemoryProvider } from '../../memory/localMemoryProvider';
import { providerVisibleAgentMemory } from '../../memory/providerVisibleMemory';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
import { openLocalE5RagService } from '../../rag/localE5RagService';
import { openLocalRecordQueryService } from '../localRecordQuery';
import { prepareVisitQuestionContext } from './evidenceService';
import { loadSecureDatabaseModule } from './secureDatabaseLoader';
import type {
  SavedQuestionRevision,
  VisitQuestionCandidate,
} from './taskContract';
import { saveReviewedVisitQuestions } from './persistence';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../../providers/selection/types';
import {
  DEFAULT_MULTI_AGENT_BUDGET,
  type OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { runScopedVisitQuestionWorkflow as runVisitQuestionWorkflow } from './scopedVisitQuestionWorkflow';
import { createBoundedVisitQuestionChunkBuilder } from './boundedEvidenceChunks';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import type { VisitQuestionEvidenceItem } from './taskContract';
import type { VisitQuestionEvidenceMetadata } from './evidence';

let localMemoryEmbedder: LocalE5EmbeddingProvider | null = null;

/**
 * Opens encrypted local sources, reuses one Rememori embedder, and forwards
 * caller cancellation into initial evidence preparation.
 */
export async function prepareUpcomingVisitQuestionContext(input: {
  readonly now: string;
  readonly appointmentId?: string;
  readonly maxEvidenceItems: number;
  readonly signal?: AbortSignal;
  /** A save asks whether the database may be used before it reads anything. */
  readonly forSave?: boolean;
  readonly allowEligibleVisitEdit?: boolean;
  readonly validateGeneratedArtifact?: (
    citation: VisitQuestionEvidenceItem,
    metadata: VisitQuestionEvidenceMetadata,
  ) => Promise<boolean>;
}) {
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  if (input.forSave) {
    // Refused while the phone is locked, so a refused save reads no record.
    const { openLocalAgentMemoryDatabase } = await loadSecureDatabaseModule();
    await ensureConversationArtifactSchema(
      await openLocalAgentMemoryDatabase(),
    );
  }
  const [secureDatabase, rag] = await Promise.all([
    loadSecureDatabaseModule(),
    openLocalE5RagService(),
  ]);
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  const repository = await secureDatabase.openLocalStorage();
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  let memory: AgentMemoryService | undefined;
  let memoryStore: AgentMemoryStoreView | undefined;
  try {
    localMemoryEmbedder ??= localMemoryProvider();
    memory = await openLocalAgentMemory(localMemoryEmbedder);
  } catch {
    // The query layer reports unavailable memory while retaining usable local RAG evidence.
  }
  if (memory && localMemoryEmbedder) {
    try {
      memoryStore = await openLocalAgentMemoryStore(localMemoryEmbedder);
    } catch {
      // Graph search reports unavailable instead of falling back to the query service.
    }
  }
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  const queryService = await openLocalRecordQueryService(memory);
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  const localDatabase = await secureDatabase.openLocalAgentMemoryDatabase();
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  const localData = createLocalEvidenceData(localDatabase);
  const prepared = await prepareVisitQuestionContext({
    ...input,
    queryService,
    store: memoryStore,
    repository: {
      ...repository,
      get: createLocalHealthEvidenceRepository(localDatabase).readRecord,
    },
    ...(memory
      ? {
          memory: {
            getById: providerVisibleAgentMemory(memory).getById,
            listRecords: new SqlCipherAgentMemoryStorage(localDatabase)
              .listRecords,
          },
        }
      : {}),
    rag,
    readHealthContext: localData.readHealthContext,
    resolveHealthContextWindow: localData.resolveHealthContextWindow,
    validateGeneratedArtifact: input.validateGeneratedArtifact,
    conversation: visitConversationSources,
    buildChunks: createBoundedVisitQuestionChunkBuilder(async () =>
      createLocalEvidenceData(
        await secureDatabase.openLocalAgentMemoryDatabase(),
      ),
    ),
  });
  if (prepared.status !== 'ready') return prepared;
  return {
    ...prepared,
    async saveReviewedQuestions(
      questions: readonly VisitQuestionCandidate[],
      expectedSavedQuestions: readonly SavedQuestionRevision[],
      generationCaveats?: readonly VisitQuestionCaveat[],
      generationQuestionIds?: readonly string[],
      generationNotices?: readonly string[],
    ) {
      // The memory step reads the catalog of saved answers in the save itself.
      await ensureConversationArtifactSchema(localDatabase);
      return saveReviewedVisitQuestions({
        appointmentId: prepared.appointment.id,
        expectedAppointmentRevision: prepared.appointmentRevision,
        questions,
        expectedSavedQuestions,
        generationCaveats,
        generationQuestionIds,
        generationNotices,
        evidence: prepared.evidence,
        repository,
        memory,
        onMemoryRetired: () =>
          notifyCommittedAgentMemoryVisibility(localDatabase),
        now: new Date().toISOString(),
        revalidateEvidence: prepared.revalidateEvidence,
      });
    },
  };
}

/** Gives the review screen only validated suggestions and a separate explicit-save action. */
export async function generateUpcomingVisitQuestionRecommendations(input: {
  readonly now: string;
  readonly maxEvidenceItems: number;
  readonly selection: ProviderSelection | null;
  readonly providerOptions: readonly ProviderSelectionOption[];
  readonly recipient?: string;
  readonly confirmConsent?: (
    request: OutboundProcessingRequest,
  ) => Promise<boolean>;
  readonly signal?: AbortSignal;
}) {
  if (input.signal?.aborted) return { status: 'cancelled' as const };
  // Reserve capacity for model-selected research; preparation itself loads only the appointment.
  const initialEvidenceLimit = Math.min(
    input.maxEvidenceItems,
    DEFAULT_MULTI_AGENT_BUDGET.maxEvidenceItems - 3,
  );
  const prepared = await prepareUpcomingVisitQuestionContext({
    ...input,
    maxEvidenceItems: initialEvidenceLimit,
  });
  if (prepared.status !== 'ready') return prepared;
  const result = await runVisitQuestionWorkflow({
    prepared,
    selection: input.selection,
    providerOptions: input.providerOptions,
    recipient: input.recipient,
    confirmConsent: input.confirmConsent,
    signal: input.signal,
  });
  if (result.status !== 'ready') return result;
  return {
    ...result,
    saveReviewedQuestions(
      questions: readonly VisitQuestionCandidate[],
      expectedSavedQuestions: readonly SavedQuestionRevision[],
      generationCaveats?: readonly VisitQuestionCaveat[],
      generationQuestionIds?: readonly string[],
      generationNotices?: readonly string[],
    ) {
      return prepared.saveReviewedQuestions(
        questions,
        expectedSavedQuestions,
        generationCaveats,
        generationQuestionIds,
        generationNotices,
      );
    },
  };
}
