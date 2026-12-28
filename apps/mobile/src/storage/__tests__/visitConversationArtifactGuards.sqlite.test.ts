import { captureEvidenceSources } from '../../aiFeatures/integration/captureEvidenceSources';
import { captureConversationToolSources } from '../../aiFeatures/integration/captureConversationToolSources';
import { visitConversationToolId } from '../../agent/visitQuestions/conversationEvidenceTool';
import { RetainedSourceInvalidError } from '../../aiFeatures/integration/retainedSourceError';
import { photoId } from '../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { mealTimeReference } from '../../healthEvidence/mealTimeReceipt';
import {
  createRetainedVisitTurnFixture as createRetainedVisitTurn,
  visitTurnCreatedAt,
} from '../../aiFeatures/integration/testSupport/visitConversationParityFixture';
import { decodeConversationArtifact } from '../conversationArtifactCodec';
import { readClosedToModelUse } from '../closedToModelUse';

describe('Visit conversation_evidence storage protections and lifecycle fences', () => {
  test('non-Visit captureEvidenceSources refuses conversation_evidence and codec rejects non-Visit payloads', async () => {
    const { f, registry, register, cited, artifact } =
      await createRetainedVisitTurn('meal');
    try {
      const reg = register(cited, async () => true);
      await expect(
        captureEvidenceSources([reg], registry, new AbortController().signal),
      ).rejects.toThrow(RetainedSourceInvalidError);
      expect(
        decodeConversationArtifact(
          JSON.stringify({ ...artifact, visitQuestions: undefined }),
        ),
      ).toBeNull();
    } finally {
      f.close();
    }
  });

  test.each(['meal', 'photo'] as const)(
    'local-conversation-period tool event captures and appends %s lineage while other tools reject it',
    async kind => {
      const { f, storage, registry, register, cited } =
        await createRetainedVisitTurn(kind);
      try {
        const reg = register(cited, async () => true);
        const toolEvent = {
          version: 1 as const,
          operationRunId: `run-${kind}`,
          callId: `call-${kind}`,
          toolName: visitConversationToolId,
          order: 1,
          status: 'completed' as const,
          inputSummary: { sourceKind: 'personal_record' as const },
          sources: [
            {
              sourceKind: reg.sourceKind,
              sourceId: reg.sourceId,
              sourceRevision: reg.sourceRevision,
              evidenceId: reg.evidenceId,
              evidenceRevision: reg.evidenceRevision,
            },
          ],
        };
        const captured = await captureConversationToolSources(
          toolEvent,
          registry,
          storage,
          'visit-session',
        );
        await expect(
          storage.appendToolEvent({
            sessionId: 'visit-session',
            messageId: `msg-${kind}`,
            createdAt: visitTurnCreatedAt,
            sessionVersion: 0,
            ...captured,
          }),
        ).resolves.toBeUndefined();
        await expect(
          captureConversationToolSources(
            { ...toolEvent, toolName: 'local-evidence-search' },
            registry,
            storage,
            'visit-session',
          ),
        ).rejects.toThrow(RetainedSourceInvalidError);
      } finally {
        f.close();
      }
    },
  );

  test('meal menu edit closes Visit meal turn while time-only meal_record_time citation stays open', async () => {
    const { f, storage, turnId } = await createRetainedVisitTurn('meal');
    try {
      const row = (
        await f.archive.execute(
          'SELECT effective_at FROM meal_entries WHERE id = ?',
          ['lunch-1'],
        )
      ).rows[0]!;
      const mealTimeRef = mealTimeReference(
        'lunch-1',
        String(row.effective_at),
      );
      await storage.append({
        id: 'time-only-turn',
        sessionId: 'visit-session',
        createdAt: visitTurnCreatedAt,
        status: 'complete',
        providerId: 'synthetic',
        modelId: 'synthetic-model',
        question: '수면과 식사 시간 비교',
        answer: '식사 시간을 비교했어요',
        sources: [
          {
            reference: mealTimeRef,
            records: [
              {
                kind: 'meal_record',
                id: 'lunch-1',
                revision: mealTimeRef.evidenceRevision,
              },
            ],
          },
        ],
        citations: [mealTimeRef],
      });
      expect(
        (await readClosedToModelUse(f.archive, [turnId, 'time-only-turn']))
          .size,
      ).toBe(0);
      await f.archive.execute(
        `UPDATE meal_entries SET payload_json = json_set(payload_json, '$.menuItems[0].name', '된장찌개') WHERE id = ?`,
        ['lunch-1'],
      );
      const closed = await readClosedToModelUse(f.archive, [
        turnId,
        'time-only-turn',
      ]);
      expect(closed.has(turnId)).toBe(true);
      expect(closed.has('time-only-turn')).toBe(false);
      expect(await storage.read(turnId)).toBeNull();
      expect(await storage.read('time-only-turn')).not.toBeNull();
    } finally {
      f.close();
    }
  });

  test.each(['soft-delete', 'hard-delete', 'tombstone'] as const)(
    'meal %s closes the kept Visit turn and blocks strict reads',
    async mode => {
      const { f, storage, turnId } = await createRetainedVisitTurn('meal');
      try {
        if (mode === 'soft-delete') {
          await f.archive.execute(
            'UPDATE meal_entries SET deleted_at = ? WHERE id = ?',
            [visitTurnCreatedAt, 'lunch-1'],
          );
        } else if (mode === 'hard-delete') {
          await f.archive.execute('DELETE FROM meal_entries WHERE id = ?', [
            'lunch-1',
          ]);
        } else {
          await f.archive.execute(
            `INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES ('source_deletion_tombstones', ?, 'meal_record')`,
            ['lunch-1'],
          );
          await f.archive.execute(
            `INSERT INTO source_deletion_tombstones (source_id) VALUES (?)`,
            ['lunch-1'],
          );
        }
        expect(
          (await readClosedToModelUse(f.archive, [turnId])).has(turnId),
        ).toBe(true);
        expect(await storage.read(turnId)).toBeNull();
      } finally {
        f.close();
      }
    },
  );

  test.each([
    'delete-reply',
    'hide-session',
    'remove-session',
    'invalid-parent',
  ] as const)(
    'photo %s closes the kept Visit turn and blocks strict reads',
    async mode => {
      const { f, storage, turnId } = await createRetainedVisitTurn('photo');
      try {
        const reply = photoId('1');
        if (mode === 'delete-reply') {
          await f.archive.execute(
            'DELETE FROM conversation_direct_photo_replies WHERE id = ?',
            [reply],
          );
        } else if (mode === 'hide-session') {
          await f.archive.execute(
            'UPDATE conversation_artifact_sessions SET hidden = 1 WHERE id IN (SELECT session_id FROM conversation_direct_photo_replies WHERE id = ?)',
            [reply],
          );
        } else if (mode === 'remove-session') {
          await f.archive.execute(
            'INSERT INTO conversation_artifact_removed_sessions (id) SELECT session_id FROM conversation_direct_photo_replies WHERE id = ?',
            [reply],
          );
        } else {
          await f.archive.execute(
            'INSERT INTO conversation_invalid_parents (id) VALUES (?)',
            [reply],
          );
        }
        expect(
          (await readClosedToModelUse(f.archive, [turnId])).has(turnId),
        ).toBe(true);
        expect(await storage.read(turnId)).toBeNull();
      } finally {
        f.close();
      }
    },
  );
});
