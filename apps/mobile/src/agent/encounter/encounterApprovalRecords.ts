import { EvidenceSpanSchema, HealthObservationSchema } from '@orot/domain';
import type { EvidenceSpan } from '@orot/domain';
import { encounterCanonical } from '@orot/agent-runtime';
import type { RecordWriter } from '@orot/storage';
import type {
  EncounterApproval,
  EncounterCandidate,
  EncounterTranscript,
} from '@orot/agent-runtime';

/** A committed approval and the cold reader project the same exact row and
 * evidence pair. The reader never writes rows or reconstructs a prompt. */
export function encounterApprovalRecords(
  approval: EncounterApproval,
  candidate: EncounterCandidate,
  transcript: EncounterTranscript,
) {
  const { pending, reviewedAt } = approval;
  const id =
    'encounter:' +
    encodeURIComponent(pending.threadId) +
    ':' +
    encodeURIComponent(candidate.id);
  const segments = candidate.evidence.map(evidence => {
    const segment = transcript.segments.find(
      item => item.id === evidence.segmentId,
    );
    if (!segment) throw new Error('Encounter evidence segment unavailable.');
    return segment;
  });
  const sourceRecordIds = [
    ...new Set([pending.sourceId, ...segments.map(segment => segment.id)]),
  ];
  const metadata = {
    effectiveAt: segments[0].effectiveAt,
    recordedAt: reviewedAt,
    ingestedAt: reviewedAt,
    provenance: {
      origin: 'derived' as const,
      sourceRecordIds,
      source: {
        system: 'encounter-processing',
        sourceIdentifier: pending.threadId,
        sourceName: 'speaker:unknown',
      },
    },
    reviewState: {
      status: 'reviewed' as const,
      reviewerId: approval.reviewerId,
      reviewedAt,
    },
  };
  const spans: EvidenceSpan[] = [];
  for (const [index, evidence] of candidate.evidence.entries()) {
    const segment = segments[index];
    // EvidenceSpan trims outer whitespace. Narrow the already-verified
    // UTF-16 range to the same normalized text so the link stays exact.
    const quote = evidence.quote.trim();
    const startOffset =
      evidence.startOffset +
      evidence.quote.length -
      evidence.quote.trimStart().length;
    // Text offsets address this exact transcript revision; the paired locator retains its recording time range.
    for (const [suffix, locator] of [
      [
        'text',
        {
          kind: 'text_range' as const,
          startOffset,
          endOffset: startOffset + quote.length,
        },
      ],
      ['audio', { kind: 'audio_time_range' as const, ...segment.audioRange }],
    ] as const) {
      const evidenceId = `${id}:evidence:${index}:${suffix}`;
      const span = EvidenceSpanSchema.parse({
        ...metadata,
        id: evidenceId,
        sourceRecordId: pending.sourceId,
        text: quote,
        locator,
        provenance: {
          ...metadata.provenance,
          source: {
            system: 'encounter-processing',
            sourceIdentifier: segment.id,
            sourceName: 'speaker:unknown',
          },
        },
      });
      spans.push(span);
    }
  }
  // A reviewed transcript statement is not proof of current use or a clinician-issued prescription.
  const observation = HealthObservationSchema.parse({
    ...metadata,
    id,
    provenance: {
      ...metadata.provenance,
      sourceRecordIds: [...sourceRecordIds, ...spans.map(span => span.id)],
    },
    observationKind: 'other',
    concept:
      candidate.kind === 'medication'
        ? 'encounter_medication_statement'
        : 'encounter_plan',
    value: {
      kind: 'text',
      text:
        candidate.text +
        (candidate.dosageInstruction ? '\n' + candidate.dosageInstruction : ''),
    },
  });
  return { observation, spans };
}

/** Verify the exact retained projection without rewriting any committed data. */
export async function requireCommittedEncounterProjection(
  writer: RecordWriter,
  approval: EncounterApproval,
  transcript: EncounterTranscript,
  recordIds: readonly string[],
  requireCurrent: () => void,
) {
  if (approval.candidates.length !== recordIds.length)
    throw new Error('Encounter approval identity changed.');
  for (const [index, candidate] of approval.candidates.entries()) {
    requireCurrent();
    const { observation, spans } = encounterApprovalRecords(
      approval,
      candidate,
      transcript,
    );
    if (
      observation.id !== recordIds[index] ||
      encounterCanonical(
        await writer.get('health_observation', observation.id),
      ) !== encounterCanonical(observation)
    )
      throw new Error('A committed encounter record changed or was removed.');
    for (const span of spans) {
      requireCurrent();
      if (
        encounterCanonical(await writer.get('evidence_span', span.id)) !==
        encounterCanonical(span)
      )
        throw new Error(
          'A committed encounter evidence span changed or was removed.',
        );
    }
  }
  requireCurrent();
}
