import { createObservedVoiceCaptionReader } from './conversationVoiceObservedCaptionStorage';
import { createVoiceDeliveryStorage } from './voiceCallDeliveries';
import { decodeRetainedConversationTaskRow } from './decodeRetainedConversationTaskRow';
import {
  setupConversationVoiceEndMarkers,
  writeConversationVoiceEndMarker,
} from './conversationVoiceEndStorage';
import { conversationSelectedIds } from './conversationSelectedIds';
import {
  parseTask,
  voiceEndTaskIdentityMatches,
  type ConversationTaskCard,
} from './conversationTaskCardCodec';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { assertConversationNotCancelled } from './conversationArtifactCancellation';
import { treatmentArtifactPredicate } from './treatmentSessionIdentity';
import {
  decodeConversationArtifact,
  type ConversationArtifact,
} from './conversationArtifactCodec';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';

export type { ConversationTaskCard } from './conversationTaskCardCodec';

export async function setupConversationTaskCards(tx: SqlExecutor) {
  await setupConversationVoiceEndMarkers(tx);
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_task_cards (session_id TEXT NOT NULL, id TEXT NOT NULL, created_at TEXT NOT NULL, revision INTEGER NOT NULL, task_json TEXT NOT NULL, PRIMARY KEY (session_id, id))',
  );
  await tx.execute(
    'CREATE TRIGGER IF NOT EXISTS conversation_task_cards_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM conversation_task_cards WHERE session_id = OLD.id; END',
  );
  await tx.execute(
    "CREATE TRIGGER IF NOT EXISTS conversation_task_cards_artifact_removed AFTER DELETE ON conversation_artifacts BEGIN DELETE FROM conversation_task_cards WHERE session_id = OLD.session_id AND json_valid(task_json) AND json_extract(task_json, '$.kind') = 'treatment' AND json_extract(task_json, '$.artifactId') = OLD.id; END",
  );
}

/** Treatment output and its card share one commit and one session deletion boundary. */
export async function appendTreatmentTaskCard(
  tx: SqlExecutor,
  artifact: ConversationArtifact,
) {
  const id = `treatment:${artifact.id}`;
  if (id.length > 200) throw new Error('Invalid treatment task identity.');
  await tx.execute(
    'INSERT INTO conversation_task_cards VALUES (?, ?, ?, 1, ?)',
    [
      artifact.sessionId,
      id,
      artifact.createdAt,
      JSON.stringify({
        kind: 'treatment',
        artifactId: artifact.id,
        artifactRevision: fingerprint(artifact),
      }),
    ],
  );
}

/** Session leases fence deletion/undo and the card revision fences concurrent updates. */
export function createConversationTaskCardStorage(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  async function requireSession(
    tx: SqlExecutor,
    sessionId: string,
    version: number,
  ) {
    const result = await tx.execute(
      'SELECT s.id FROM conversation_artifact_sessions s JOIN conversation_artifact_generation g ON g.singleton = 1 AND s.generation = g.generation WHERE s.id = ? AND s.hidden = 0 AND s.version = ?',
      [sessionId, version],
    );
    if (!result.rows.length)
      throw new Error('Conversation session is unavailable.');
  }
  return {
    ...createObservedVoiceCaptionReader(database, ensure, requireSession),
    ...createVoiceDeliveryStorage(database, ensure),
    async writeTaskCard(input: {
      sessionId: string;
      sessionVersion: number;
      id: string;
      createdAt: string;
      expectedRevision: number | null;
      task: ConversationTaskCard;
      observedVoiceCaptions?: unknown;
      captionWriteCurrent?: () => boolean;
      voiceDeliveries?: readonly string[];
      signal?: AbortSignal;
    }) {
      if (
        !input.id ||
        input.id.length > 200 ||
        !input.sessionId ||
        !Number.isSafeInteger(input.sessionVersion) ||
        input.sessionVersion < 0 ||
        !Number.isFinite(Date.parse(input.createdAt)) ||
        new Date(input.createdAt).toISOString() !== input.createdAt ||
        (input.expectedRevision !== null &&
          (!Number.isSafeInteger(input.expectedRevision) ||
            input.expectedRevision < 1 ||
            input.expectedRevision >= Number.MAX_SAFE_INTEGER))
      )
        throw new Error('Invalid task identity.');
      const encoded = JSON.stringify(input.task);
      const task =
        encoded.length <= 4096 ? parseTask(JSON.parse(encoded)) : null;
      if (
        !task ||
        (input.observedVoiceCaptions !== undefined &&
          task.kind !== 'voice_end') ||
        !voiceEndTaskIdentityMatches(input.id, task) ||
        (task.kind === 'voice_end' && input.expectedRevision !== null)
      )
        throw new Error('Invalid task card.');
      assertConversationNotCancelled(input.signal);
      await ensure();
      if (task.kind === 'voice_end')
        return writeConversationVoiceEndMarker(database, input, task, tx =>
          requireSession(tx, input.sessionId, input.sessionVersion),
        );
      let stored = {
        id: input.id,
        createdAt: input.createdAt,
        revision: (input.expectedRevision ?? 0) + 1,
        task,
      };
      await database.transaction(async tx => {
        assertConversationNotCancelled(input.signal);
        await requireSession(tx, input.sessionId, input.sessionVersion);
        if (task.kind === 'treatment') {
          // A card cannot adopt another conversation's artifact or unrelated output.
          const artifact = await tx.execute(
            `SELECT a.result_json FROM conversation_artifacts a WHERE a.id = ? AND a.session_id = ? AND ${treatmentArtifactPredicate}`,
            [task.artifactId, input.sessionId],
          );
          if (!artifact.rows.length)
            throw new Error('Treatment output is unavailable.');
          if (task.artifactRevision !== undefined) {
            const decoded = decodeConversationArtifact(
              artifact.rows[0]?.result_json,
            );
            if (
              !decoded ||
              decoded.id !== task.artifactId ||
              decoded.sessionId !== input.sessionId ||
              fingerprint(decoded) !== task.artifactRevision
            )
              throw new Error('Treatment output changed.');
          }
        }
        const found = await tx.execute(
          'SELECT revision, created_at, task_json FROM conversation_task_cards WHERE session_id = ? AND id = ?',
          [input.sessionId, input.id],
        );
        const existing = found.rows[0];
        // A retry after an uncertain commit may acknowledge the exact previous write.
        if (
          existing &&
          existing.revision === (input.expectedRevision ?? 0) + 1 &&
          existing.task_json === encoded &&
          typeof existing.created_at === 'string' &&
          (input.expectedRevision === null ||
            existing.created_at === input.createdAt)
        ) {
          stored = { ...stored, createdAt: existing.created_at };
          assertConversationNotCancelled(input.signal);
          return;
        }
        if (input.expectedRevision === null) {
          if (existing) throw new Error('Task card already exists.');
          await tx.execute(
            'INSERT INTO conversation_task_cards VALUES (?, ?, ?, 1, ?)',
            [input.sessionId, input.id, input.createdAt, encoded],
          );
        } else {
          if (
            !existing ||
            existing.revision !== input.expectedRevision ||
            existing.created_at !== input.createdAt ||
            typeof existing.task_json !== 'string' ||
            parseTask(JSON.parse(existing.task_json))?.kind !== task.kind
          )
            throw new Error('Task card changed.');
          await tx.execute(
            'UPDATE conversation_task_cards SET revision = ?, task_json = ? WHERE session_id = ? AND id = ?',
            [input.expectedRevision + 1, encoded, input.sessionId, input.id],
          );
        }
        assertConversationNotCancelled(input.signal);
      });
      return stored;
    },
    async readTaskCards(
      sessionId: string,
      version: number,
      selectedIds?: readonly string[],
      /** Leave out a stored card that cannot be decoded instead of failing. */
      skipUnreadable = false,
    ) {
      const selected = conversationSelectedIds('id', selectedIds);
      await ensure();
      let cards: {
        id: string;
        createdAt: string;
        revision: number;
        task: ConversationTaskCard;
        hasObservedVoiceCaptions?: true;
      }[] = [];
      await database.transaction(async tx => {
        await requireSession(tx, sessionId, version);
        const result = await tx.execute(
          `SELECT id, created_at, revision, task_json, 0 AS has_captions FROM conversation_task_cards WHERE session_id = ?${selected.clause}
           UNION ALL SELECT id, created_at, 1, json_object('kind', 'voice_end', 'durationSeconds', duration_seconds), EXISTS (SELECT 1 FROM conversation_voice_observed_captions c WHERE c.session_id = conversation_voice_end_markers.session_id AND c.marker_id = conversation_voice_end_markers.id) FROM conversation_voice_end_markers WHERE session_id = ?${selected.clause}
           ORDER BY created_at, id`,
          [
            sessionId,
            ...selected.parameters,
            sessionId,
            ...selected.parameters,
          ],
        );
        cards = result.rows.flatMap(row => {
          try {
            return [decodeRetainedConversationTaskRow(row)];
          } catch (error) {
            if (skipUnreadable) return [];
            throw error;
          }
        });
      });
      return cards;
    },
  };
}
