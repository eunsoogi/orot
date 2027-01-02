import { readRetainedRecordSource } from './readRetainedRecordSource';
import { validOverviewWorkoutHeartRateSource } from './overviewWorkoutHeartRateEvidence';
import { hasHeartRateAnswerSource } from './heartRateAnswerReuse';
import {
  overviewStepLocator,
  restoreOverviewStepEvidence,
} from './overviewStepRetainedEvidence';
import type { EvidenceReference, EvidenceItem } from '@orot/agent-runtime';
import type { SavedSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { isPeriodSummarySource } from '../../diseaseHypotheses/savedSummaries';
import {
  isGeneratedSummarySource,
  isGeneratedConversationSource,
  isGeneratedResearchSource,
} from '../../conversationTools/conversationArtifactSources';
import { restoreConversationSummarySource } from './restoreConversationSummarySource';
import { restoreConversationParentSource } from './restoreConversationParentSource';
import { restoreResearchSource } from './restoreResearchSource';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import { healthContextRevision } from '../../healthEvidence/healthContext/scope';
import type { AiFeatureLocalData } from './localData';
import type {
  EvidenceSourceReadResult,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import { healthOverviewFacts } from './healthOverviewFacts';
import {
  healthContextValues,
  registerHealthContextEvidence,
} from './healthContextEvidence';
import { manualHistorySummaryReviewEvidence } from './manualHistoryEvidence';

/** Rebuild aliases after checking every durable revision. Only callers reviewing
 * saved prose need projected review documents; their default remains unchanged. */
export async function restoreRetainedSources(
  sources: readonly SavedSummarySource[],
  registry: LocalEvidenceReferenceRegistry,
  data: AiFeatureLocalData,
  projection:
    | 'project'
    | 'omit'
    | 'medication-period'
    | { saved: 'omit' | 'medication-period' } = 'project',
  initial?: ReadonlyMap<SavedSummarySource, EvidenceSourceReadResult>,
  display?: { signal: AbortSignal; scope: 'overview' | 'heart-rate' },
) {
  const review = typeof projection === 'string' ? projection : projection.saved;
  const mapping = new Map<string, EvidenceReference>();
  let sourceChanged = false;
  let archivedWorkout = false;
  const reviewEvidence: EvidenceItem[] = [];
  for (const source of sources) {
    // Stored data can contain extra fields; only the public reference contract may enter a new alias.
    const reference = referenceOnly(source.reference);
    if (
      isGeneratedSummarySource(source) ||
      isGeneratedConversationSource(source) ||
      isGeneratedResearchSource(source)
    ) {
      const signal = new AbortController().signal;
      const restored = isGeneratedResearchSource(source)
        ? await restoreResearchSource(source, registry, data, signal)
        : isGeneratedSummarySource(source)
          ? await restoreConversationSummarySource(
              source,
              registry,
              data,
              signal,
              typeof projection === 'string' ? undefined : 'saved-source',
            )
          : await restoreConversationParentSource(
              source,
              registry,
              data,
              signal,
            );
      if (!restored) {
        sourceChanged = true;
        // Keep a non-resolving alias so a removed parent cannot become an undefined citation or leak its local ID.
        const unavailable = registry.add({
          reference,
          content: '',
          validate: async () => false,
          readSource: async () => ({ status: 'unavailable' }),
        });
        mapping.set(stableJson(source.reference), referenceOnly(unavailable));
      } else mapping.set(stableJson(source.reference), restored.reference);
      continue;
    }
    if (isPeriodSummarySource(source)) {
      const read = data.readHealthContext;
      const report = read
        ? await read(source.scope.window, [source.scope.topic])
        : undefined;
      // Reuse the comparison within this source even for a custom mutable reader.
      const matches =
        report &&
        healthContextRevision(source.scope, report) === source.revision;
      sourceChanged ||= !matches;
      const current =
        report && read
          ? registerHealthContextEvidence({
              registry,
              read,
              report,
              scope: source.scope,
              original: reference,
              expectedRevision: source.revision,
              retained: { period: source },
            })
          : registry.add({
              reference,
              content: '',
              validate: async () => false,
              readSource: async () => ({ status: 'unavailable' }),
            });
      if (
        report &&
        matches &&
        (review === 'project' ||
          (review === 'medication-period' &&
            source.scope.topic === 'medications'))
      )
        reviewEvidence.push({
          ...source.reference,
          content: healthContextValues(source.scope, report),
        });
      mapping.set(stableJson(source.reference), referenceOnly(current));
      continue;
    }
    if (source.reference.sourceKind === 'external_medical') {
      mapping.set(stableJson(source.reference), reference);
      continue;
    }
    // Only saved Conversation viewers may reopen a workout's local sources.
    // Cold execution and review never inherit a previous native read.
    const workoutSignal =
      display &&
      review === 'omit' &&
      validOverviewWorkoutHeartRateSource(source)
        ? display.signal
        : undefined;
    archivedWorkout ||= !!workoutSignal;
    if (!workoutSignal && overviewStepLocator(reference.locator)) {
      const restored =
        display &&
        (display.scope === 'overview' || hasHeartRateAnswerSource([reference]))
          ? await restoreOverviewStepEvidence(
              source,
              registry,
              data,
              display.signal,
            )
          : undefined;
      sourceChanged ||= !restored;
      const mapped =
        restored ??
        registry.add({
          reference,
          content: '',
          validate: async () => false,
          readSource: async () => ({ status: 'unavailable' }),
        });
      if (review === 'project' && restored) reviewEvidence.push(restored);
      mapping.set(stableJson(source.reference), referenceOnly(mapped));
      continue;
    }
    const readSource = (signal: AbortSignal) =>
      readRetainedRecordSource(source, data, signal, !!workoutSignal);
    const sourceRead = workoutSignal
      ? await readSource(workoutSignal)
      : (initial?.get(source) ??
        (await readSource(new AbortController().signal)));
    sourceChanged ||= sourceRead.status !== 'available';
    // Local-only saved-prose review needs original semantics; this evidence never enters provider requests.
    if (
      review === 'project' &&
      sourceRead.status === 'available' &&
      sourceRead.document.sourceKind === 'personal_record'
    )
      reviewEvidence.push({
        ...source.reference,
        content:
          'health_overview: ' +
          JSON.stringify({
            records: sourceRead.document.records.map(healthOverviewFacts),
          }),
      });
    if (
      review === 'project' &&
      sourceRead.status === 'available' &&
      sourceRead.document.sourceKind === 'manual_history'
    )
      reviewEvidence.push(
        manualHistorySummaryReviewEvidence(
          source.reference,
          sourceRead.document.evidence,
        ),
      );
    const current = registry.add({
      reference,
      content: '',
      retained: { records: source.records },
      readSource,
      validate: async signal =>
        (await readSource(signal)).status === 'available',
    });
    mapping.set(stableJson(source.reference), referenceOnly(current));
  }
  return { mapping, sourceChanged, reviewEvidence, archivedWorkout };
}
