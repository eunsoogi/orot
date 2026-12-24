import { assertGeneratedVisitQuestionSource } from './generatedVisitQuestionValidation';
import {
  readVisitEvidenceSnapshots,
  VisitEvidenceMissingError,
} from './evidenceSourceSnapshots';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  comparableQuestionText,
  visitQuestionTextProblems,
} from './questionTextRules';
import { VisitQuestionRefusedError } from './saveRefusal';
import type { TranscriptEvidenceSegment } from '@orot/domain';
import type { RecordWriter, SqlExecutor } from '@orot/storage';
import { localEvidenceFingerprint, visitQuestionCitationKey } from './evidence';
import { hasUnsupportedDateOrValue } from './questionFacts';
import type { VisitQuestionEvidenceMetadata } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from './taskContract';

export { isUpcomingConfirmedCalendarAppointment } from './appointmentFreshness';

/** What the questions cite. An AI result that was only read is not a citation,
 * so a later change of it cannot refuse a question. */
export function collectVisitQuestionCitations(
  questions: readonly VisitQuestionCandidate[],
): VisitQuestionEvidenceItem[] {
  const citations = new Map<string, VisitQuestionEvidenceItem>();
  for (const question of questions)
    for (const citation of question.citations)
      citations.set(visitQuestionCitationKey(citation), citation);
  return [...citations.values()];
}

/** Limits of the whole list, counting the saved questions that stay in it. */
export function assertVisitQuestionList(
  questions: readonly VisitQuestionCandidate[],
): void {
  if (questions.length < 1 || questions.length > 5) {
    throw new Error(
      'Choose between one and five visit questions before saving.',
    );
  }
  const texts = questions.map(question =>
    comparableQuestionText(question.questionText),
  );
  if (new Set(texts).size !== texts.length)
    throw new Error('The reviewed list contains a duplicate question.');
}

/** Text rules for a new question and for a saved question that was edited. */
export function assertVisitQuestionWording(
  question: VisitQuestionCandidate,
): void {
  if (
    visitQuestionTextProblems(question).length > 0 ||
    (question.priority !== 'routine' && question.priority !== 'important') ||
    (question.kind === 'clarification'
      ? question.citations.length !== 0
      : question.citations.length < 1 && !question.legacySource) ||
    (question.legacySource !== undefined &&
      (question.kind === 'clarification' ||
        question.citations.length !== 0 ||
        !question.legacySource.id ||
        !question.legacySource.revision)) ||
    question.citations.length > 3
  ) {
    throw new Error(
      'A reviewed question is missing its text, reason, priority, or evidence.',
    );
  }
}

/** A new question may cite only sources that were read for this save. */
export function assertNewVisitQuestionEvidence(
  question: VisitQuestionCandidate,
  metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'],
): void {
  if (question.legacySource)
    throw new Error('Only a saved question can lack its evidence.');
  const citationKeys = question.citations.map(visitQuestionCitationKey);
  const context = question.generatedArtifactContext ?? [];
  if (context.some(item => item.sourceKind !== 'generated_artifact'))
    throw new Error('Generated context must reference retained artifacts.');
  if (new Set(citationKeys).size !== citationKeys.length) {
    throw new Error('A question contains duplicate evidence links.');
  }
  for (const citation of [...question.citations, ...context]) {
    if (!metadataByCitation.has(visitQuestionCitationKey(citation))) {
      throw new Error(
        'A reviewed question refers to evidence outside the current result set.',
      );
    }
  }
}

/** The draft may have been edited after model validation, so its dates and
 * values are checked again. `periodContents` holds what each cited period says
 * now. Any other source is unchanged, so its text at generation still counts. */
export function assertVisitQuestionFacts(
  question: VisitQuestionCandidate,
  metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'],
  appointmentDate: string,
  periodContents: ReadonlyMap<string, string>,
): void {
  const text = `${question.questionText.trim()} ${question.rationale.trim()}`;
  const current = question.citations.map(citation => ({
    ...citation,
    content:
      periodContents.get(visitQuestionCitationKey(citation)) ??
      citation.content,
  }));
  const shown = question.citations.flatMap(citation =>
    (
      metadataByCitation.get(visitQuestionCitationKey(citation))
        ?.shownContents ?? []
    ).map(content => ({ ...citation, content })),
  );
  if (
    hasUnsupportedDateOrValue(text, current, appointmentDate) &&
    (!shown.length ||
      hasUnsupportedDateOrValue(text, [...current, ...shown], appointmentDate))
  )
    throw new VisitQuestionRefusedError(
      'unsupported_value',
      'A reviewed question contains a date or value that its evidence does not support.',
    );
}

export async function assertCurrentVisitQuestionRecord(
  writer: RecordWriter,
  item: VisitQuestionEvidenceItem,
  metadata: VisitQuestionEvidenceMetadata,
  sql?: SqlExecutor,
  manualHistory?: import('@orot/storage').ManualHistoryRepository,
): Promise<void> {
  if (item.sourceKind === 'generated_artifact')
    return assertGeneratedVisitQuestionSource(
      item,
      metadata,
      sql,
      manualHistory,
    );
  if (metadata.members) {
    for (const member of metadata.members)
      await assertCurrentVisitQuestionRecord(
        writer,
        member.item,
        member.metadata,
        sql,
        manualHistory,
      );
    return;
  }
  if (metadata.manualHistory) {
    const { id, revision } = metadata.manualHistory;
    const entry = await manualHistory?.getEvidence(id, sql);
    if (!entry || fingerprint(entry) !== revision)
      throw new VisitQuestionRefusedError(
        entry ? 'evidence_changed' : 'source_deleted',
        'The cited history entry changed or was removed.',
      );
    return;
  }
  if (metadata.recordKind && metadata.evidenceRecordId) {
    const currentEvidence = await writer.get(
      metadata.recordKind,
      metadata.evidenceRecordId,
    );
    if (
      !currentEvidence ||
      localEvidenceFingerprint(currentEvidence) !== item.evidenceRevision
    ) {
      throw new VisitQuestionRefusedError(
        currentEvidence ? 'evidence_changed' : 'source_deleted',
        'Cited local evidence changed while the question list was under review.',
      );
    }

    if (metadata.recordKind === 'transcript_segment') {
      const segment = currentEvidence as TranscriptEvidenceSegment;
      const segments = await writer.list('transcript_segment');
      const latestRevision = segments
        .filter(
          candidate =>
            candidate.transcriptId === segment.transcriptId &&
            candidate.segmentOrdinal === segment.segmentOrdinal,
        )
        .reduce((latest, candidate) => Math.max(latest, candidate.revision), 0);
      if (segment.revision !== latestRevision) {
        throw new VisitQuestionRefusedError(
          'evidence_changed',
          'A newer transcript revision replaced cited evidence during review.',
        );
      }
    }
  } else if (item.sourceKind === 'personal_record') {
    throw new Error(
      'The local evidence reference is missing its record identity.',
    );
  }

  if (item.sourceKind !== 'personal_record') return;

  // Use the same typed provenance resolver as search, within the save transaction.
  const { sourceIds, snapshots } = await readVisitEvidenceSnapshots(
    writer,
    metadata.recordKind!,
    {
      evidenceId: metadata.evidenceRecordId!,
      sourceRecordIds: metadata.sourceRecordRevisions.map(
        source => source.sourceId,
      ),
      structured:
        item.locator !== null &&
        typeof item.locator === 'object' &&
        'kind' in item.locator &&
        item.locator.kind === 'structured_record',
    },
  ).catch(error => {
    throw error instanceof VisitEvidenceMissingError
      ? new VisitQuestionRefusedError('source_deleted', error.message)
      : error;
  });
  const currentSourceRevisions = snapshots.map((snapshot, index) => ({
    sourceId: sourceIds[index]!,
    revision: localEvidenceFingerprint(snapshot),
  }));
  if (
    localEvidenceFingerprint(currentSourceRevisions) !== item.sourceRevision
  ) {
    throw new VisitQuestionRefusedError(
      'evidence_changed',
      'A source record changed while the question list was under review.',
    );
  }
}
