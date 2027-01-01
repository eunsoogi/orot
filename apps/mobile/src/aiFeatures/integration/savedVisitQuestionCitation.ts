import type { EvidenceItem } from '@orot/agent-runtime';
import type { RecordRepository } from '@orot/storage';
import { localEvidenceFingerprint } from '../../agent/visitQuestions/evidence';
import type {
  LocalHealthEvidenceRecord,
  LocalHealthEvidenceRepository,
} from '../../healthEvidence/localEvidenceRepository';
import { fingerprint } from './evidenceUtils';
import type { EvidenceSourceReadResult } from './evidenceRegistry';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { isCurrentTranscriptArtifactStale } from './transcriptInvalidations';
import { openSavedSpanSource } from './openSavedRecordSource';
import { savedSpanReference } from '../../agent/visitQuestions/savedSpanReference';
import type { SavedQuestionReadFailureReason } from '../../nextVisitQuestions/savedQuestionRecovery';

type SavedVisitQuestionRestoreFailureReason = Exclude<
  SavedQuestionReadFailureReason,
  'storage_read_failed' | 'unknown_read_failure'
>;

/** Typed internal rejection for invalidated or incomplete saved-question evidence. */
export class SavedVisitQuestionsReadError extends Error {
  readonly reason: SavedVisitQuestionRestoreFailureReason;

  constructor(reason: SavedVisitQuestionRestoreFailureReason) {
    super(
      reason === 'unsupported_saved_question_format'
        ? 'The saved visit-question source format is unsupported by this version.'
        : reason === 'invalid_question'
          ? 'A saved visit question is incomplete.'
          : reason === 'missing_citation_source'
            ? 'A saved visit question no longer has its cited source.'
            : reason === 'changed_generated_source'
              ? 'A generated source changed or is unavailable.'
              : reason === 'health_context_reader_unavailable'
                ? 'The health-period reader is unavailable.'
                : reason === 'changed_health_context'
                  ? 'The saved health-period evidence changed or is unavailable.'
                  : reason === 'changed_saved_questions'
                    ? 'The saved visit-question list changed while loading.'
                    : 'A saved visit question relies on a corrected transcript.',
    );
    this.name = 'SavedVisitQuestionsReadError';
    this.reason = reason;
  }
}

/** Resolve only the span's named provenance. Transcript lineage remains fenced
 * by its existing explicit stale-artifact rows, and is retained for later reuse. */
async function linkedSourceSnapshot(
  sources: LocalHealthEvidenceRepository,
  sourceRecordIds: readonly string[],
) {
  const linkedInputs = await Promise.all(
    sourceRecordIds.map(async id => {
      const source = await sources.readRecord('source_record', id);
      if (source) return { kind: 'source_record' as const, record: source };
      const transcript = await sources.readRecord('transcript_segment', id);
      return transcript
        ? { kind: 'transcript_segment' as const, record: transcript }
        : null;
    }),
  );
  const records: LocalHealthEvidenceRecord[] = [];
  const revisions: { sourceId: string; revision: string }[] = [];
  for (const input of linkedInputs) {
    if (!input) return null;
    records.push(input);
    if (input.kind === 'source_record') {
      revisions.push({
        sourceId: input.record.id,
        revision: localEvidenceFingerprint(input.record),
      });
    }
  }
  return { records, revision: localEvidenceFingerprint(revisions) };
}

type SavedCitationInput = {
  readonly spanId: string;
  readonly records: RecordRepository;
  readonly sourceReader: LocalHealthEvidenceRepository;
};

/** Reads one saved source link while checking transcript invalidations around
 * each read. Only opening, reusing or saving a saved question calls this. */
async function readSavedCitation(input: SavedCitationInput) {
  if (
    await isCurrentTranscriptArtifactStale(
      input.records,
      'evidence_span',
      input.spanId,
    )
  ) {
    throw new SavedVisitQuestionsReadError('stale_artifact');
  }
  const span = await input.sourceReader.readRecord(
    'evidence_span',
    input.spanId,
  );
  if (!span) throw new SavedVisitQuestionsReadError('missing_citation_source');
  const sourceRecordIds = [...new Set(span.provenance.sourceRecordIds)];
  const [source, linked] = await Promise.all([
    input.sourceReader.readRecord('source_record', span.sourceRecordId),
    linkedSourceSnapshot(input.sourceReader, sourceRecordIds),
  ]);
  if (!source || !linked)
    throw new SavedVisitQuestionsReadError('missing_citation_source');
  if (
    await isCurrentTranscriptArtifactStale(
      input.records,
      'evidence_span',
      span.id,
    )
  ) {
    throw new SavedVisitQuestionsReadError('stale_artifact');
  }
  const spanFingerprint = fingerprint(span);
  const sourceFingerprint = fingerprint(source);
  // The full original is a display target, not the dependency set of an answer.
  // Preserve the exact cited span, original and named provenance without siblings.
  const dependencies: LocalHealthEvidenceRecord[] = [
    { kind: 'source_record', record: source },
    { kind: 'evidence_span', record: span },
    ...linked.records.filter(
      row => row.kind !== 'source_record' || row.record.id !== source.id,
    ),
  ];

  return {
    async validate(signal: AbortSignal) {
      if (
        signal.aborted ||
        (await isCurrentTranscriptArtifactStale(
          input.records,
          'evidence_span',
          span.id,
        ))
      ) {
        return false;
      }
      const [currentSpan, currentSource, currentLinked] = await Promise.all([
        input.sourceReader.readRecord('evidence_span', span.id),
        input.sourceReader.readRecord('source_record', source.id),
        linkedSourceSnapshot(input.sourceReader, sourceRecordIds),
      ]);
      return (
        !signal.aborted &&
        currentSpan !== null &&
        currentSource !== null &&
        currentLinked?.revision === linked.revision &&
        fingerprint(currentSpan) === spanFingerprint &&
        fingerprint(currentSource) === sourceFingerprint &&
        !(await isCurrentTranscriptArtifactStale(
          input.records,
          'evidence_span',
          span.id,
        ))
      );
    },
    async readSource(signal: AbortSignal): Promise<EvidenceSourceReadResult> {
      if (signal.aborted) return { status: 'unavailable' };
      if (
        await isCurrentTranscriptArtifactStale(
          input.records,
          'evidence_span',
          span.id,
        )
      ) {
        return { status: 'changed' };
      }
      return {
        status: 'available',
        document: { sourceKind: 'personal_record', records: dependencies },
      };
    },
  };
}

/** Registers a saved span link from its stored ID alone: showing the saved
 * question reads no span, source or transcript. A tapped link opens the
 * source as it is then; reuse validates it in full, and an unusable link is
 * only reported for that link. */
export function registerSavedSpanCitation(
  input: Omit<SavedCitationInput, 'sourceReader'> & {
    readonly sourceReader?: LocalHealthEvidenceRepository;
    readonly registry: LocalEvidenceReferenceRegistry;
  },
): EvidenceItem {
  const { registry, sourceReader, ...identity } = input;
  // A Records body registers stored identities only; it never opens a
  // reader to grant those aliases live model or source privileges.
  const saved = sourceReader && { ...identity, sourceReader };
  return registry.add({
    reference: savedSpanReference(input.spanId),
    content: '',
    retainExactRecordsOnRead: true,
    async readSource(signal): Promise<EvidenceSourceReadResult> {
      if (!saved || signal.aborted) return { status: 'unavailable' };
      try {
        return await (await readSavedCitation(saved)).readSource(signal);
      } catch (error) {
        if (!(error instanceof SavedVisitQuestionsReadError))
          return { status: 'unavailable' };
        return error.reason === 'stale_artifact'
          ? { status: 'changed' }
          : { status: 'missing' };
      }
    },
    async openSaved(signal) {
      return saved && !signal.aborted
        ? openSavedSpanSource(saved, signal)
        : { status: 'unavailable' };
    },
    async validate(signal) {
      if (!saved) return false;
      try {
        return await (await readSavedCitation(saved)).validate(signal);
      } catch {
        return false;
      }
    },
  });
}
