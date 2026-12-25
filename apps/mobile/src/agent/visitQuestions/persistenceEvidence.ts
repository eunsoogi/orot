import type {
  ManualHistoryRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';
import { readCitedPeriod, type CitedPeriodContent } from './citedPeriod';
import { readableMoment } from '../../aiFeatures/integration/readableHealthMaterial';
import { visitSourceText } from './visitSourceText';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import { assertCurrentVisitQuestionRecord } from './persistenceValidation';
import { namesUnsupportedDate } from './questionFactDates';
import { hasUnsupportedDateOrValue } from './questionFacts';
import {
  VisitQuestionRefusedError,
  type RefusedVisitQuestion,
} from './saveRefusal';
import type { VisitQuestionCandidate } from './taskContract';

/** Runs one check per question. A refusal takes only its own question out of the
 * list; any other failure still stops the whole save. */
export async function acceptedQuestions<
  Q extends Pick<VisitQuestionCandidate, 'identity'>,
>(
  questions: readonly Q[],
  refused: RefusedVisitQuestion[],
  check: (question: Q) => Promise<void>,
): Promise<Q[]> {
  const accepted: Q[] = [];
  for (const question of questions) {
    try {
      await check(question);
      accepted.push(question);
    } catch (error) {
      if (!(error instanceof VisitQuestionRefusedError) || !question.identity)
        throw error;
      refused.push({ id: question.identity.id, reason: error.reason });
    }
  }
  return accepted;
}

/** The draft may have been edited after model validation, so its dates and
 * values are checked again. `periods` holds what each cited period says now. Any
 * other source is unchanged, so its text at generation still counts. */
function assertVisitQuestionFacts(
  question: VisitQuestionCandidate,
  metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'],
  appointmentDate: string,
  periods: ReadonlyMap<string, CitedPeriodContent>,
): void {
  const text = `${question.questionText.trim()} ${question.rationale.trim()}`;
  const current = question.citations.map(citation => ({
    ...citation,
    content:
      periods.get(visitQuestionCitationKey(citation))?.content ??
      citation.content,
  }));
  const shown = question.citations.flatMap(citation =>
    (
      metadataByCitation.get(visitQuestionCitationKey(citation))
        ?.shownContents ?? []
    ).map(content => ({ ...citation, content })),
  );
  // A changed period supports only the days that still have a record.
  const dated = [...periods.values()].some(period => period.changed)
    ? [
        readableMoment(appointmentDate),
        ...[...periods.values()].flatMap(period => period.recordDates),
        ...[...current, ...shown]
          .filter(item => !periods.has(visitQuestionCitationKey(item)))
          .map(visitSourceText)
          .flatMap(source => [source.days, source.time]),
      ]
    : undefined;
  if (
    (dated && namesUnsupportedDate(text, dated)) ||
    (hasUnsupportedDateOrValue(text, current, appointmentDate) &&
      (!shown.length ||
        hasUnsupportedDateOrValue(
          text,
          [...current, ...shown],
          appointmentDate,
        )))
  )
    throw new VisitQuestionRefusedError(
      'unsupported_value',
      'A reviewed question contains a date or value that its evidence does not support.',
    );
}

/** Checks a new question against the records as this transaction sees them. */
export function createCitedEvidenceCheck(input: {
  readonly writer: RecordWriter;
  readonly sql: SqlExecutor | undefined;
  readonly metadataByCitation: VisitQuestionEvidenceCollection['metadataByCitation'];
  readonly appointmentDate: string;
  readonly manualHistory: ManualHistoryRepository | undefined;
}) {
  const { writer, sql, metadataByCitation } = input;
  // Questions often cite the same period; one read of it serves all of them.
  const periods = new Map<
    string,
    Awaited<ReturnType<typeof readCitedPeriod>>
  >();
  return async (question: VisitQuestionCandidate) => {
    const citedPeriods = new Map<string, CitedPeriodContent>();
    for (const citation of question.citations) {
      const key = visitQuestionCitationKey(citation);
      const metadata = metadataByCitation.get(key);
      if (!metadata)
        throw new Error('A cited evidence reference is no longer available.');
      if (metadata.healthContextSource) {
        if (!sql)
          throw new Error('Atomic health-period validation is unavailable.');
        const period =
          periods.get(key) ??
          (await readCitedPeriod(sql, metadata.healthContextSource));
        periods.set(key, period);
        if ('refused' in period)
          throw new VisitQuestionRefusedError(
            period.refused,
            'The cited health period has no records any more.',
          );
        citedPeriods.set(key, period);
        // Photos and meals live in other stores; the save checked them just before.
      } else if (!metadata.conversationSource)
        await assertCurrentVisitQuestionRecord(
          ...([writer, citation, metadata, sql, input.manualHistory] as const),
        );
    }
    assertVisitQuestionFacts(
      question,
      metadataByCitation,
      input.appointmentDate,
      citedPeriods,
    );
  };
}
