import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { fingerprintText } from '../../aiFeatures/integration/evidenceUtils';
import {
  refreshConversationVisitResultDigests,
  setupConversationVisitResultDigests,
  storeConversationVisitResultDigest,
} from '../conversationVisitDigest';

test('cached Visit result digest uses explicit insert/update and parent changes still invalidate it', async () => {
  const { database: db, close } = openSqliteTestDatabase(':memory:');
  const first = JSON.stringify({
    visitQuestions: { appointmentId: 'visit', candidates: [1] },
  });
  const second = JSON.stringify({
    visitQuestions: { appointmentId: 'visit', candidates: [2] },
  });
  try {
    await db.execute('PRAGMA recursive_triggers = ON');
    await db.execute(
      'CREATE TABLE conversation_artifacts (id TEXT PRIMARY KEY, result_json TEXT NOT NULL)',
    );
    await setupConversationVisitResultDigests(db);
    await db.execute('CREATE TABLE digest_events (event TEXT)');
    for (const [event, value] of [
      ['INSERT', 'I'],
      ['UPDATE', 'U'],
      ['DELETE', 'D'],
    ])
      await db.execute(
        `CREATE TRIGGER audit_${event} AFTER ${event} ON conversation_visit_result_digests BEGIN INSERT INTO digest_events VALUES ('${value}'); END`,
      );
    await db.transaction(async tx => {
      await tx.execute('INSERT INTO conversation_artifacts VALUES (?, ?)', [
        'turn',
        first,
      ]);
      await storeConversationVisitResultDigest(tx, 'turn', first);
      await storeConversationVisitResultDigest(tx, 'turn', first);
    });
    expect(
      (await db.execute('SELECT event FROM digest_events ORDER BY rowid')).rows,
    ).toEqual([{ event: 'I' }, { event: 'U' }]);
    expect(
      (await db.execute('SELECT digest FROM conversation_visit_result_digests'))
        .rows,
    ).toEqual([{ digest: fingerprintText(first) }]);
    await db.transaction(async tx => {
      await tx.execute(
        'UPDATE conversation_artifacts SET result_json = ? WHERE id = ?',
        [second, 'turn'],
      );
      expect(
        (
          await tx.execute(
            'SELECT digest FROM conversation_visit_result_digests',
          )
        ).rows,
      ).toEqual([]);
      await refreshConversationVisitResultDigests(tx, 'visit');
    });
    expect(
      (await db.execute('SELECT digest FROM conversation_visit_result_digests'))
        .rows,
    ).toEqual([{ digest: fingerprintText(second) }]);
    await db.execute('DELETE FROM conversation_artifacts WHERE id = ?', [
      'turn',
    ]);
    expect(
      (await db.execute('SELECT digest FROM conversation_visit_result_digests'))
        .rows,
    ).toEqual([]);
  } finally {
    close();
  }
});
