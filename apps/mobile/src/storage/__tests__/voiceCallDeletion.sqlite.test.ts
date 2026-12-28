import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { prepareVoiceCallDeletion } from '../voiceCallDeletion';
import { setupHeardCallAnswers } from '../heardCallAnswerStore';
import { PROMPT_CHECKPOINT_TABLE } from '../conversationPromptCheckpointSchema';

const createdAt = '2026-10-05T01:00:00.000Z';

test('single ended call deletion removes marker, captions, deliveries, stale checkpoints, and same-ID legacy cards while keeping typed turns and saved spoken answers', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const store = createConversationArtifactStorage(db);
    const gen = await store.currentGeneration();
    await db.transaction(tx => setupHeardCallAnswers(tx));
    await store.createSession('s1', gen);
    await db.execute('PRAGMA foreign_keys = OFF');

    const markerId = 'voice-end:live-call-1';
    await db.execute(
      'INSERT INTO conversation_voice_end_markers VALUES (?, ?, ?, ?)',
      ['s1', markerId, createdAt, 95],
    );
    await db.execute(
      'INSERT INTO conversation_voice_call_origins (marker_id) VALUES (?)',
      [markerId],
    );
    await db.execute(
      'INSERT INTO conversation_voice_observed_captions VALUES (?, ?, ?)',
      [
        's1',
        markerId,
        JSON.stringify([
          { role: 'user', text: '합성 통화 발화' },
          { role: 'assistant', text: '합성 통화 응답' },
        ]),
      ],
    );
    await db.execute(
      `INSERT INTO conversation_voice_deliveries (id, marker_id, from_order, from_part)
       VALUES ('voice-delivery:1', ?, 1, 1)`,
      [markerId],
    );
    await db.execute(
      `INSERT INTO conversation_voice_delivery_sources (artifact_id, record_kind, record_id, revision)
       VALUES ('voice-delivery:1', 'symptom_entry', 'sym-1', 'rev-1')`,
    );
    // Legacy same-ID voice_end task card that could otherwise reappear.
    await db.execute(
      `INSERT INTO conversation_task_cards (id, session_id, created_at, task_json, revision)
       VALUES (?, 's1', ?, ?, 1)`,
      [
        markerId,
        createdAt,
        JSON.stringify({ kind: 'voice_end', durationSeconds: 95 }),
      ],
    );
    // Typed turn and separately saved spoken answer must stay.
    await db.execute(
      `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
       VALUES ('typed-1', 's1', ?, ?)`,
      [
        createdAt,
        JSON.stringify({
          id: 'typed-1',
          sessionId: 's1',
          createdAt,
          question: '입력 질문',
          answer: '입력 답변',
          status: 'complete',
        }),
      ],
    );
    await db.execute(
      `INSERT INTO heard_call_answers (id, session_id, answer) VALUES ('heard-1', 's1', '따로 저장한 통화 답변')`,
    );
    await db.execute(
      `INSERT INTO saved_conversation_answer_refs (artifact_id, saved_at) VALUES ('heard-1', ?)`,
      [createdAt],
    );
    // Covering prompt checkpoint must be cleared.
    await db.execute(
      `INSERT INTO ${PROMPT_CHECKPOINT_TABLE}
       (session_id, session_version, route_key, covered_count, cutoff_created_at, cutoff_id, covered_json, payload_kind, payload, created_at)
       VALUES ('s1', 0, 'route-1', 1, ?, ?, ?, 'local_summary', '{}', ?)`,
      [
        createdAt,
        `${markerId}#1`,
        JSON.stringify([{ id: `${markerId}#1` }]),
        createdAt,
      ],
    );

    const prepared = await prepareVoiceCallDeletion(db, async () => {}, {
      id: markerId,
      sessionId: 's1',
      createdAt,
    });
    expect(prepared.status).toBe('ready');
    if (prepared.status !== 'ready') return;
    expect(await prepared.commit()).toBe('deleted');

    conn.reopen();
    const db2 = conn.database;
    expect(
      (
        await db2.execute(
          'SELECT 1 FROM conversation_voice_end_markers WHERE id = ?',
          [markerId],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          'SELECT 1 FROM conversation_voice_observed_captions WHERE marker_id = ?',
          [markerId],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          'SELECT 1 FROM conversation_voice_deliveries WHERE marker_id = ?',
          [markerId],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM conversation_voice_delivery_sources WHERE artifact_id = 'voice-delivery:1'",
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          'SELECT 1 FROM conversation_task_cards WHERE id = ?',
          [markerId],
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          `SELECT 1 FROM ${PROMPT_CHECKPOINT_TABLE} WHERE session_id = 's1' AND route_key = 'route-1'`,
        )
      ).rows,
    ).toHaveLength(0);

    // Preserved items remain intact.
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM conversation_artifacts WHERE id = 'typed-1'",
        )
      ).rows,
    ).toHaveLength(1);
    expect(
      (
        await db2.execute(
          "SELECT answer FROM heard_call_answers WHERE id = 'heard-1'",
        )
      ).rows,
    ).toEqual([{ answer: '따로 저장한 통화 답변' }]);

    // Confirm no call audio persistence table exists in the archive schema.
    const audioTables = await db2.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE '%call_audio%' OR name LIKE '%voice_audio%')",
    );
    expect(audioTables.rows).toHaveLength(0);
  });
});

test('captionless call deletes cleanly and stale confirmation aborts safely', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const store = createConversationArtifactStorage(db);
    const gen = await store.currentGeneration();
    await store.createSession('s1', gen);

    const markerId = 'voice-end:captionless-1';
    await db.execute(
      'INSERT INTO conversation_voice_end_markers VALUES (?, ?, ?, ?)',
      ['s1', markerId, createdAt, 12],
    );

    const stale = await prepareVoiceCallDeletion(db, async () => {}, {
      id: markerId,
      sessionId: 's1',
      createdAt,
    });
    expect(stale.status).toBe('ready');
    if (stale.status !== 'ready') return;

    // Mutate marker duration before commit -> stale confirmation must abort.
    await db.execute(
      'UPDATE conversation_voice_end_markers SET duration_seconds = 15 WHERE id = ?',
      [markerId],
    );
    expect(await stale.commit()).toBe('changed');
    expect(
      (
        await db.execute(
          'SELECT 1 FROM conversation_voice_end_markers WHERE id = ?',
          [markerId],
        )
      ).rows,
    ).toHaveLength(1);

    const fresh = await prepareVoiceCallDeletion(db, async () => {}, {
      id: markerId,
      sessionId: 's1',
      createdAt,
    });
    expect(fresh.status).toBe('ready');
    if (fresh.status !== 'ready') return;
    expect(await fresh.commit()).toBe('deleted');
  });
});
