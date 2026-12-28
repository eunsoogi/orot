import type { SqlDatabase } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { turnAt } from './closedAnswers';
import type { Fixture } from './closingReasons';
import { launch } from './deletedMemoryText';
import { insertMemory, memoryOver } from './memoriesOverSources';

const ours =
  "(name GLOB '*transcript_corrected*' OR name GLOB 'conversation_source_stale_*' OR name = 'corrected_transcript_results_checked')";

export const tempMarkers =
  "marker_table IN ('kept_with_marked_memory', 'closing_earlier_results')";

export const ourSchema = async (db: SqlDatabase) =>
  (
    await db.execute(
      `SELECT type, name, sql FROM sqlite_master WHERE ${ours} ORDER BY type DESC, name`,
    )
  ).rows;

/** One start of the app on the same file. A write that contains the text given
 * to `failAt` fails, as on a full disk. */
export const reopened = async (
  path: string,
  run: (db: SqlDatabase, failAt: (text: string) => void) => Promise<void>,
) => {
  const { database: native, close } = createHealthEvidenceTestDatabase(path);
  let failing: string | undefined;
  const db = guardedNativeDatabase({
    ...native,
    transaction: work =>
      native.transaction(tx =>
        work({
          ...tx,
          async execute(query, bindings) {
            if (failing && query.includes(failing))
              throw new Error('database or disk is full');
            return tx.execute(query, bindings);
          },
        }),
      ),
  });
  try {
    await run(db, text => {
      failing = text;
    });
  } finally {
    close();
  }
};

/** Start the app once, then leave the schema as the previous build did. */
export const asBefore = (path: string) =>
  reopened(path, async db => {
    await launch(db);
    const added = await ourSchema(db);
    expect(added.map(({ name }) => name)).toEqual([
      'carried_summary_parent_transcript_corrected',
      'conversation_source_stale_insert',
      'conversation_source_stale_update',
      'conversation_transcript_corrected',
      'research_input_transcript_corrected',
      'summary_parent_transcript_corrected',
      'corrected_transcript_results_checked',
    ]);
    for (const { type, name } of added)
      await db.execute(`DROP ${String(type)} ${String(name)}`);
  });

/** Stored rows that a later state does not have any more, by table. */
export function missing(before: string, after: string) {
  const now = JSON.parse(after) as Record<string, unknown[]>;
  const gone: Record<string, unknown[]> = {};
  for (const [table, rows] of Object.entries(
    JSON.parse(before) as Record<string, unknown[]>,
  )) {
    const kept = new Set((now[table] ?? []).map(row => JSON.stringify(row)));
    const lost = rows.filter(row => !kept.has(JSON.stringify(row)));
    if (lost.length) gone[table] = lost;
  }
  return gone;
}

/** Save a reviewed memory citing `(kind, cited)` and return it as a result source. */
export async function memorySourceOver(
  f: Fixture,
  id: string,
  cited: string,
  kind: string,
) {
  const memory = memoryOver(id, [{ id: cited, kind }]);
  await insertMemory(f.db, memory);
  const rev = fingerprint({ text: memory.text, meta: memory.meta });
  return {
    reference: {
      ...f.personal.reference,
      ...{
        sourceKind: 'reviewed_memory' as const,
        sourceId: id,
        evidenceId: id,
      },
      ...{ sourceRevision: rev, evidenceRevision: rev },
    },
    records: [{ kind: 'reviewed_memory' as const, id, revision: rev }],
  };
}

/** Save a tool event and its dependency on a generated result. */
export async function saveToolStep(
  db: SqlDatabase,
  call: string,
  kind: string,
  id: string,
) {
  await db.execute(
    "INSERT INTO conversation_tool_events VALUES ('selected', ?, ?, 'run', ?, '{}')",
    [id, turnAt(1), call],
  );
  await db.execute(
    'INSERT INTO conversation_tool_dependencies (artifact_id, session_id, run_id, call_id, record_kind, record_id) VALUES (?, ?, ?, ?, ?, ?)',
    [`step-${call}`, 'selected', 'run', call, kind, id],
  );
}
