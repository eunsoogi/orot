import { projectVisitSensorEvidence } from './providerSensorEvidence';
import type { ResolveHealthContextWindow } from '../../healthEvidence/healthContext/availableWindow';
import { buildVisitContext } from './visitContext';
import type { Appointment } from '@orot/domain';
import { checkedUpcomingCalendarAppointment } from './appointmentFreshness';
import type { LocalE5RagService } from '../../rag/localE5RagService';
import {
  createVisitQuestionEvidenceRevalidator,
  type RevalidateVisitEvidence,
  type VisitQuestionChunkBuilder,
  type VisitQuestionQueryPort,
} from './evidenceRevalidation';
import { visitQuestionCitationKey } from './evidence';
import { visitAppointmentRevision } from './visitAppointmentRevision';
import { selectedVisitQuery } from './selectedVisitQuery';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import { hasConflictingHealthObservations } from './evidenceCollection';
import type { VisitQuestionEvidenceItem } from './taskContract';
import type { VisitQuestionEvidenceMetadata } from './evidence';
import type {
  EvidenceReference,
  EvidenceSearchRuntime,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';
import { createVisitHealthContext } from './healthContext';
import type { VisitConversationSourcePort } from './conversationEvidence';
import { createCitedSources, type CitedSourcePorts } from './citedSource';
import { reloadPersonalVisitEvidence } from './reloadPersonalEvidence';
import {
  searchVisitQuestionEvidence,
  type VisitQuestionSearchSource,
} from './evidenceSearch';
type VisitQuestionRagPort = Pick<LocalE5RagService, 'index' | 'search'>;
export type VisitQuestionContextResult =
  | { readonly status: 'cancelled' }
  | { readonly status: 'no_confirmed_upcoming_appointment' }
  | {
      readonly status: 'ready';
      readonly appointment: Appointment;
      readonly appointmentRevision: string;
      readonly store?: EvidenceSearchRuntime['store'];
      readonly appointmentContext: {
        readonly effectiveAt: string;
        readonly timeZoneIdentifier: string | null;
        readonly title: string;
        readonly clinicLabel?: string;
        readonly reason?: string;
        readonly note?: string;
      };
      readonly query: string;
      readonly evidence: VisitQuestionEvidenceCollection;
      readonly healthContextTool?: EvidenceSearchTool;
      readonly overviewHealthContextTool?: EvidenceSearchTool;
      readonly scopedHealthRun?: import('../../healthEvidence/healthContext/scopedHealthRun').ScopedHealthRun;
      readonly disposeHealthContextProof?: () => Promise<void>;
      readonly captureOverviewEmptyPeriod?: import('./overviewVisitPeriodEmptyProof').CaptureVisitPeriodEmpty;
      readonly searchEvidence: (
        query: string,
        maxEvidenceItems: number,
        sourceKind: VisitQuestionSearchSource,
        signal?: AbortSignal,
        runtime?: EvidenceSearchRuntime,
        documentsOnly?: boolean,
      ) => Promise<VisitQuestionEvidenceCollection>;
      readonly revalidateEvidence: RevalidateVisitEvidence;
      readonly reloadPersonalEvidence: (
        reference: EvidenceReference,
      ) => Promise<VisitQuestionEvidenceItem | undefined>;
      readonly loadCitedSource: ReturnType<
        typeof createCitedSources
      >['loadCitedSource'];
    };
export async function prepareVisitQuestionContext(input: {
  readonly now: string;
  readonly appointmentId?: string;
  readonly maxEvidenceItems: number;
  readonly queryService: VisitQuestionQueryPort;
  readonly store?: EvidenceSearchRuntime['store'];
  readonly repository: CitedSourcePorts['repository'];
  /** Reads one remembered note by its identity for a save. */
  readonly memory?: CitedSourcePorts['memory'];
  readonly rag: VisitQuestionRagPort;
  readonly buildChunks: VisitQuestionChunkBuilder;
  readonly currentTime?: () => string;
  readonly readHealthContext?: HealthContextReader;
  readonly resolveHealthContextWindow?: ResolveHealthContextWindow;
  readonly validateGeneratedArtifact?: (
    citation: VisitQuestionEvidenceItem,
    metadata: VisitQuestionEvidenceMetadata,
  ) => Promise<boolean>;
  readonly signal?: AbortSignal;
  /** Conversation photos and meals: a current check and a reload for save. */
  readonly conversation?: VisitConversationSourcePort;
  readonly allowEligibleVisitEdit?: boolean;
}): Promise<VisitQuestionContextResult> {
  if (!Number.isFinite(Date.parse(input.now))) {
    throw new Error(
      'Visit-question preparation needs a valid current timestamp.',
    );
  }
  if (input.signal?.aborted) return { status: 'cancelled' };
  const queryService = selectedVisitQuery(
    input.queryService,
    input.repository,
    input.appointmentId,
  );
  let result: Awaited<
    ReturnType<VisitQuestionQueryPort['queryNextConfirmedCalendarAppointment']>
  >;
  try {
    result = await queryService.queryNextConfirmedCalendarAppointment(
      input.now,
    );
  } catch (error) {
    if (input.signal?.aborted) return { status: 'cancelled' };
    throw error;
  }
  if (input.signal?.aborted) return { status: 'cancelled' };
  if (result.status !== 'available' || result.appointment === null) {
    return { status: 'no_confirmed_upcoming_appointment' };
  }
  const checked = checkedUpcomingCalendarAppointment(
    result.appointment,
    input.now,
    input.appointmentId,
  );
  if (checked.kind === 'invalid') {
    throw new Error(
      'The confirmed Calendar appointment is no longer a valid local record.',
    );
  }
  if (checked.kind !== 'available')
    return { status: 'no_confirmed_upcoming_appointment' };
  const appointment = checked.appointment;
  const { context, query } = buildVisitContext(appointment);
  const initialEvidence: VisitQuestionEvidenceCollection = {
    batch: { items: [], coverage: [], conflicts: [] },
    metadataByCitation: new Map(),
    memoryStatus: 'not_searched',
  };
  if (input.signal?.aborted) return { status: 'cancelled' };
  const metadataByCitation = new Map(initialEvidence.metadataByCitation);
  const evidence = { ...initialEvidence, metadataByCitation };
  const healthContext = input.readHealthContext
    ? createVisitHealthContext(
        input.readHealthContext,
        metadataByCitation,
        input.resolveHealthContextWindow,
        input.signal,
      )
    : undefined;
  let hasMaterialConflict = initialEvidence.batch.conflicts.length > 0;
  const searchEvidence = async (
    searchQuery: string,
    maxEvidenceItems: number,
    sourceKind: VisitQuestionSearchSource,
    signal?: AbortSignal,
    runtime?: EvidenceSearchRuntime,
    documentsOnly?: boolean,
  ) => {
    const raw = await searchVisitQuestionEvidence({
      query: searchQuery,
      maxEvidenceItems,
      sourceKind,
      store: runtime?.store,
      documentsOnly,
      repository: input.repository,
      rag: input.rag,
      buildChunks: input.buildChunks,
      signal,
    });
    const searched = await projectVisitSensorEvidence({
      collection: raw,
      repository: input.repository,
      periodTool: healthContext?.tool,
      metadata: metadataByCitation,
      signal,
    });
    for (const [key, metadata] of searched.metadataByCitation)
      metadataByCitation.set(key, metadata);
    hasMaterialConflict ||=
      searched.batch.conflicts.length > 0 ||
      hasConflictingHealthObservations(
        [...metadataByCitation.values()].map(metadata => ({ metadata })),
      );
    return {
      ...searched,
      batch: {
        ...searched.batch,
        conflicts: hasMaterialConflict
          ? [
              'Conflicting health observation values exist for the same concept and time.',
            ]
          : [],
      },
    };
  };
  const revalidateEvidence = createVisitQuestionEvidenceRevalidator({
    appointment,
    query,
    metadataByCitation,
    queryService,
    repository: input.repository,
    buildChunks: input.buildChunks,
    currentTime: input.currentTime ?? (() => new Date().toISOString()),
    validateHealthContext: healthContext?.validate,
    validateGeneratedArtifact: input.validateGeneratedArtifact,
    validateConversationSource: input.conversation?.validate,
    allowEligibleVisitEdit: input.allowEligibleVisitEdit,
  });
  const { loadCitedSource, stillCurrentForSave } = createCitedSources(
    { ...input, reloadPeriod: healthContext?.reloadCited },
    metadataByCitation,
  );
  return {
    status: 'ready',
    appointment,
    appointmentRevision: visitAppointmentRevision(appointment),
    ...(input.store ? { store: input.store } : {}),
    appointmentContext: context,
    query,
    evidence,
    ...healthContext?.visitTools,
    searchEvidence,
    loadCitedSource,
    async reloadPersonalEvidence(reference) {
      if (parseHealthContextScope(reference.locator))
        return healthContext?.reload(reference);
      const mapped = await reloadPersonalVisitEvidence(
        input.repository,
        input.buildChunks,
        reference,
      );
      if (!mapped) return undefined;
      metadataByCitation.set(
        visitQuestionCitationKey(mapped.item),
        mapped.metadata,
      );
      return mapped.item;
    },
    async revalidateEvidence(citations, options) {
      const current = options?.atSave
        ? await stillCurrentForSave(citations)
        : await revalidateEvidence(citations, options);
      return current && !input.signal?.aborted;
    },
  };
}
