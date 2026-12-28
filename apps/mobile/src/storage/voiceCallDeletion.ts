import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { PROMPT_CHECKPOINT_TABLE } from './conversationPromptCheckpointSchema';
import { voiceCallMarkerSql } from './voiceCallLineage';
import { closeMemoriesOfConversation } from './savedMemorySourceState';
import { notifyConversationVisibilityChanged } from './conversationVisibilityEvents';
import { notifyLocalSourceDeleted } from './localDataClearEvents';
import { hasStorageTable } from './storageTableExists';

export type VoiceCallDeletionTarget = Readonly<{
  id: string;
  sessionId: string;
  createdAt?: string;
}>;

export type VoiceCallDeletionOutcome =
  'deleted' | 'active_work' | 'changed' | 'failed';

export type PreparedVoiceCallDeletion =
  | Readonly<{
      status: 'ready';
      sessionId: string;
      markerId: string;
      commit: () => Promise<VoiceCallDeletionOutcome>;
    }>
  | Readonly<{ status: 'active_work' | 'unavailable' }>;

type Snapshot = Readonly<{
  createdAt: string;
  durationSeconds: number;
  sessionVersion: number;
  generation: number;
}>;

async function readOwnedMarker(
  tx: SqlExecutor,
  target: VoiceCallDeletionTarget,
): Promise<Snapshot | null> {
  if (!(await hasStorageTable(tx, 'conversation_voice_end_markers')))
    return null;
  const { rows } = await tx.execute(
    `SELECT m.created_at, m.duration_seconds, s.version, s.generation
     FROM conversation_voice_end_markers m
     JOIN conversation_artifact_sessions s ON s.id = m.session_id AND s.hidden = 0
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
     WHERE m.session_id = ? AND m.id = ?
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id = s.id)`,
    [target.sessionId, target.id],
  );
  const row = rows[0];
  if (
    rows.length !== 1 ||
    typeof row?.created_at !== 'string' ||
    typeof row?.duration_seconds !== 'number' ||
    typeof row?.version !== 'number' ||
    typeof row?.generation !== 'number'
  )
    return null;
  if (target.createdAt !== undefined && row.created_at !== target.createdAt)
    return null;
  return {
    createdAt: row.created_at,
    durationSeconds: row.duration_seconds,
    sessionVersion: row.version,
    generation: row.generation,
  };
}

/**
 * Prepare safe permanent deletion for a single ended voice call.
 * Removes the end marker, observed captions (both sides), call origin,
 * deliveries and their source/period rows, stale covering prompt checkpoints,
 * and any legacy same-ID `voice_end` task card so it cannot reappear.
 * Typed turns, separately saved spoken answers (`heard_call_answers`), and
 * unrelated consultation recordings are preserved.
 */
async function hasActiveSessionRequest(tx: SqlExecutor, sessionId: string) {
  if (!(await hasStorageTable(tx, 'conversation_requests'))) return false;
  const active = await tx.execute(
    "SELECT 1 FROM conversation_requests WHERE session_id = ? AND status = 'active'",
    [sessionId],
  );
  return active.rows.length > 0;
}

export async function prepareVoiceCallDeletion(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  target: VoiceCallDeletionTarget,
  hasActiveWork?: (sessionId: string) => boolean,
): Promise<PreparedVoiceCallDeletion> {
  if (hasActiveWork?.(target.sessionId)) return { status: 'active_work' };
  await ensure();
  if (await hasActiveSessionRequest(database, target.sessionId))
    return { status: 'active_work' };
  const initial = await readOwnedMarker(database, target);
  if (!initial) return { status: 'unavailable' };

  let consumed = false;
  return {
    status: 'ready',
    sessionId: target.sessionId,
    markerId: target.id,
    async commit(): Promise<VoiceCallDeletionOutcome> {
      if (consumed) return 'changed';
      consumed = true;
      const state: { outcome: VoiceCallDeletionOutcome } = {
        outcome: 'failed',
      };
      const abortTx = new Error('Voice call deletion aborted.');
      try {
        await database.transaction(async tx => {
          if (
            hasActiveWork?.(target.sessionId) ||
            (await hasActiveSessionRequest(tx, target.sessionId))
          ) {
            state.outcome = 'active_work';
            throw abortTx;
          }
          const current = await readOwnedMarker(tx, target);
          if (
            !current ||
            current.createdAt !== initial.createdAt ||
            current.durationSeconds !== initial.durationSeconds ||
            current.sessionVersion !== initial.sessionVersion ||
            current.generation !== initial.generation
          ) {
            state.outcome = 'changed';
            throw abortTx;
          }

          // Clear captions explicitly before marker removal so caption-deletion
          // triggers run deterministically even when recursive_triggers is off.
          if (
            await hasStorageTable(tx, 'conversation_voice_observed_captions')
          ) {
            await tx.execute(
              'DELETE FROM conversation_voice_observed_captions WHERE session_id = ? AND marker_id = ?',
              [target.sessionId, target.id],
            );
          }

          // Invalidate any answer (including cross-session) that cited parts of this call.
          if (
            (await hasStorageTable(tx, 'conversation_artifact_sources')) &&
            (await hasStorageTable(tx, 'conversation_invalid_parents'))
          ) {
            await tx.execute(
              `INSERT OR IGNORE INTO conversation_invalid_parents (id)
               SELECT DISTINCT s.record_id
               FROM conversation_artifact_sources s
               WHERE s.record_kind = 'generated_conversation'
                 AND ${voiceCallMarkerSql('s.record_id')} = ?`,
              [target.id],
            );
          }

          // Clear stale prompt checkpoints covering this call even for captionless calls.
          if (await hasStorageTable(tx, PROMPT_CHECKPOINT_TABLE)) {
            await tx.execute(
              `DELETE FROM ${PROMPT_CHECKPOINT_TABLE}
               WHERE session_id = ? AND EXISTS (
                 SELECT 1 FROM json_each(covered_json) c
                 WHERE ${voiceCallMarkerSql("json_extract(c.value,'$.id')")} = ?
               )`,
              [target.sessionId, target.id],
            );
          }

          // Clean delivery source/period rows explicitly when recursive_triggers is off.
          if (await hasStorageTable(tx, 'conversation_voice_deliveries')) {
            if (
              await hasStorageTable(tx, 'conversation_voice_delivery_sources')
            ) {
              await tx.execute(
                'DELETE FROM conversation_voice_delivery_sources WHERE artifact_id IN (SELECT id FROM conversation_voice_deliveries WHERE marker_id = ?)',
                [target.id],
              );
            }
            if (
              await hasStorageTable(tx, 'conversation_voice_delivery_periods')
            ) {
              await tx.execute(
                'DELETE FROM conversation_voice_delivery_periods WHERE artifact_id IN (SELECT id FROM conversation_voice_deliveries WHERE marker_id = ?)',
                [target.id],
              );
            }
          }

          const removed = await tx.execute(
            'DELETE FROM conversation_voice_end_markers WHERE session_id = ? AND id = ?',
            [target.sessionId, target.id],
          );
          if (removed.rowsAffected !== 1) throw abortTx;

          // Prevent older same-ID voice_end task cards from reappearing in joined timeline.
          if (await hasStorageTable(tx, 'conversation_task_cards')) {
            await tx.execute(
              `DELETE FROM conversation_task_cards
               WHERE session_id = ? AND id = ?
                 AND json_extract(CASE WHEN json_valid(task_json) THEN task_json ELSE '{}' END, '$.kind') = 'voice_end'`,
              [target.sessionId, target.id],
            );
          }

          await closeMemoriesOfConversation(tx);
          state.outcome = 'deleted';
        });
      } catch (error) {
        if (error !== abortTx) return 'failed';
      }
      if (state.outcome === 'deleted') {
        notifyConversationVisibilityChanged(target.sessionId);
        notifyLocalSourceDeleted('local', new Set([target.id]), {
          artifactIds: new Set([target.id]),
        });
      }
      return state.outcome;
    },
  };
}
