import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ConversationArtifactSource } from '../conversationTools/conversationArtifactSources';
import type { ObservedVoiceCaptions } from '../voiceConversation/observedVoiceCaptions';
import { conversationSourceRows } from './conversationArtifactSourceRows';
import { appendConversationPeriod } from './conversationPeriodCutoff';
import { replaceTriggerDefinition } from './triggerDefinition';
import { voiceDeliveryNode } from './voiceCallLineage';
import { voiceCallPartFrom } from './voiceCallPromptTurns';

const PERIODS = 'conversation_voice_delivery_periods';

/** Where in a call each result was given to the voice model, and what that
 * result was read from. A model may read a saved call only up to the first
 * result whose source is closed now, so the words of the call need an origin
 * like any answer. A call without a row in `conversation_voice_call_origins`
 * has no known origin: calls of earlier builds, and calls where a delivery
 * could not be recorded. */
export async function setupVoiceCallDeliveries(tx: SqlExecutor) {
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_voice_call_origins (marker_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID',
  );
  // `from_order` is the first caption line that can hold the result. The call
  // end sets `from_part`, the part of the saved call with that line; it stays
  // empty when nothing was said after the delivery.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_voice_deliveries (id TEXT PRIMARY KEY NOT NULL, marker_id TEXT NOT NULL, from_order INTEGER NOT NULL, from_part INTEGER)',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_voice_deliveries_call ON conversation_voice_deliveries (marker_id)',
  );
  // `artifact_id` is the delivery. These two tables name their columns like
  // those of the answers, so the same trigger conditions apply to both.
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_voice_delivery_sources (artifact_id TEXT NOT NULL, record_kind TEXT NOT NULL, record_id TEXT NOT NULL, revision TEXT NOT NULL, PRIMARY KEY (artifact_id, record_kind, record_id, revision)) WITHOUT ROWID',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_voice_delivery_sources_record ON conversation_voice_delivery_sources (record_id, record_kind)',
  );
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS conversation_voice_delivery_periods (artifact_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL, data_available_through_key TEXT, PRIMARY KEY (artifact_id, topic, from_key, to_key)) WITHOUT ROWID',
  );
  await tx.execute(
    'CREATE INDEX IF NOT EXISTS conversation_voice_delivery_periods_scope ON conversation_voice_delivery_periods (topic, from_key, to_key)',
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_voice_origin_removed AFTER DELETE ON conversation_voice_end_markers BEGIN
    DELETE FROM conversation_voice_call_origins WHERE marker_id = OLD.id;
    DELETE FROM conversation_voice_deliveries WHERE marker_id = OLD.id; END`,
  );
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER conversation_voice_delivery_removed AFTER DELETE ON conversation_voice_deliveries BEGIN
    DELETE FROM conversation_voice_delivery_sources WHERE artifact_id = OLD.id;
    DELETE FROM conversation_voice_delivery_periods WHERE artifact_id = OLD.id; END`,
  );
}

export type VoiceDelivery = Readonly<{
  /** The call-end marker that the call will be saved under. */
  markerId: string;
  /** Names this delivery within the call. */
  key: string;
  fromOrder: number;
  sources: readonly ConversationArtifactSource[];
}>;

/** Deliveries are written before the result leaves the app. From then on the
 * triggers see every edit and deletion of what it was read from, also one that
 * happens before the call ends. The rows mean nothing until the call is saved. */
export function createVoiceDeliveryStorage(
  database: SqlDatabase,
  ensure: () => Promise<void>,
) {
  return {
    async recordVoiceDelivery(input: VoiceDelivery) {
      await ensure();
      const id = `${voiceDeliveryNode}${input.markerId}:${input.key}`;
      const { records, periods } = conversationSourceRows(input.sources);
      await database.transaction(async tx => {
        // What a call left behind that was never saved. Should such a call be
        // saved after all, commitVoiceCallOrigin finds its rows missing.
        await tx.execute(
          'DELETE FROM conversation_voice_deliveries WHERE marker_id <> ? AND marker_id NOT IN (SELECT id FROM conversation_voice_end_markers)',
          [input.markerId],
        );
        await tx.execute(
          'INSERT INTO conversation_voice_deliveries (id, marker_id, from_order) VALUES (?, ?, ?)',
          [id, input.markerId, input.fromOrder],
        );
        await tx.execute(
          `INSERT OR IGNORE INTO conversation_voice_delivery_sources (artifact_id, record_kind, record_id, revision)
           SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)`,
          [id, JSON.stringify(records)],
        );
        for (const { scope, measurementKinds } of periods)
          await appendConversationPeriod(
            tx,
            id,
            scope,
            PERIODS,
            measurementKinds,
          );
      });
      return id;
    },
    /** The result was not given to the call after all. */
    async discardVoiceDelivery(id: string) {
      await database.transaction(async tx => {
        await tx.execute(
          'DELETE FROM conversation_voice_deliveries WHERE id = ?',
          [id],
        );
      });
    },
  };
}

/** Bind the deliveries to the call in the transaction that saves its captions.
 * `given` names every result that the call received, or is undefined when one
 * of them could not be recorded. Then the call is saved without an origin. */
export async function commitVoiceCallOrigin(
  tx: SqlExecutor,
  markerId: string,
  captions: ObservedVoiceCaptions | undefined,
  given: readonly string[] | undefined,
) {
  const { rows } = await tx.execute(
    'SELECT id, from_order FROM conversation_voice_deliveries WHERE marker_id = ?',
    [markerId],
  );
  const stored = new Map(
    rows.map(row => [String(row.id), Number(row.from_order)]),
  );
  const complete = captions && given?.every(id => stored.has(id));
  await tx.execute(
    'DELETE FROM conversation_voice_deliveries WHERE marker_id = ? AND id NOT IN (SELECT value FROM json_each(?))',
    [markerId, JSON.stringify(complete ? given : [])],
  );
  if (!complete) return;
  await tx.execute(
    'INSERT INTO conversation_voice_call_origins (marker_id) VALUES (?)',
    [markerId],
  );
  for (const id of new Set(given))
    await tx.execute(
      'UPDATE conversation_voice_deliveries SET from_part = ? WHERE id = ?',
      [voiceCallPartFrom(captions, stored.get(id)!), id],
    );
}
