import type { SqlDatabase } from '@orot/storage';
import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import { subscribeLocalSourceDeletion } from './localDataClearEvents';
import { subscribeCommittedTranscriptCorrection } from './transcriptCorrectionVisibility';

type Database = Pick<SqlDatabase, 'execute'>;
type Tracked = { readonly database: Database; seen: number };

const log = 'visit_question_removals';
const tracked = new Set<Tracked>();
const listeners = new Set<(ids: ReadonlySet<string>) => void>();
let draining: Promise<void> = Promise.resolve();
let stopEvents: (() => void) | undefined;

/** Record, on this connection, the ID of every saved Visit question row that
 * any commit deletes: directly, or through a storage trigger of any source
 * (health rows, research results, conversations, summaries). A connection
 * scoped trigger writes the log inside the deleting transaction; nothing is
 * read until a commit announces itself. Returns the stop function. */
export async function trackVisitQuestionRemovals(database: Database) {
  const entry: Tracked = { database, seen: await install(database) };
  tracked.add(entry);
  stopEvents ??= subscribeCommitEvents();
  return () => {
    tracked.delete(entry);
  };
}

/** Changing `temp_store` drops every TEMP object of the connection; the
 * health context reader sets it to MEMORY (the privacy boundary), so the
 * log is installed under that same setting, where setting it again is a
 * no-op. Returns the last logged sequence. */
async function install(database: Database) {
  await database.execute('PRAGMA temp_store = MEMORY');
  await database.execute(
    `CREATE TEMP TABLE IF NOT EXISTS ${log} (seq INTEGER PRIMARY KEY, id TEXT NOT NULL)`,
  );
  // Keep the last 512 entries; readers only need what follows their mark.
  await database.execute(
    `CREATE TEMP TRIGGER IF NOT EXISTS ${log}_record AFTER DELETE ON main.visit_questions BEGIN INSERT INTO ${log} (id) VALUES (OLD.id); DELETE FROM ${log} WHERE seq <= (SELECT max(seq) FROM ${log}) - 512; END`,
  );
  const last = await database.execute(
    `SELECT coalesce(max(seq), 0) AS seq FROM ${log}`,
  );
  return Number(last.rows[0]?.seq ?? 0);
}

/** Commits that can delete saved questions announce themselves with these
 * events; each one reads the log once (an in-memory table), not per card. */
function subscribeCommitEvents() {
  const read = () => {
    drainVisitQuestionRemovals();
  };
  const stops = [
    subscribeLocalSourceDeletion(read),
    subscribeConversationVisibility(read),
    subscribeCommittedTranscriptCorrection(read),
  ];
  return () => stops.forEach(stop => stop());
}

/** Read the question removals committed since the last read and publish
 * their IDs. Writers whose commit has no other event call this after it. */
export function drainVisitQuestionRemovals() {
  draining = draining.then(readRemovals).catch(() => undefined);
  return draining;
}

async function readRemovals() {
  const ids = new Set<string>();
  for (const entry of [...tracked]) {
    try {
      const rows = (
        await entry.database.execute(
          `SELECT seq, id FROM ${log} WHERE seq > ? ORDER BY seq`,
          [entry.seen],
        )
      ).rows;
      for (const row of rows) {
        ids.add(String(row.id));
        entry.seen = Math.max(entry.seen, Number(row.seq));
      }
    } catch {
      // A dropped log is installed again; a closed or replaced connection
      // has no further removals.
      try {
        entry.seen = await install(entry.database);
      } catch {
        tracked.delete(entry);
      }
    }
  }
  if (!ids.size) return;
  for (const listener of [...listeners]) {
    try {
      listener(ids);
    } catch {
      // One listener cannot block another.
    }
  }
}

/** Resolves once every announced commit's removals were published. */
export function visitQuestionRemovalsSettled(): Promise<void> {
  return draining;
}

/** Receives the IDs of saved Visit questions removed by a committed write. */
export function subscribeVisitQuestionRemovals(
  listener: (ids: ReadonlySet<string>) => void,
) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
