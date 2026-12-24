import {
  bindRecordingToVisit,
  cacheRecapResult,
  createVisitQuestionRecordRepository,
  loadCurrentRecapInput,
  markRecapSaved,
  openEncryptedStorage,
} from '../src';
import { createOptions } from './manualHistoryTestSupport';
import {
  evidenceSpan,
  join,
  mkdtempSync,
  rmSync,
  sourceRecord,
  tmpdir,
} from './sourceEvidenceTestSupport';
import { openSqliteTestDatabase } from './sqliteTestDatabase';
import { setupAutomatic } from './visitQuestionAutomaticSupport';

export const documentId = 'cited-document';
export const spanId = 'cited-span';
export const answer = '의사가 계속 복용하라고 했어요.';

/** A reviewed question that cites a document, with an answer that the person
 * wrote and one that the AI took from a recording of the visit. */
export async function listWithAnswers(path = ':memory:') {
  const x = await setupAutomatic(path);
  const appointmentId = x.result.appointmentId;
  await x.records.sourceRecords.create(sourceRecord(documentId, 'sha256:' + 'b'.repeat(64)));
  await x.records.evidenceSpans.create(
    evidenceSpan(spanId, documentId, { kind: 'text_range', startOffset: 0, endOffset: 4 }),
  );
  const questionId = x.result.questions[0].questionId;
  const stored = (await x.records.get('visit_question', questionId))!;
  await x.records.put('visit_question', { ...stored, evidenceSpanIds: [spanId] });
  const question = (await x.records.get('visit_question', questionId))!;
  const recordingId = x.result.recordingSourceId;
  await bindRecordingToVisit(x.database, recordingId, appointmentId);
  const input = (await loadCurrentRecapInput(x.database, recordingId))!;
  const result = structuredClone(x.result);
  result.binding = input.binding;
  result.preparedQuestions[0].revision = input.questions[0].revision;
  const loadCurrentInput = async (sql: Parameters<typeof loadCurrentRecapInput>[0]) =>
    (await loadCurrentRecapInput(sql, recordingId))!;
  return {
    ...x,
    appointmentId,
    question,
    recordingId,
    questionRevision: input.questions[0].revision,
    saveManual: () =>
      x.official.saveManual({
        appointmentId,
        questionId,
        expectedQuestionRevision: input.questions[0].revision,
        answer,
      }),
    async saveAutomatic() {
      await cacheRecapResult(x.database, result);
      const [saved] = await x.official.saveAutomatic(result, { loadCurrentInput });
      await markRecapSaved(x.database, result);
      return saved;
    },
    result,
    loadCurrentInput,
  };
}

type Listed = Awaited<ReturnType<typeof listWithAnswers>>;
export const answers = (x: Pick<Listed, 'official' | 'appointmentId'>) =>
  x.official.listForAppointment(x.appointmentId);

export async function withListFile(
  prepare: (x: Listed) => Promise<void>,
  check: (
    x: Pick<Listed, 'database' | 'records' | 'official' | 'appointmentId' | 'question'>,
  ) => Promise<void>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'orot-kept-visit-list-'));
  const path = join(directory, 'records.sqlite');
  try {
    const x = await listWithAnswers(path);
    try {
      await prepare(x);
    } finally {
      x.close();
    }
    const reopened = openSqliteTestDatabase(path);
    try {
      await check({
        database: reopened.database,
        records: await openEncryptedStorage(createOptions(reopened.database)),
        official: createVisitQuestionRecordRepository(reopened.database),
        appointmentId: x.appointmentId,
        question: x.question,
      });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
