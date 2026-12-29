import type { SqlDatabase } from '@orot/storage';
import { reviewedMemoryRevision } from '../agentMemoryPeriodAttestation';
import { decodeAgentMemoryRecord } from '../agentMemoryStorageRecords';
import { readHistoricalSavedMemory } from '../readHistoricalSavedMemory';

/** Check a changed parent with identical display text, then exercise an actual
 * identity mutation and undo across committed statements on the same memory ID. */
export async function verifyReviewedMemoryRevisions(
  db: SqlDatabase,
  memoryId: string,
  questionId: string,
) {
  const receipt = () =>
    db.execute(
      'SELECT revision FROM memory_non_period_visit_attestation WHERE memory_id=?',
      [memoryId],
    );
  const replaceMemory = (raw: string) =>
    db.execute('UPDATE agent_memory_records SET record_json=? WHERE id=?', [
      raw,
      memoryId,
    ]);
  const question = (
    await db.execute('SELECT payload_json FROM visit_questions WHERE id=?', [
      questionId,
    ])
  ).rows[0]?.payload_json;
  if (typeof question !== 'string')
    throw new Error('Expected the saved question.');
  const replaceQuestion = (raw: string) =>
    db.execute('UPDATE visit_questions SET payload_json=? WHERE id=?', [
      raw,
      questionId,
    ]);
  await replaceQuestion(
    JSON.stringify({
      ...JSON.parse(question),
      rationale: '변경된 합성 검토 이유.',
    }),
  );
  expect((await receipt()).rows).toHaveLength(1);
  expect(await readHistoricalSavedMemory(memoryId)).toBeNull();
  await replaceQuestion(question);
  expect(await readHistoricalSavedMemory(memoryId)).not.toBeNull();

  const memory = (
    await db.execute(
      'SELECT record_json FROM agent_memory_records WHERE id=?',
      [memoryId],
    )
  ).rows[0]?.record_json;
  if (typeof memory !== 'string')
    throw new Error('Expected the retained memory.');
  await replaceMemory(memory);
  expect((await receipt()).rows).toHaveLength(1);
  const record = JSON.parse(memory);
  await replaceMemory(
    JSON.stringify({ ...record, createdAt: record.createdAt + 1 }),
  );
  expect((await receipt()).rows).toHaveLength(0);
  await replaceMemory(memory);
  expect((await receipt()).rows).toHaveLength(0);
  expect(await readHistoricalSavedMemory(memoryId)).toBeNull();
}

/** Store a reviewed memory as versions did that replaced the row of the earlier
 * text: with the time when that first text was remembered, so that only the
 * receipt proves the later review. A changed row loses its receipt. */
export async function storeAsReplacement(
  database: SqlDatabase,
  memoryId: string,
  createdAt: number,
) {
  const receipt = 'memory_non_period_visit_attestation';
  const parents = (
    await database.execute(
      `SELECT parents_json FROM ${receipt} WHERE memory_id=?`,
      [memoryId],
    )
  ).rows[0]!.parents_json!;
  await database.execute(
    "UPDATE agent_memory_records SET record_json=json_set(record_json,'$.createdAt',?) WHERE id=?",
    [createdAt, memoryId],
  );
  const { rows } = await database.execute(
    'SELECT record_json FROM agent_memory_records WHERE id=?',
    [memoryId],
  );
  await database.execute(`INSERT INTO ${receipt} VALUES (?,?,?)`, [
    memoryId,
    reviewedMemoryRevision(decodeAgentMemoryRecord(rows[0]!.record_json)),
    parents,
  ]);
}
