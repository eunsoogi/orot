import { withReopenableDatabase } from '../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { prepareSingleAnswerDeletion } from '../singleAnswerDeletion';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';

const createdAt = '2026-10-05T00:00:00.000Z';
const exclusivePhotoId = '11111111-1111-4111-8111-111111111111';
const sharedPhotoId = '22222222-2222-4222-8222-222222222222';
const importedDocId = '33333333-3333-4333-8333-333333333333';

function makeOcrInput(sessionId: string, requestId: string, sourceId: string) {
  return {
    schemaVersion: 1 as const,
    inputRevision: 1,
    sessionId,
    requestId,
    question: '이 사진 내용 설명해 줘',
    ocr: {
      providerId: 'openai',
      modelId: 'gpt-5',
      recipient: 'openai',
      remoteProcessing: true,
      consentScope: {
        purpose: 'conversation',
        policyVersion: 'v1',
        dataCategories: ['medical_document'],
      },
      source: { id: sourceId, contentHash: 'sha256:' + 'b'.repeat(64) },
      deletionGeneration: 0,
      sections: [
        { id: 's1', text: '합성 검사 결과', startOffset: 0, endOffset: 8 },
      ],
    },
  };
}

test('OCR attachment turn queues only exclusive photo cleanup and preserves imported source_records and peer-shared files', async () => {
  await withReopenableDatabase(async conn => {
    const db = conn.database;
    const store = createConversationArtifactStorage(db);
    const gen = await store.currentGeneration();
    await store.createSession('s1', gen);
    await db.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES (?, '2026-10-05T00:00:00.000Z', '{}')",
      [importedDocId],
    );

    const seedOcrTurn = async (id: string, sourceId: string) => {
      const input = makeOcrInput('s1', id, sourceId);
      await db.execute(
        `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status, input_json)
         VALUES (?, 's1', 0, ?, ?, 'completed', ?)`,
        [id, input.question, createdAt, stableJson(input)],
      );
      await db.execute(
        `INSERT INTO conversation_request_sources (request_id, source_id) VALUES (?, ?)`,
        [id, sourceId],
      );
      await db.execute(
        `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
         VALUES (?, 's1', ?, ?)`,
        [
          id,
          createdAt,
          JSON.stringify({
            id,
            sessionId: 's1',
            createdAt,
            question: input.question,
            answer: 'OCR 답변',
            status: 'complete',
          }),
        ],
      );
      await db.execute(
        `INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, 's1', ?)`,
        [id, id],
      );
    };

    await seedOcrTurn('ocr-exclusive', exclusivePhotoId);
    await seedOcrTurn('ocr-shared-1', sharedPhotoId);
    await seedOcrTurn('ocr-shared-2', sharedPhotoId);
    await seedOcrTurn('ocr-imported', importedDocId);

    const retryCleanup = jest.fn(async () => {});
    for (const id of ['ocr-exclusive', 'ocr-shared-1', 'ocr-imported']) {
      const p = await prepareSingleAnswerDeletion(
        db,
        async () => {},
        { id, sessionId: 's1', createdAt },
        { retryConfirmedPhotoCleanup: retryCleanup },
      );
      expect(p.status).toBe('ready');
      if (p.status !== 'ready') return;
      expect(p.branch).toBe('attachment_turn');
      expect(await p.commit()).toBe('deleted');
    }

    const queued = (
      await db.execute(
        'SELECT source_id FROM conversation_session_photo_cleanup WHERE pending = 1',
      )
    ).rows.map(r => r.source_id);
    expect(queued).toEqual([exclusivePhotoId]);
    expect(retryCleanup).toHaveBeenCalledTimes(3);
  });
});
