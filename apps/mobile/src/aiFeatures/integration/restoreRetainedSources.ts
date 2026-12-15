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
import { fingerprint, stableJson } from './evidenceUtils';
import { healthOverviewFacts } from './healthOverviewFacts';
import {
  healthContextContent,
  registerHealthContextEvidence,
} from './healthContextEvidence';
import {
  manualHistorySummaryReviewEvidence,
  readSavedManualHistorySource,
} from './manualHistoryEvidence';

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
  ownerSignal?: AbortSignal,
) {
  const review = typeof projection === 'string' ? projection : projection.saved;
  const mapping = new Map<string, EvidenceReference>();
  let sourceChanged = false;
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
          content: healthContextContent(source.scope, report),
        });
      mapping.set(stableJson(source.reference), referenceOnly(current));
      continue;
    }
    if (source.reference.sourceKind === 'external_medical') {
      mapping.set(stableJson(source.reference), reference);
      continue;
    }
    if (overviewStepLocator(reference.locator)) {
      const restored = ownerSignal
        ? await restoreOverviewStepEvidence(source, registry, data, ownerSignal)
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
    const readSource = async (
      signal: AbortSignal,
    ): Promise<EvidenceSourceReadResult> => {
      if (signal.aborted) return { status: 'unavailable' };
      // A single memory or manual-history item cannot stand in for additional stored dependencies.
      const special = source.records.filter(
        record =>
          record.kind === 'reviewed_memory' || record.kind === 'manual_history',
      );
      if (
        !source.records.length ||
        (special.length > 0 && source.records.length !== 1) ||
        (reference.sourceKind === 'reviewed_memory') !==
          (special[0]?.kind === 'reviewed_memory')
      )
        return { status: 'unavailable' };
      const records = [];
      for (const descriptor of source.records) {
        if (descriptor.kind === 'reviewed_memory') {
          const memory = (await data.loadMemoryRecords()).find(
            item => item.id === descriptor.id,
          );
          if (!memory) return { status: 'missing' };
          if (
            fingerprint({ text: memory.text, meta: memory.meta }) !==
            descriptor.revision
          )
            return { status: 'changed' };
          return {
            status: 'available',
            document: { sourceKind: 'reviewed_memory', record: memory },
          };
        }
        if (descriptor.kind === 'manual_history')
          return readSavedManualHistorySource(descriptor, data.manualHistory);
        const record = await data.repository.readRecord(
          descriptor.kind,
          descriptor.id,
          signal,
        );
        if (!record) return { status: 'missing' };
        if (fingerprint(record) !== descriptor.revision)
          return { status: 'changed' };
        records.push({
          kind: descriptor.kind,
          record,
        } as import('../../healthEvidence/localEvidenceRepository').LocalHealthEvidenceRecord);
      }
      const stale = await data.loadStaleArtifacts(
        records.map(entry => ({ kind: entry.kind, id: entry.record.id })),
        signal,
      );
      if (stale.length) return { status: 'changed' };
      return signal.aborted
        ? { status: 'unavailable' }
        : {
            status: 'available',
            document: { sourceKind: 'personal_record', records },
          };
    };
    const sourceRead =
      initial?.get(source) ?? (await readSource(new AbortController().signal));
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
      readSource,
      validate: async signal =>
        (await readSource(signal)).status === 'available',
    });
    mapping.set(stableJson(source.reference), referenceOnly(current));
  }
  return { mapping, sourceChanged, reviewEvidence };
}
