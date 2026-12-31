import { observeVisitEvidencePhase } from './evidencePhaseDiagnostics';
import { settleScopedValidation } from '../../healthEvidence/healthContext/scopedValidationSettlement';
import { checkedUpcomingCalendarAppointment } from './appointmentFreshness';
import type { Appointment } from '@orot/domain';
import type { VisitQuestionHealthContextSource } from '@orot/domain';
import { LOCAL_MEMORY_MAX_RESULTS } from '@orot/agent-runtime';
import type { EvidenceRecordIdentity } from '../../healthEvidence/currentEvidenceChunks';
import {
  localEvidenceFingerprint,
  mapMemoryHitToVisitQuestionEvidence,
  mapRagHitToVisitQuestionEvidence,
  VISIT_QUESTION_RECORD_KINDS,
  visitQuestionCitationKey,
} from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type { VisitQuestionEvidenceItem } from './taskContract';
import type { VisitQuestionEvidenceMetadata } from './evidence';

export type {
  VisitQuestionQueryPort,
  VisitQuestionEvidenceRepository,
  VisitQuestionChunkBuilder,
  RevalidateVisitEvidence,
} from './visitEvidenceRevalidationTypes';
import type {
  VisitQuestionQueryPort,
  VisitQuestionEvidenceRepository,
  VisitQuestionChunkBuilder,
  RevalidateVisitEvidence,
} from './visitEvidenceRevalidationTypes';

/** Rechecks Calendar, RAG, transcript revisions, and reviewed memory before display or save. */
export function createVisitQuestionEvidenceRevalidator(input: {
  readonly appointment: Appointment;
  readonly query: string;
  readonly metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'];
  readonly queryService: VisitQuestionQueryPort;
  readonly repository: VisitQuestionEvidenceRepository;
  readonly buildChunks: VisitQuestionChunkBuilder;
  readonly currentTime: () => string;
  readonly validateGeneratedArtifact?: (
    citation: VisitQuestionEvidenceItem,
    metadata: VisitQuestionEvidenceMetadata,
  ) => Promise<boolean>;
  readonly validateHealthContext?: (
    source: VisitQuestionHealthContextSource,
    requireCurrent?: (check: () => boolean) => void,
  ) => Promise<boolean>;
  /** Conversation photos and meals live outside the record rows. */
  readonly validateConversationSource?: (
    source: NonNullable<VisitQuestionEvidenceMetadata['conversationSource']>,
  ) => Promise<boolean>;
}): RevalidateVisitEvidence {
  // The caller's object is not a live authority. Capture exact revision once.
  const revision = localEvidenceFingerprint(input.appointment);
  const appointmentId = input.appointment.id;
  const currentAppointment = async () => {
    const now = input.currentTime();
    if (!Number.isFinite(Date.parse(now))) return false;
    const result = await observeVisitEvidencePhase('evidence_appointment', () =>
      input.queryService.queryNextConfirmedCalendarAppointment(now),
    );
    if (result.status !== 'available' || result.appointment === null)
      return false;
    // Check against the answering clock too; the SELECT can wait in the queue.
    const checked = checkedUpcomingCalendarAppointment(
      result.appointment,
      input.currentTime(),
      appointmentId,
    );
    return (
      checked.kind === 'available' &&
      localEvidenceFingerprint(checked.appointment) === revision
    );
  };
  return (citations, options) => {
    const originals = citations.map(citation =>
      input.metadataByCitation.get(visitQuestionCitationKey(citation)),
    );
    return settleScopedValidation({
      sameSources: () =>
        citations.every(
          (citation, index) =>
            originals[index] ===
            input.metadataByCitation.get(visitQuestionCitationKey(citation)),
        ),
      validate: final => validate(citations, options, final),
    });
  };
  async function validate(
    citations: Parameters<RevalidateVisitEvidence>[0],
    options: Parameters<RevalidateVisitEvidence>[1],
    final: (checks: readonly (() => boolean)[]) => boolean | Promise<boolean>,
  ) {
    // Empty evidence is valid only for an explicitly source-free visit question.
    if (citations.length === 0 && !options?.allowEmpty) return false;
    const periodStamps: (() => boolean)[] = [];
    try {
      if (!(await currentAppointment())) return false;

      for (const citation of citations) {
        if (!input.metadataByCitation.has(visitQuestionCitationKey(citation)))
          return false;
      }
      const personalCitations = citations.filter(
        citation =>
          citation.sourceKind === 'personal_record' &&
          !input.metadataByCitation.get(visitQuestionCitationKey(citation))
            ?.healthContextSource &&
          !input.metadataByCitation.get(visitQuestionCitationKey(citation))
            ?.conversationSource,
      );
      for (const citation of citations) {
        if (citation.sourceKind === 'generated_artifact') continue;
        const metadata = input.metadataByCitation.get(
          visitQuestionCitationKey(citation),
        );
        const conversation = metadata?.conversationSource;
        // A missing validator cannot vouch for a photo or meal that changed.
        if (
          conversation &&
          !(await input.validateConversationSource?.(conversation))
        )
          return false;
        const period = metadata?.healthContextSource;
        if (
          period &&
          !(await observeVisitEvidencePhase('evidence_period', async () =>
            input.validateHealthContext?.(period, check =>
              periodStamps.push(check),
            ),
          ))
        )
          return false;
      }
      if (personalCitations.length > 0) {
        const identities = personalCitations.map(citation => {
          const metadata = input.metadataByCitation.get(
            visitQuestionCitationKey(citation),
          );
          return metadata?.recordKind && metadata.evidenceRecordId
            ? { kind: metadata.recordKind, id: metadata.evidenceRecordId }
            : undefined;
        });
        if (identities.some(identity => !identity)) return false;
        const currentChunks = await observeVisitEvidencePhase(
          'evidence_records',
          () =>
            input.buildChunks(input.repository, {
              identities: identities.filter(
                (identity): identity is EvidenceRecordIdentity =>
                  Boolean(identity),
              ),
            }),
        );
        for (const citation of personalCitations) {
          const metadata = input.metadataByCitation.get(
            visitQuestionCitationKey(citation),
          );
          if (!metadata?.recordKind || !metadata.evidenceRecordId) return false;
          const currentChunk = currentChunks.find(
            candidate =>
              candidate.metadata.evidenceId === metadata.evidenceRecordId &&
              candidate.metadata.sourceId === citation.sourceId &&
              VISIT_QUESTION_RECORD_KINDS[candidate.metadata.recordType] ===
                metadata.recordKind,
          );
          if (!currentChunk) return false;
          const current = await observeVisitEvidencePhase(
            'evidence_records',
            () =>
              mapRagHitToVisitQuestionEvidence(input.repository, {
                chunk: currentChunk,
                score: 0,
                lexicalRank: null,
                vectorRank: null,
              }),
          );
          if (
            visitQuestionCitationKey(current.item) !==
            visitQuestionCitationKey(citation)
          ) {
            return false;
          }
        }
      }

      const memoryCitations = citations.filter(
        citation => citation.sourceKind === 'reviewed_memory',
      );
      const memoryGroups = new Map<string, typeof memoryCitations>();
      for (const citation of memoryCitations) {
        const query =
          input.metadataByCitation.get(visitQuestionCitationKey(citation))
            ?.memorySearchQuery ?? input.query;
        const group = memoryGroups.get(query) ?? [];
        group.push(citation);
        memoryGroups.set(query, group);
      }
      for (const [query, group] of memoryGroups) {
        const currentMemory = await observeVisitEvidencePhase(
          'evidence_memory',
          () =>
            input.queryService.searchMemory(query, LOCAL_MEMORY_MAX_RESULTS),
        );
        if (currentMemory.status !== 'available') return false;
        const currentKeys = new Set(
          currentMemory.hits
            .map(mapMemoryHitToVisitQuestionEvidence)
            .filter(
              (value): value is NonNullable<typeof value> => value !== null,
            )
            .map(value => visitQuestionCitationKey(value.item)),
        );
        if (
          group.some(
            citation => !currentKeys.has(visitQuestionCitationKey(citation)),
          )
        ) {
          return false;
        }
      }
      for (const citation of citations) {
        if (citation.sourceKind !== 'generated_artifact') continue;
        const metadata = input.metadataByCitation.get(
          visitQuestionCitationKey(citation),
        );
        if (
          !metadata?.generatedArtifactSource ||
          !input.validateGeneratedArtifact ||
          !(await input.validateGeneratedArtifact(citation, metadata))
        )
          return false;
      }
      // An edit/deletion may happen during any awaited citation check.
      return (
        (citations.length ? await currentAppointment() : true) &&
        (await final(periodStamps))
      );
    } catch {
      return false;
    }
  }
}
