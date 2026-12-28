import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { setupHeardCallAnswers } from '../heardCallAnswerStore';
import {
  listSavedResearchCatalog,
  prepareResearchArtifactDeletion,
  readSavedResearchDetail,
} from '../researchArtifactCatalog';
import {
  prepareConversationSessionDeletion,
  readConversationSessionDeletionPreview,
} from '../conversationSessionDeletion';

const t1 = '2026-10-05T02:00:00.000Z';
const t2 = '2026-10-05T03:00:00.000Z';

const webSource = (title: string, url: string, retrievedAt: string) => ({
  kind: 'public_web_search' as const,
  sources: [{ title, url }],
  status: 'historical_snapshot' as const,
  retrievedAt,
});

test('saved research catalog includes unlinked snapshots and deletes by ID while keeping conversation', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const conv = createConversationArtifactStorage(db);
    const research = createResearchArtifactStorage(db);
    const convGen = await conv.currentGeneration();
    const resGen = await research.currentGeneration();
    await conv.createSession('s1', convGen);

    const [unlinkedId] = await research.append(
      [
        {
          createdAt: t1,
          originFeature: 'conversation',
          originSession: null,
          providerId: 'openai',
          modelId: 'gpt-5',
          source: webSource(
            '합성 조사 제목',
            'https://example.invalid/doc',
            t1,
          ),
          generatedText: '합성 조사 본문',
        },
      ],
      resGen,
    );

    const rows = await listSavedResearchCatalog(db, async () => {});
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: unlinkedId,
      originSession: null,
      unavailable: false,
      title: '합성 조사 제목',
    });

    const detail = await readSavedResearchDetail(
      db,
      async () => {},
      unlinkedId,
    );
    expect(detail?.artifact?.generatedText).toBe('합성 조사 본문');

    const prepared = await prepareResearchArtifactDeletion(
      db,
      async () => {},
      unlinkedId,
      rows[0]!.revision,
    );
    expect(prepared.status).toBe('ready');
    if (prepared.status !== 'ready') return;
    expect(await prepared.commit()).toBe('deleted');

    expect(await listSavedResearchCatalog(db, async () => {})).toHaveLength(0);
    expect(
      (
        await db.execute(
          "SELECT 1 FROM conversation_artifact_sessions WHERE id = 's1'",
        )
      ).rows,
    ).toHaveLength(1);
  });
});

test('whole-session deletion preview excludes standalone symptom_summary_runs, retires session ID, and prevents late-write resurrection', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const conv = createConversationArtifactStorage(db);
    const research = createResearchArtifactStorage(db);
    const convGen = await conv.currentGeneration();
    const resGen = await research.currentGeneration();
    await db.transaction(tx => setupHeardCallAnswers(tx));

    await conv.createSession('target-session', convGen);
    await conv.createSession('other-session', convGen);

    const seedArtifact = (
      id: string,
      sessionId: string,
      at: string,
      extra: Record<string, unknown>,
    ) =>
      db.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          id,
          sessionId,
          at,
          JSON.stringify({
            id,
            sessionId,
            createdAt: at,
            status: 'complete',
            ...extra,
          }),
        ],
      );

    await seedArtifact('turn-1', 'target-session', t1, {
      question: '질문',
      answer: '일반 답변',
    });
    await seedArtifact('report-turn-1', 'target-session', t2, {
      question: '보고서 요청',
      answer: '대화 속 보고서',
      dailyReport: { dateKey: '2026-10-05' },
    });
    await db.execute(
      `INSERT INTO heard_call_answers (id, session_id, answer)
       VALUES ('heard-in-session', 'target-session', '세션 내 통화 답변')`,
    );
    await research.append(
      [
        {
          createdAt: t2,
          originFeature: 'conversation',
          originSession: 'target-session',
          providerId: 'openai',
          modelId: 'gpt-5',
          source: webSource('세션 조사 제목', 'https://example.invalid/s', t2),
          generatedText: '세션 조사 본문',
        },
      ],
      resGen,
      undefined,
      { id: 'target-session', version: 0 },
    );
    await db.execute(
      `INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json)
       VALUES ('standalone-sum-1', ?, 'gpt-5', '{}')`,
      [t1],
    );
    await seedArtifact('other-turn', 'other-session', t2, {
      question: '다른 대화 질문',
      answer: '다른 대화 답변',
    });
    await db.execute(
      `INSERT INTO conversation_completions (request_id, session_id, message_id)
       VALUES ('other-turn', 'other-session', 'other-turn')`,
    );
    await db.execute(
      `INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id)
       VALUES ('other-turn', 'generated_conversation', 'turn-1')`,
    );

    const preview = await readConversationSessionDeletionPreview(
      db,
      async () => {},
      'target-session',
    );
    expect(preview?.startedAt).toBe(t1);
    expect(preview?.endedAt).toBe(t2);
    expect(preview?.items.map(i => i.kind)).toEqual(
      expect.arrayContaining([
        'answer',
        'report_turn',
        'saved_call_answer',
        'saved_research',
      ]),
    );
    expect(preview?.items.some(i => i.id === 'standalone-sum-1')).toBe(false);

    const reconcile = jest.fn(async () => {});
    const prepared = await prepareConversationSessionDeletion(
      db,
      async () => {},
      'target-session',
      { reconcileStoredPhotos: reconcile },
    );
    expect(prepared.status).toBe('ready');
    if (prepared.status !== 'ready') return;
    expect(await prepared.commit()).toBe('deleted');
    expect(reconcile).toHaveBeenCalledTimes(1);

    conn.reopen();
    const db2 = conn.database;
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM conversation_artifact_removed_sessions WHERE id = 'target-session'",
        )
      ).rows,
    ).toHaveLength(1);
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM conversation_artifacts WHERE session_id = 'target-session'",
        )
      ).rows,
    ).toHaveLength(0);
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM heard_call_answers WHERE session_id = 'target-session'",
        )
      ).rows,
    ).toHaveLength(0);
    expect(await listSavedResearchCatalog(db2, async () => {})).toHaveLength(0);
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM symptom_summary_runs WHERE id = 'standalone-sum-1'",
        )
      ).rows,
    ).toHaveLength(1);
    expect(
      (
        await db2.execute(
          "SELECT 1 FROM conversation_artifacts WHERE id = 'other-turn'",
        )
      ).rows,
    ).toHaveLength(1);

    const conv2 = createConversationArtifactStorage(db2);
    await expect(
      conv2.createSession('target-session', convGen),
    ).rejects.toThrow();
  });
});
