import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { recentSummaryStamp } from '../catalogRowOwner';
import { stampRecentVisitRows } from '../recentVisitStamp';

test('a recent Visit certificate contains the full ordered relevant group and retires on policy, revision or wipe', async () => {
  const f = openSqliteTestDatabase(':memory:');
  const { database } = f;
  try {
    for (const sql of [
      'CREATE TABLE visit_questions(id TEXT PRIMARY KEY, payload_json TEXT)',
      'CREATE TABLE visit_question_revisions(question_id TEXT PRIMARY KEY, revision INTEGER)',
      'CREATE TABLE visit_period_policy(question_id TEXT, revision TEXT, status TEXT)',
      'CREATE TABLE conversation_artifact_generation(singleton INTEGER, generation INTEGER)',
      'INSERT INTO conversation_artifact_generation VALUES(1,1)',
    ])
      await database.execute(sql);
    for (const [id, appointment] of [
      ['b', 'target'],
      ['a', 'target'],
      ['c', 'unrelated'],
    ]) {
      await database.execute('INSERT INTO visit_questions VALUES(?,?)', [
        id!,
        JSON.stringify({ appointmentId: appointment }),
      ]);
      await database.execute(
        'INSERT INTO visit_question_revisions VALUES(?,1)',
        [id!],
      );
    }
    async function stamp() {
      const row = {
        origin: 'visit',
        kind: 'visit_questions',
        id: 'target',
        key: 'visit:target',
        createdAt: '2026-12-12T00:00:00Z',
        unavailable: false,
      } as const;
      await database.transaction(tx => stampRecentVisitRows(tx, [row]));
      return recentSummaryStamp(row);
    }
    const original = await stamp();
    expect(original).toBe('[1,[["a",1,"[]"],["b",1,"[]"]]]');
    await database.execute(
      "UPDATE visit_question_revisions SET revision=2 WHERE question_id='c'",
    );
    expect(await stamp()).toBe(original);
    await database.execute(
      "INSERT INTO visit_period_policy VALUES('b','1','quarantined')",
    );
    expect(await stamp()).not.toBe(original);
    await database.execute('DELETE FROM visit_period_policy');
    await database.execute(
      'UPDATE conversation_artifact_generation SET generation=2',
    );
    expect(await stamp()).not.toBe(original);
    await database.execute(
      "DELETE FROM visit_question_revisions WHERE question_id='b'",
    );
    expect(await stamp()).toBeUndefined();
  } finally {
    f.close();
  }
});
