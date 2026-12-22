import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

/**
 * Verifies the migration boundary for direct photo replies stored before
 * `tool_sources` existed and confirms only source identities (no excerpts or
 * raw reference payloads) may be written to `tool_sources`.
 */
test('legacy photo replies stay uncited and extra source payloads are refused', async () => {
  await withReopenableDatabase(async db => {
    const sid = 'legacy-photo';
    const legacyId = 'photo-reply:' + '9'.repeat(32);
    const createdAt = '2026-10-05T00:00:00.000Z';
    const init = createConversationArtifactStorage(db.database);
    await init.createSession(sid, await init.currentGeneration());
    // Recreate the pre-migration 6-column table without `tool_sources`.
    await db.database.execute('DROP TABLE conversation_direct_photo_replies');
    await db.database.execute(
      `CREATE TABLE conversation_direct_photo_replies (
        id TEXT NOT NULL PRIMARY KEY, session_id TEXT NOT NULL,
        created_at TEXT NOT NULL, reply_text TEXT NOT NULL,
        authored_caption TEXT, submitted_at TEXT, photo_count INTEGER)`,
    );
    await db.database.execute(
      `INSERT INTO conversation_direct_photo_replies
        (id, session_id, created_at, reply_text) VALUES (?, ?, ?, ?)`,
      [legacyId, sid, createdAt, 'Older reply.'],
    );
    db.reopen();
    const storage = createConversationArtifactStorage(db.database);
    const { rows } = await conversationSavedHistoryDisplayOption(
      async () => storage,
    )(sid, 0, new AbortController().signal);
    expect(rows).toEqual([
      {
        kind: 'answer',
        id: legacyId,
        createdAt,
        question: '',
        answer: 'Older reply.',
        answerCreatedAt: createdAt,
        directPhoto: true,
      },
    ]);
    expect(rows[0]).not.toHaveProperty('savedCitations');
    expect(
      (
        await db.database.execute(
          'SELECT tool_sources FROM conversation_direct_photo_replies WHERE id = ?',
          [legacyId],
        )
      ).rows,
    ).toEqual([{ tool_sources: null }]);
    expect(
      await storage.readSelectedArchivedCitation(
        sid,
        0,
        legacyId,
        createdAt,
        0,
      ),
    ).toBeNull();
    const ref = {
      sourceKind: 'personal_record' as const,
      sourceId: 'r1',
      sourceRevision: 'v1',
      evidenceId: 'e1',
      evidenceRevision: 'v1',
      locator: { kind: 'symptom_entry', id: 'r1' },
      effectiveTime: null,
      reviewState: 'unreviewed' as const,
    };
    const src = {
      reference: ref,
      records: [{ kind: 'symptom_entry' as const, id: 'r1', revision: 'v1' }],
    };
    for (const [n, sources] of [
      ['a', [{ ...src, excerpt: 'raw' }]],
      ['b', [{ ...src, reference: { ...ref, content: 'raw' } }]],
    ] as const) {
      await expect(
        storage.writeDirectPhotoReply(
          sid,
          0,
          {
            id: 'photo-reply:' + n.repeat(32),
            createdAt,
            text: 'New reply.',
            sources: sources as never,
          },
          () => true,
        ),
      ).rejects.toThrow('Invalid photo citations.');
    }
    expect(
      (
        await db.database.execute(
          'SELECT id FROM conversation_direct_photo_replies',
        )
      ).rows,
    ).toEqual([{ id: legacyId }]);
  });
});
