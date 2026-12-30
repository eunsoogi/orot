import type { SqlExecutor } from '@orot/storage';

const HEAD_EVENTS = ['INSERT', 'UPDATE', 'DELETE'] as const;
const headTrigger = (event: string) =>
  `daily_pending_head_${event.toLowerCase()}`;

/** Pending output is not a saved report. Only another report of that day, its
 * deletion or a cancellation erases the prose; its run tombstone stays. */
export async function setupDailyReportPending(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS daily_report_pending (
    run_id TEXT PRIMARY KEY, identity_key TEXT NOT NULL, candidate_json TEXT,
    owner_json TEXT NOT NULL)`);
  // Only final-validated staging is discoverable across readers or process restarts.
  await tx.execute(`CREATE TABLE IF NOT EXISTS daily_report_pending_publication (
    run_id TEXT PRIMARY KEY REFERENCES daily_report_pending(run_id) ON DELETE CASCADE)`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS daily_pending_unpublish
    AFTER UPDATE OF candidate_json ON daily_report_pending
    WHEN NEW.candidate_json IS NULL BEGIN
    DELETE FROM daily_report_pending_publication WHERE run_id = NEW.run_id; END`);
  // An earlier app erased the candidate when any of its records changed.
  const kept = new Set([
    'daily_pending_unpublish',
    ...HEAD_EVENTS.map(headTrigger),
  ]);
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'daily_pending_*'",
  );
  for (const { name } of rows)
    if (typeof name === 'string' && !kept.has(name))
      await tx.execute(`DROP TRIGGER IF EXISTS ${name}`);
  await tx.execute('DROP TABLE IF EXISTS daily_report_pending_sources');
  const heads = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'daily_report_heads'",
  );
  if (!heads.rows.length) return;
  for (const event of HEAD_EVENTS) {
    const row = event === 'DELETE' ? 'OLD' : 'NEW';
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS ${headTrigger(event)}
      AFTER ${event} ON daily_report_heads BEGIN
      UPDATE daily_report_pending SET candidate_json = NULL WHERE identity_key = ${row}.identity_key;
      END`);
  }
}
