import { isProviderVisibleMemory } from '../../memory/providerVisibleMemory';
import { isAgentMemoryProvenance } from '@orot/agent-memory';
import type { LocalMemoryHit } from '@orot/agent-runtime';
import { HealthObservationSchema } from '@orot/domain';
import type { RecordRepository, RecordKind } from '@orot/storage';
import type { EvidenceChunk, HybridEvidenceSearchHit } from '@orot/rag';
import type { VisitQuestionEvidenceItem } from './taskContract';
import { readVisitEvidenceSnapshots } from './evidenceSourceSnapshots';

export interface VisitQuestionEvidenceMetadata {
  readonly sourceRecordIds: readonly string[];
  readonly sourceRecordRevisions: readonly {
    readonly sourceId: string;
    readonly revision: string;
  }[];
  readonly sourceDates: readonly {
    readonly sourceId: string;
    readonly date: string;
  }[];
  readonly recordKind?: RecordKind;
  readonly evidenceRecordId?: string;
  readonly evidenceSpanId?: string;
  readonly healthContextSource?: import('@orot/domain').VisitQuestionHealthContextSource;
  /** A Conversation photo observation or recorded meal; it has no record row. */
  readonly conversationSource?: import('@orot/domain').VisitQuestionConversationSource;
  /** Retains an AI parent as typed history, never as an independently verified clinical fact. */
  readonly generatedArtifactSource?: {
    readonly kind:
      'generated_summary' | 'generated_conversation' | 'generated_research';
    readonly type:
      | 'symptom_summary'
      | 'disease_possibilities'
      | 'daily_report'
      | 'conversation_turn'
      | 'research_publication'
      | 'research_web_explanation';
    readonly id: string;
    readonly revision: string;
  };
  /** Keeps each reviewed-memory citation tied to the bounded local query that found it. */
  readonly memorySearchQuery?: string;
  readonly healthObservationConflict?: {
    readonly conceptKey: string;
    readonly effectiveAt: string;
    readonly valueFingerprint: string;
  };
}

export const VISIT_QUESTION_RECORD_KINDS: Readonly<
  Record<EvidenceChunk['metadata']['recordType'], RecordKind>
> = {
  appointment: 'appointment',
  encounter: 'encounter',
  health_observation: 'health_observation',
  medication_assertion: 'medication_assertion',
  medication_definition: 'medication_definition',
  dose_event: 'dose_event',
  symptom_entry: 'symptom_entry',
  evidence_span: 'evidence_span',
  transcript_segment: 'transcript_segment',
};

function stableValue(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'string') {
    const encoded = JSON.stringify(value);
    return `s${encoded.length}:${encoded}`;
  }
  if (typeof value === 'number') {
    const encoded = Object.is(value, -0) ? '-0' : String(value);
    return `n${encoded.length}:${encoded}`;
  }
  if (typeof value === 'boolean') return value ? 'b1' : 'b0';
  if (Array.isArray(value)) {
    return `a${value.length}:${Array.from(value, stableValue).join('')}`;
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error('Evidence revisions require plain data objects.');
    }
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map(key => {
        const encodedKey = JSON.stringify(key);
        const encodedValue = stableValue(
          (value as Record<string, unknown>)[key],
        );
        return `${encodedKey.length}:${encodedKey}${encodedValue.length}:${encodedValue}`;
      })
      .join('');
    return `o${Object.keys(value).length}:${entries}`;
  }
  throw new Error('Evidence revisions require serializable record values.');
}

/** Exact canonical values prevent collisions from bypassing local freshness checks. */
export function localEvidenceFingerprint(value: unknown): string {
  return `local-v2-${stableValue(value)}`;
}

function healthObservationConflictFact(record: unknown) {
  const parsed = HealthObservationSchema.safeParse(record);
  if (!parsed.success) {
    throw new Error(
      'The current health observation no longer matches its record schema.',
    );
  }
  const observation = parsed.data;
  const value =
    observation.value.kind === 'quantity'
      ? {
          kind: observation.value.kind,
          amount: observation.value.amount,
          unit: observation.value.unit,
        }
      : observation.value;

  return {
    // These fingerprints stay in local metadata; the provider receives only a generic conflict notice.
    conceptKey: localEvidenceFingerprint({
      observationKind: observation.observationKind,
      concept: observation.concept.normalize('NFC').trim().toLowerCase(),
    }),
    effectiveAt: observation.effectiveAt,
    valueFingerprint: localEvidenceFingerprint(value),
  };
}

function reviewState(
  state: EvidenceChunk['metadata']['reviewState']['status'],
): VisitQuestionEvidenceItem['reviewState'] {
  if (state === 'reviewed' || state === 'unreviewed') return state;
  return 'unknown';
}

export function visitQuestionCitationKey(
  item: VisitQuestionEvidenceItem,
): string {
  return [
    item.sourceKind,
    item.sourceId,
    item.sourceRevision,
    item.evidenceId,
    item.evidenceRevision,
  ].join('\u0000');
}

/** Re-reads local sources and retains imported HealthKit provenance in the persisted snapshot. */
export async function mapRagHitToVisitQuestionEvidence(
  repository: Pick<RecordRepository, 'get'>,
  hit: HybridEvidenceSearchHit,
): Promise<{
  readonly item: VisitQuestionEvidenceItem;
  readonly metadata: VisitQuestionEvidenceMetadata;
}> {
  const chunk = hit.chunk;
  const recordKind = VISIT_QUESTION_RECORD_KINDS[chunk.metadata.recordType];
  const {
    evidenceRecord,
    sourceIds: linkedSourceRecordIds,
    snapshots,
  } = await readVisitEvidenceSnapshots(repository, recordKind, {
    evidenceId: chunk.metadata.evidenceId,
    sourceRecordIds: chunk.metadata.sourceRecordIds,
    structured: chunk.metadata.evidenceLocator.kind === 'structured_record',
  });
  const sourceRecordRevisions = snapshots.map((record, index) => ({
    sourceId: linkedSourceRecordIds[index]!,
    revision: localEvidenceFingerprint(record),
  }));
  const sourceRecordIds = [
    ...new Set([chunk.metadata.sourceId, ...linkedSourceRecordIds]),
  ];
  const date = chunk.metadata.effectiveTime;
  const metadata: VisitQuestionEvidenceMetadata = {
    sourceRecordIds,
    sourceRecordRevisions,
    sourceDates: date ? [{ sourceId: chunk.metadata.sourceId, date }] : [],
    recordKind,
    evidenceRecordId: chunk.metadata.evidenceId,
    ...(recordKind === 'evidence_span'
      ? { evidenceSpanId: chunk.metadata.evidenceId }
      : {}),
    ...(recordKind === 'health_observation'
      ? {
          healthObservationConflict:
            healthObservationConflictFact(evidenceRecord),
        }
      : {}),
  };
  const item: VisitQuestionEvidenceItem = {
    sourceKind: 'personal_record',
    sourceId: chunk.metadata.sourceId,
    sourceRevision: localEvidenceFingerprint(sourceRecordRevisions),
    evidenceId: chunk.metadata.evidenceId,
    evidenceRevision: localEvidenceFingerprint(evidenceRecord),
    locator: chunk.metadata.evidenceLocator,
    effectiveTime: chunk.metadata.effectiveTime,
    reviewState: reviewState(chunk.metadata.reviewState.status),
    content: chunk.text,
  };
  return { item, metadata };
}

export function mapMemoryHitToVisitQuestionEvidence(hit: LocalMemoryHit): {
  readonly item: VisitQuestionEvidenceItem;
  readonly metadata: VisitQuestionEvidenceMetadata;
} | null {
  if (
    !hit.id.trim() ||
    !hit.text.trim() ||
    hit.provenance.sourceIds.length === 0 ||
    !isAgentMemoryProvenance(hit.provenance) ||
    !isProviderVisibleMemory(hit.provenance, hit.memoryKey)
  ) {
    return null;
  }
  const sourceRecordIds = [...new Set(hit.provenance.sourceIds)];
  const sourceDates = hit.provenance.sourceDates ?? [];
  const revision = localEvidenceFingerprint({
    id: hit.id,
    text: hit.text,
    provenance: hit.provenance,
    createdAt: hit.createdAt,
  });
  return {
    item: {
      sourceKind: 'reviewed_memory',
      sourceId: hit.id,
      sourceRevision: revision,
      evidenceId: hit.id,
      evidenceRevision: revision,
      locator: { kind: 'structured_record', recordId: hit.id },
      effectiveTime:
        hit.provenance.reviewState === 'user_stated'
          ? (hit.provenance.sourceDates?.[0]?.date ?? null)
          : Number.isFinite(hit.createdAt)
            ? new Date(hit.createdAt).toISOString()
            : null,
      reviewState:
        hit.provenance.reviewState === 'user_stated'
          ? 'unreviewed'
          : 'reviewed',
      content: hit.text,
    },
    metadata: { sourceRecordIds, sourceRecordRevisions: [], sourceDates },
  };
}
