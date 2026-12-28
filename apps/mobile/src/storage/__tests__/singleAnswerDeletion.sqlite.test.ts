import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { prepareSingleAnswerDeletion } from '../singleAnswerDeletion';
import { setupConversationAnswerMemory } from '../conversationAnswerMemoryStore';

const createdAt = '2026-10-05T00:00:00.000Z';
const photoReplyId = 'photo-reply:' + 'a'.repeat(32);

test('plain verifiable answer deletion removes answer and bookmark while preserving authored question across reopen', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const store = createConversationArtifactStorage(db);
    const gen = await store.currentGeneration();
    await db.transaction(tx => setupConversationAnswerMemory(tx));
    await store.createSession('s1', gen);
    await db.execute(
      `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status)
       VALUES ('a1', 's1', 0, '내 혈압 어때?', ?, 'completed')`,
      [createdAt],
    );
    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('a1', 's1', ?, ?)`,
      [
        createdAt,
        JSON.stringify({
          id: 'a1',
          sessionId: 's1',
          createdAt,
          question: '내 혈압 어때?',
          answer: '합성 답변 본문',
          status: 'complete',
        }),
      ],
    );
    await db.execute(
      `INSERT INTO conversation_completions (request_id, session_id, message_id)
       VALUES ('a1', 's1', 'a1')`,
    );
    await db.execute(
      `INSERT INTO saved_conversation_answer_refs (artifact_id, saved_at) VALUES ('a1', ?)`,
      [createdAt],
    );

    const prepared = await prepareSingleAnswerDeletion(db, async () => {}, {
      id: 'a1',
      sessionId: 's1',
      createdAt,
    });
    expect(prepared.status).toBe('ready');
    if (prepared.status !== 'ready') return;
    expect(prepared.branch).toBe('plain_preserve_question');
    expect(await prepared.commit()).toBe('deleted');

    conn.reopen();
    const db2 = conn.database;
    expect(
      (await db2.execute("SELECT 1 FROM conversation_artifacts WHERE id='a1'"))
        .rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM saved_conversation_answer_refs WHERE artifact_id='a1'",
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (await db2.execute("SELECT 1 FROM conversation_requests WHERE id='a1'"))
        .rows,
    ).toHaveLength(0);
    const retained = await db2.execute(
      "SELECT question FROM conversation_removed_material_questions WHERE id='a1'",
    );
    expect(retained.rows).toEqual([{ question: '내 혈압 어때?' }]);
  });
});

test('direct photo reply (including legacy NULL caption) removes row and reconciles stored photos without retaining authored question', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const store = createConversationArtifactStorage(db);
    const gen = await store.currentGeneration();
    await store.createSession('s1', gen);
    await db.execute(
      `INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text, authored_caption)
       VALUES (?, 's1', ?, '사진에 대한 합성 답변', NULL)`,
      [photoReplyId, createdAt],
    );
    const reconcile = jest.fn(async () => {});
    const prepared = await prepareSingleAnswerDeletion(
      db,
      async () => {},
      { id: photoReplyId, sessionId: 's1', createdAt, directPhoto: true },
      { reconcileStoredPhotos: reconcile },
    );
    expect(prepared.status).toBe('ready');
    if (prepared.status !== 'ready') return;
    expect(prepared.branch).toBe('direct_photo_turn');
    expect(await prepared.commit()).toBe('deleted');
    expect(reconcile).toHaveBeenCalledTimes(1);
    expect(
      (
        await db.execute(
          'SELECT 1 FROM conversation_direct_photo_replies WHERE id = ?',
          [photoReplyId],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db.execute(
          'SELECT 1 FROM conversation_removed_material_questions WHERE id = ?',
          [photoReplyId],
        )
      ).rows,
    ).toHaveLength(0);
  });
});

test('pre-checkpoint legacy turn deletes cleanly while mismatched or active checkpoints abort safely without mutation', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const store = createConversationArtifactStorage(db);
    const gen = await store.currentGeneration();
    await store.createSession('s1', gen);

    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('legacy-1', 's1', ?, ?)`,
      [
        createdAt,
        JSON.stringify({
          id: 'legacy-1',
          sessionId: 's1',
          createdAt,
          question: '미검증 구버전 질문',
          answer: '구버전 답변',
          status: 'complete',
        }),
      ],
    );
    const legacy = await prepareSingleAnswerDeletion(db, async () => {}, {
      id: 'legacy-1',
      sessionId: 's1',
      createdAt,
    });
    expect(legacy.status).toBe('ready');
    if (legacy.status !== 'ready') return;
    expect(legacy.branch).toBe('legacy_pre_checkpoint_turn');
    expect(await legacy.commit()).toBe('deleted');
    expect(
      (
        await db.execute(
          "SELECT 1 FROM conversation_removed_material_questions WHERE id='legacy-1'",
        )
      ).rows,
    ).toHaveLength(0);

    await db.execute(
      `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status)
       VALUES ('bad-1', 's1', 0, '다른 질문', ?, 'completed')`,
      [createdAt],
    );
    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('bad-1', 's1', ?, ?)`,
      [
        createdAt,
        JSON.stringify({
          id: 'bad-1',
          sessionId: 's1',
          createdAt,
          question: '원래 질문',
          answer: '답변',
          status: 'complete',
        }),
      ],
    );
    const bad = await prepareSingleAnswerDeletion(db, async () => {}, {
      id: 'bad-1',
      sessionId: 's1',
      createdAt,
    });
    expect(bad.status).toBe('unavailable');
    expect(
      (
        await db.execute(
          "SELECT 1 FROM conversation_artifacts WHERE id='bad-1'",
        )
      ).rows,
    ).toHaveLength(1);

    await db.execute(
      `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status)
       VALUES ('act-1', 's1', 0, '진행 중 질문', ?, 'active')`,
      [createdAt],
    );
    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('act-1', 's1', ?, ?)`,
      [
        createdAt,
        JSON.stringify({
          id: 'act-1',
          sessionId: 's1',
          createdAt,
          question: '진행 중 질문',
          answer: '부분',
          status: 'complete',
        }),
      ],
    );
    const active = await prepareSingleAnswerDeletion(db, async () => {}, {
      id: 'act-1',
      sessionId: 's1',
      createdAt,
    });
    expect(active.status).toBe('active_work');
  });
});
