import { restoredArtifactFields } from '../../ragConversation/dailyReportSectionLayout';
import { conversationArtifactTimestampMetadata } from '../../storage/archivedConversationPresentationMetadata';
import type { ConversationCaptureOwner } from './evidenceCaptureBatch';
import type { ConversationArtifact } from '../../storage/conversationArtifactCodec';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  readHistoryObservationAliases,
  type ObservationHydrationOwner,
} from './readHistoryObservationAliases';
import { restoreRetainedSources } from './restoreRetainedSources';
import { bindConversationSources } from './conversationSourceBindings';
import {
  isGeneratedSummarySource,
  isGeneratedConversationSource,
  isGeneratedResearchSource,
  isOriginalConversationSource,
  isConversationPhotoSource,
} from '../../conversationTools/conversationArtifactSources';
import { restoreConversationSummarySource } from './restoreConversationSummarySource';
import {
  restoreConversationParentSource,
  type ParentSnapshot,
} from './restoreConversationParentSource';
import { restoreResearchSource } from './restoreResearchSource';
import { rebindConversationVisitCandidates } from './rebindConversationVisitCandidates';
import { registerConversationPhotoEvidence } from './conversationPhotoEvidence';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
type ParentHydration = (
  id: string,
  discovery: Parameters<ParentSnapshot>[0],
) => ReturnType<ParentSnapshot>;
/** Restore opaque source links only while the saved result and every local input remain current. */
export type RestoreInput = {
  readonly id: string;
  readonly storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'read'
  >;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly data: AiFeatureLocalData;
  readonly signal: AbortSignal;
  readonly boundCaptureOwner?: ConversationCaptureOwner;
  readonly observationHydration?: ObservationHydrationOwner;
};
export async function restoreConversationArtifact(
  input: RestoreInput,
  reads = input.storage,
  parentSnapshot?: Parameters<typeof restoreConversationArtifactSnapshot>[2],
) {
  if (input.signal.aborted) return null;
  // Initial page hydration may borrow report calculations, never live alias authority.
  return hydrate(
    input,
    await reads.read(input.id),
    true,
    parentSnapshot,
    reads,
  );
}
/** Only the page reader may hydrate an already validated batch snapshot. Its final
 * readMany fence is mandatory before publication. Live aliases always retain the
 * original strict storage, never this snapshot or a snapshot-serving proxy. */
export function restoreConversationArtifactSnapshot(
  input: RestoreInput,
  saved: ConversationArtifact | null,
  parentSnapshot?: ParentHydration,
) {
  return hydrate(input, saved, false, parentSnapshot);
}

async function hydrate(
  input: RestoreInput,
  saved: ConversationArtifact | null,
  recheck: boolean,
  parentSnapshot?: ParentHydration,
  reads = input.storage,
) {
  if (
    !saved ||
    saved.id !== input.id ||
    saved.citations === undefined ||
    input.signal.aborted
  )
    return null;
  // A database row alone cannot prove a staged native original still exists unchanged.
  if (
    saved.submittedInput?.ocr &&
    !(await input.data.validateConversationPhotoInput?.(
      saved.submittedInput,
      input.signal,
    ))
  )
    return null;
  // Generic restoration cannot perform the closed treatment claim checks.
  // Keep treatment turns out of both visible history and model context until
  // the treatment-specific reopen path is integrated with this source binding.
  if (saved.treatmentContext) return null;
  const initial =
    !recheck && input.observationHydration
      ? await readHistoryObservationAliases(input.observationHydration, saved)
      : undefined;
  if (input.signal.aborted) return null;
  const restored = await restoreRetainedSources(
    saved.sources.filter(isOriginalConversationSource),
    input.registry,
    input.data,
    // Conversation rebinds aliases; it never reviews the saved prose as a summary.
    'omit',
    input.observationHydration?.current() ? initial : undefined,
    { signal: input.signal, scope: 'overview' },
  );
  if (restored.sourceChanged || input.signal.aborted) return null;
  const photoSources = saved.sources.filter(isConversationPhotoSource);
  if (photoSources.length) {
    if (
      !saved.submittedInput?.ocr ||
      !input.data.validateConversationPhotoInput
    )
      return null;
    const submitted = saved.submittedInput;
    const photoItems = registerConversationPhotoEvidence({
      submitted,
      registry: input.registry,
      isCurrent: signal =>
        input.data.validateConversationPhotoInput!(submitted, signal),
    });
    for (const source of photoSources) {
      const item = photoItems.find(
        candidate =>
          stableJson(input.registry.resolve(candidate)) ===
          stableJson(source.reference),
      );
      if (!item) return null;
      restored.mapping.set(stableJson(source.reference), referenceOnly(item));
    }
  }
  let inheritedSourceUnknown = restored.archivedWorkout;
  for (const source of saved.sources) {
    if (
      !isGeneratedSummarySource(source) &&
      !isGeneratedConversationSource(source) &&
      !isGeneratedResearchSource(source)
    )
      continue;
    const current = isGeneratedResearchSource(source)
      ? await restoreResearchSource(
          source,
          input.registry,
          input.data,
          input.signal,
        )
      : isGeneratedSummarySource(source)
        ? await restoreConversationSummarySource(
            source,
            input.registry,
            input.data,
            input.signal,
          )
        : await restoreConversationParentSource(
            source,
            input.registry,
            input.data,
            input.signal,
            parentSnapshot
              ? discovery => parentSnapshot(source.id, discovery)
              : undefined,
          );
    if (!current) return null;
    inheritedSourceUnknown ||= current.sourceStatus === 'unknown';
    restored.mapping.set(stableJson(source.reference), current.reference);
  }
  const sourceAliases = saved.sources.map(source =>
    restored.mapping.get(stableJson(source.reference)),
  );
  if (sourceAliases.some(ref => !ref)) return null;
  // Recheck the native original before the final database read, which fences concurrent deletion.
  if (
    saved.submittedInput?.ocr &&
    !(await input.data.validateConversationPhotoInput?.(
      saved.submittedInput,
      input.signal,
    ))
  )
    return null;
  const latest = recheck ? await reads.read(input.id) : saved;
  if (!latest) return null;
  // Snapshot hydration already owns these exact bytes. Canonicalize once for
  // both bindings and output; a live reread still gets its independent digest.
  const revision = fingerprint(saved);
  if ((recheck && fingerprint(latest) !== revision) || input.signal.aborted)
    return null;
  const bound = bindConversationSources({
    citations: sourceAliases as NonNullable<(typeof sourceAliases)[number]>[],
    parentId: saved.id,
    parentRevision: revision,
    captureOwner: input.boundCaptureOwner,
    storage: input.storage,
    registry: input.registry,
  });
  if (!bound || input.signal.aborted) return null;
  const bySource = new Map(
    saved.sources.map((source, index) => [
      stableJson(source.reference),
      bound[index]!,
    ]),
  );
  const citations = saved.citations.map(ref => bySource.get(stableJson(ref)));
  if (citations.some(ref => !ref)) return null;
  const visitCandidates = saved.visitQuestions
    ? rebindConversationVisitCandidates(saved.visitQuestions, bySource)
    : undefined;
  if (saved.visitQuestions && !visitCandidates) return null;
  return {
    id: saved.id,
    sessionId: saved.sessionId,
    ...conversationArtifactTimestampMetadata(saved),
    providerId: saved.providerId,
    modelId: saved.modelId,
    ...restoredArtifactFields(saved),
    status: saved.status,
    question: saved.question,
    ...(saved.submittedInput ? { submittedInput: saved.submittedInput } : {}),
    answer: saved.answer,
    ...(saved.initialResponse
      ? { initialResponse: saved.initialResponse }
      : {}),
    ...(saved.healthSummary ? { healthSummary: saved.healthSummary } : {}),
    ...(saved.visitQuestions
      ? {
          visitQuestions: {
            appointmentId: saved.visitQuestions.appointmentId,
            candidates: visitCandidates!,
          },
        }
      : {}),
    revision,
    sources: bound,
    citations: citations as NonNullable<(typeof citations)[number]>[],
    sourceStatus:
      inheritedSourceUnknown ||
      saved.sources.some(
        source => source.reference.sourceKind === 'external_medical',
      )
        ? ('unknown' as const)
        : ('current' as const),
  };
}
