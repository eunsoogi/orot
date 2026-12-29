import type { VisitQuestion, VisitQuestionRecord } from '@orot/domain';
import {
  readStoredRecordsByIds,
  visitRecordsOutlivedSource,
  type SqlExecutor,
} from '@orot/storage';
import type { LocalHealthEvidenceRecord } from '../healthEvidence/localEvidenceQueries';
import { listAvailableOfficialPeriods } from './legacyOfficialVisitPeriodQuarantine';
import { listAvailableVisitPeriods } from './legacyVisitPeriodQuarantine';
import {
  listQuestionsOnDeletedRecord,
  listSavedResultsOnDeletedRecord,
} from './restsOnDeletedRecord';
import { editedSourceCheck } from './visitGeneratedSourcePolicy';

/** Provider candidates, selected chunks and source detail all use the same artifact policy.
 * A list or answer that outlived a deleted source is for display only. */
export const visitPeriodEvidenceAvailable = async (
  tx: SqlExecutor,
  entry: LocalHealthEvidenceRecord,
) => (await availableVisitEvidence(tx, [entry])).length > 0;

/** The entries of a list that this policy admits, in their order. The visit
 * questions are checked together, and so are the visit answers, so the number of
 * statements does not grow with the list. */
export async function availableVisitEvidence<
  T extends LocalHealthEvidenceRecord,
>(tx: SqlExecutor, entries: readonly T[]): Promise<T[]> {
  const questions: VisitQuestion[] = [];
  const answers: VisitQuestionRecord[] = [];
  for (const {
    kind,
    record,
  } of entries as readonly LocalHealthEvidenceRecord[])
    if (kind === 'visit_question') questions.push(record);
    else if (kind === 'visit_question_record') answers.push(record);
  const open = {
    visit_question: await availableQuestions(tx, questions),
    visit_question_record: await availableAnswers(tx, answers),
  };
  return entries.filter(
    ({ kind, record }) =>
      (kind !== 'visit_question' && kind !== 'visit_question_record') ||
      open[kind].has(record.id),
  );
}

type Listed = { readonly id: string };
const without = <T extends Listed>(
  listed: readonly T[],
  closed: ReadonlySet<string>,
) => listed.filter(({ id }) => !closed.has(id));

/** Each step looks only at what the steps before left open, because the last one
 * stores its decision. */
async function availableQuestions(
  tx: SqlExecutor,
  listed: readonly VisitQuestion[],
) {
  if (!listed.length) return new Set<string>();
  let open = without(
    listed,
    await visitRecordsOutlivedSource(tx, 'visit_question', ids(listed)),
  );
  const edited = editedSourceCheck(
    tx,
    open.flatMap(question => question.generatedArtifactSources ?? []),
  );
  const closed = new Set<string>();
  for (const question of open)
    if (await edited(question.generatedArtifactSources))
      closed.add(question.id);
  open = without(open, closed);
  open = without(open, await listQuestionsOnDeletedRecord(tx, open));
  return listAvailableVisitPeriods(tx, open);
}

async function availableAnswers(
  tx: SqlExecutor,
  listed: readonly VisitQuestionRecord[],
) {
  if (!listed.length) return new Set<string>();
  let open = without(
    listed,
    await visitRecordsOutlivedSource(tx, 'visit_question_record', ids(listed)),
  );
  const resultsOf = (answer: VisitQuestionRecord) =>
    (answer.questionSources ?? []).flatMap(
      snapshot => snapshot.generatedArtifactSources ?? [],
    );
  const results = open.flatMap(resultsOf);
  const edited = editedSourceCheck(tx, results);
  const deleted = await listSavedResultsOnDeletedRecord(tx, results);
  const closed = new Set<string>();
  for (const answer of open)
    if (
      (await edited(resultsOf(answer))) ||
      resultsOf(answer).some(result => deleted.has(result))
    )
      closed.add(answer.id);
  open = without(open, closed);
  // The answer holds the text of its question.
  const questions = open.length
    ? await readStoredRecordsByIds(
        tx,
        'visit_question',
        open.map(({ questionId }) => questionId),
      )
    : new Map<string, VisitQuestion>();
  const lost = await listQuestionsOnDeletedRecord(tx, [...questions.values()]);
  return listAvailableOfficialPeriods(
    tx,
    open.filter(({ questionId }) => !lost.has(questionId)),
  );
}

const ids = (listed: readonly Listed[]) => listed.map(({ id }) => id);
