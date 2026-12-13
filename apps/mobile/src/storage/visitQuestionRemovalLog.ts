import type { SqlDatabase } from '@orot/storage';
import { subscribeConversationVisibility } from './conversationVisibilityEvents';
import { subscribeLocalSourceDeletion } from './localDataClearEvents';
import { subscribeCommittedTranscriptCorrection } from './transcriptCorrectionVisibility';

type Database = Pick<SqlDatabase, 'execute'>;
type Tracked = {
  readonly database: Database;
  readonly current: () => boolean;
  readonly canDrain: () => boolean;
  seen: number;
};

const log = 'visit_question_removals';
const tracked = new Set<Tracked>();
/** Undefined means removals may have been lost: any row may be gone. */
type Listener = (ids?: ReadonlySet<string>) => void;
const listeners = new Set<Listener>();
// A safety bound far above any one commit; delivered or not, older entries
// past it are dropped, and readers then learn that they missed some.
const retained = 100_000;
let draining: Promise<void> = Promise.resolve();
let stopEvents: (() => void) | undefined;

/** Record, on this connection, the ID of every saved Visit question row that
 * any commit deletes: directly, or through a storage trigger of any source
 * (health rows, research results, conversations, summaries). A connection
 * scoped trigger writes the log inside the deleting transaction; nothing is
 * read until a commit announces itself and the repository is adopted. Its
 * exact owner must still be current at collection and delivery. Returns the stop function. */
export async function trackVisitQuestionRemovals(
  database: Database,
  current: () => boolean = () => true,
  canDrain: () => boolean = () => true,
) {
  const entry: Tracked = {
    database,
    current,
    canDrain,
    seen: (await install(database)).last,
  };
  tracked.add(entry);
  stopEvents ??= subscribeCommitEvents();
  return () => {
    tracked.delete(entry);
  };
}

/** Changing `temp_store` drops every TEMP object of the connection; the
 * health context reader sets it to MEMORY (the privacy boundary), so the
 * log is installed under that same setting, where setting it again is a
 * no-op. Returns the last logged sequence, and whether the log was missing. */
async function install(database: Database) {
  await database.execute('PRAGMA temp_store = MEMORY');
  const existing = await database.execute(
    "SELECT 1 FROM sqlite_temp_master WHERE type = 'table' AND name = ?",
    [log],
  );
  await database.execute(
    `CREATE TEMP TABLE IF NOT EXISTS ${log} (seq INTEGER PRIMARY KEY, id TEXT NOT NULL)`,
  );
  await database.execute(
    `CREATE TEMP TRIGGER IF NOT EXISTS ${log}_record AFTER DELETE ON main.visit_questions BEGIN INSERT INTO ${log} (id) VALUES (OLD.id); DELETE FROM ${log} WHERE seq <= (SELECT max(seq) FROM ${log}) - ${retained}; END`,
  );
  const last = await database.execute(
    `SELECT coalesce(max(seq), 0) AS seq FROM ${log}`,
  );
  return {
    last: Number(last.rows[0]?.seq ?? 0),
    created: existing.rows.length === 0,
  };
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
  const active = (entry: Tracked) =>
    tracked.has(entry) && entry.canDrain() && entry.current();
  const delivered: { entry: Tracked; removed: Set<string>; lost: boolean }[] =
    [];
  for (const entry of [...tracked]) {
    if (!active(entry)) continue;
    const removed = new Set<string>();
    const read = await readEntry(entry, removed);
    if (active(entry))
      delivered.push({ entry, removed, lost: read === 'lost' });
  }
  const ids = new Set<string>();
  let lost = false;
  // An earlier owner can retire while a later connection's read is held.
  for (const result of delivered) {
    if (!active(result.entry)) continue;
    for (const id of result.removed) ids.add(id);
    if (result.lost) lost = true;
  }
  if (!lost && !ids.size) return;
  for (const listener of [...listeners]) {
    try {
      listener(lost ? undefined : ids);
    } catch {
      // One listener cannot block another.
    }
  }
}

/** Collect one connection's removals after its delivered mark. The mark only
 * moves past entries that were read. A read that fails (after reinstalling a
 * dropped log and trying once more), a log that was dropped, or one that
 * dropped undelivered entries reports `lost` for this commit at once. A
 * connection stays tracked while it can be read; one that fails stops only
 * when its owner retired (`current`), otherwise it stays tracked. */
async function readEntry(entry: Tracked, ids: Set<string>) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const rows = (
        await entry.database.execute(
          `SELECT seq, id FROM ${log} WHERE seq > ? ORDER BY seq`,
          [entry.seen],
        )
      ).rows;
      const gap = rows.length > 0 && Number(rows[0]!.seq) > entry.seen + 1;
      for (const row of rows) {
        ids.add(String(row.id));
        entry.seen = Number(row.seq);
      }
      return gap ? 'lost' : 'read';
    } catch {
      if (!tracked.has(entry) || !entry.current()) {
        // A retired owner's connection has no further removals to report.
        tracked.delete(entry);
        return 'read';
      }
      try {
        const installed = await install(entry.database);
        if (installed.created) {
          entry.seen = installed.last;
          return 'lost';
        }
      } catch {
        // A transient failure: the next announced commit tries again.
        return 'lost';
      }
    }
  }
  return 'lost';
}

/** Resolves once every announced commit's removals were published. */
export function visitQuestionRemovalsSettled(): Promise<void> {
  return draining;
}

/** Receives the IDs of saved Visit questions removed by a committed write,
 * or undefined when removals may have been lost (any row may be gone). */
export function subscribeVisitQuestionRemovals(listener: Listener) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
