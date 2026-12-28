import { VisitQuestionCreateSchema } from '@orot/domain';
import type { ReviewMemoryScene } from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { readClosedToModelUse } from '../closedToModelUse';
import { unusableAgentMemoryIds } from '../savedMemorySourceState';
import { questionsLeftOutOfMemory } from '../visitReviewMemory';
import { at } from './memoriesOverSources';

const answerOver = (id: string) => `answer-over-${id}`;

/** Store an AI answer over each of these memories, with the link that the app
 * keeps for a cited memory. */
export async function storeAnswersOver(
  { database: db }: ReviewMemoryScene,
  ids: readonly string[],
) {
  await db.execute(
    "INSERT INTO conversation_artifact_sessions (id, generation) VALUES ('over-memories', 0)",
  );
  const all = [
    JSON.stringify(ids.map(id => ({ id: answerOver(id), memory: id }))),
  ];
  const from = (columns: string) =>
    `SELECT ${columns} FROM json_each(?) one WHERE true`;
  await db.execute(
    `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) ${from(
      `json_extract(value, '$.id'), 'over-memories', '${at}', json_object('id', json_extract(value, '$.id'),
        'status', 'complete', 'question', 'a', 'answer', 'b', 'createdAt', '${at}')`,
    )}`,
    all,
  );
  await db.execute(
    `INSERT INTO conversation_artifact_sources (artifact_id, record_id, record_kind) ${from(
      "json_extract(value, '$.id'), json_extract(value, '$.memory'), 'reviewed_memory'",
    )}`,
    all,
  );
}

type Closed = Readonly<Record<string, ReadonlySet<string>>>;

/** Which of these memories each way to use one takes for out of use, without a
 * read of the memory list, which writes down what it finds. */
async function readersNow(
  s: ReviewMemoryScene,
  ids: readonly string[],
): Promise<Closed> {
  const db = s.database;
  const unusable = await unusableAgentMemoryIds(db);
  await s.put({ id: 'above', ...s.over() });
  const { rows } = await db.execute(
    "SELECT payload_json FROM visit_questions WHERE id = 'above'",
  );
  const above = VisitQuestionCreateSchema.parse(
    JSON.parse(String(rows[0]!.payload_json)),
  );
  const leftOut = await questionsLeftOutOfMemory(
    db,
    ids.map(id => ({ ...above, id, citedMemoryIds: [id] })),
    new Set(),
  );
  const answers = await readClosedToModelUse(db, ids.map(answerOver));
  const of = (isClosed: (id: string) => boolean) =>
    new Set(ids.filter(isClosed));
  return {
    'a read by AI': of(id => unusable.has(id)),
    'a question that cites it': of(id => leftOut.has(id)),
    'a saved answer that cites it': of(id => answers.has(answerOver(id))),
  };
}

/** The same before and after the first read of the memory list. A change must
 * reach every use at once, not only once the person opens that list. */
export async function closedToEachUse(
  s: ReviewMemoryScene,
  ids: readonly string[],
): Promise<Closed> {
  const before = await readersNow(s, ids);
  const list = await new SqlCipherAgentMemoryStorage(s.database).listRecords();
  const listed = new Set(list.map(({ id }) => id));
  const after = await readersNow(s, ids);
  const named = (when: string, closed: Closed) =>
    Object.fromEntries(
      Object.entries(closed).map(([use, out]) => [`${use}, ${when}`, out]),
    );
  return {
    ...named('before the list was read', before),
    'the memory list': new Set(ids.filter(id => !listed.has(id))),
    ...named('after the list was read', after),
  };
}
