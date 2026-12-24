import type {
  ManualHistoryRepository,
  RecordWriter,
  SqlExecutor,
} from '@orot/storage';
import { readCitedPeriod } from './citedPeriod';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';
import {
  assertCurrentVisitQuestionRecord,
  assertVisitQuestionFacts,
} from './persistenceValidation';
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
    const periodContents = new Map<string, string>();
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
        periodContents.set(key, period.content);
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
      periodContents,
    );
  };
}
