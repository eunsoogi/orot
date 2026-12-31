import type { SqlExecutor } from '@orot/storage';
import { conversationParentMutationTriggers } from '../storage/conversationParentMutationTriggers';
import { sameSchemaCookie } from '../storage/addedIndexSchemaCookie';
import { savedReportAccessWithdrawn } from '../storage/savedReportDisplayAccess';
import {
  conversationMaterialKind,
  isConversationMaterialKind,
} from './conversationMaterialKind';
import type { RecentMaterialRow } from './catalog';
import type { GeneratedReportRow } from './types';

type Locator = Readonly<{
  id: string;
  key: string;
  kind: GeneratedReportRow['kind'];
  createdAt: string;
}>;
export type RecentConversationTapRevision = Readonly<{
  session: string;
  version: number;
  generation: number;
  schema: number;
}>;

// This metadata hint belongs only to the original row. A copied revision,
// an attachment or a retained detail must never create a Share action.
let nextRowInstance = 0;
const textReports = new WeakMap<
  RecentConversationTapRevision,
  Locator & { readonly instance: number }
>();

function counter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** Current SQL schema must carry both sticky parent fences. The schema cookie
 * ties the original read and later checks even across trigger drop/recreate. */
async function canonicalSchema(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    `SELECT schema_version, name, sql FROM pragma_schema_version
     CROSS JOIN main.sqlite_master
     WHERE type='trigger' AND tbl_name='conversation_artifacts'
       AND name IN ('conversation_parent_delete','conversation_parent_update')`,
  );
  const installed = new Set(rows.map(row => row.sql));
  const schema = rows[0]?.schema_version;
  if (
    rows.length !== 2 ||
    !counter(schema) ||
    !rows.every(row => row.schema_version === schema) ||
    !conversationParentMutationTriggers.every(sql =>
      installed.has(
        sql.replace(/^CREATE TRIGGER IF NOT EXISTS /u, 'CREATE TRIGGER '),
      ),
    )
  )
    return;
  return schema;
}

/** Runs on the canonical protected page snapshot. No answer/source body,
 * model, generation or schema write is needed to attach these locators. */
export async function readRecentConversationTapRevisions(
  tx: SqlExecutor,
  locators: readonly Locator[],
  current: () => boolean,
): Promise<ReadonlyMap<string, RecentConversationTapRevision>> {
  const revisions = new Map<string, RecentConversationTapRevision>();
  // The stock first page and its one lookahead are the only bulk callers.
  if (!current() || !locators.length || locators.length > 21) return revisions;
  const selected = locators.filter(
    row => row.key === `conversation:${row.id}` && row.id.length > 0,
  );
  if (!selected.length) return revisions;
  const schema = await canonicalSchema(tx);
  if (schema === undefined || !current()) return revisions;
  const { rows } = await tx.execute(
    `SELECT a.id, s.id AS session, s.version, s.generation,
       CASE WHEN json_valid(a.result_json) THEN
         json_type(a.result_json,'$.answer')='text'
         AND json_type(a.result_json,'$.submittedInput') IS NULL
         AND json_type(a.result_json,'$.possibilityPhotoSources') IS NULL
         AND json_type(a.result_json,'$.treatmentContext') IS NULL
       END AS plain
     FROM json_each(?) picked
     JOIN main.conversation_artifacts a ON a.id=json_extract(picked.value,'$.id')
       AND a.created_at=json_extract(picked.value,'$.createdAt')
     JOIN main.conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
     JOIN main.conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
     WHERE (${conversationMaterialKind()})=json_extract(picked.value,'$.kind')
       AND NOT EXISTS (SELECT 1 FROM main.conversation_artifact_removed_sessions x WHERE x.id=s.id)
       AND NOT EXISTS (SELECT 1 FROM main.conversation_invalid_parents x WHERE x.id=a.id)
       AND NOT EXISTS (SELECT 1 FROM main.conversation_deleted_artifacts x WHERE x.id=a.id)`,
    [
      JSON.stringify(
        selected.map(({ id, createdAt, kind }) => ({ id, createdAt, kind })),
      ),
    ],
  );
  if (!current()) return revisions;
  for (const { id, session, version, generation, plain } of rows) {
    if (
      typeof id !== 'string' ||
      typeof session !== 'string' ||
      !session ||
      !counter(version) ||
      !counter(generation)
    )
      return new Map();
    const stamp = Object.freeze({ session, version, generation, schema });
    const locator = selected.find(row => row.id === id);
    if (plain === 1 && locator) {
      const { key, kind, createdAt } = locator;
      textReports.set(stamp, {
        id,
        key,
        kind,
        createdAt,
        instance: ++nextRowInstance,
      });
    }
    revisions.set(id, stamp);
  }
  return revisions;
}

/** A same-ID artifact rewrite leaves a permanent parent invalidation marker;
 * a same-ID Hide/undo has a new session version. A fresh tap can never
 * adopt either. Recheck existing saved-report ancestry visibility too. */
export async function verifyRecentConversationTapRevision(
  tx: SqlExecutor,
  row: GeneratedReportRow,
  expected: RecentConversationTapRevision,
  current: () => boolean,
) {
  if (
    !current() ||
    row.origin !== 'conversation' ||
    !isConversationMaterialKind(row.kind) ||
    row.unavailable
  )
    return false;
  const stamp = (
    await readRecentConversationTapRevisions(tx, [row], current)
  ).get(row.id);
  return Boolean(
    stamp &&
    stamp.session === expected.session &&
    stamp.version === expected.version &&
    stamp.generation === expected.generation &&
    (await sameSchemaCookie(tx, expected.schema, stamp.schema)) &&
    current() &&
    !(await savedReportAccessWithdrawn(tx, row.id)) &&
    current(),
  );
}

const publishedRevisions = new WeakMap<object, RecentConversationTapRevision>();

/** A relisted item with the same persistent ID gets a fresh React surface.
 * A delayed UIKit event cannot select its new action by index or old ID. */
export function catalogPresentationKey(row: GeneratedReportRow) {
  const stamp = publishedRevisions.get(row);
  const instance = stamp && textReports.get(stamp)?.instance;
  return instance ? `${row.key}:${instance}` : row.key;
}

export const recentConversationTapRevision = (row: object) =>
  publishedRevisions.get(row);

/** A completed catalog checkpoint is required in addition to a read revision.
 * Recent rows and historic reports without a checkpoint stay display-only. */
export function conversationShareRevision(row: GeneratedReportRow) {
  const stamp = publishedRevisions.get(row);
  const expected = stamp && textReports.get(stamp);
  if (
    stamp &&
    expected &&
    expected.id === row.id &&
    expected.key === row.key &&
    expected.kind === row.kind &&
    expected.createdAt === row.createdAt &&
    row.origin === 'conversation' &&
    row.key === `conversation:${row.id}` &&
    isConversationMaterialKind(row.kind) &&
    !row.unavailable &&
    row.removalVersion ===
      JSON.stringify([stamp.session, stamp.version, stamp.generation])
  )
    return stamp;
}

/** Capture within the same read transaction that produced these exact row
 * objects. Unreadable Conversation metadata cannot suppress adjacent kinds. */
export async function stampRecentConversationRows(
  tx: SqlExecutor,
  rows: readonly RecentMaterialRow[],
  current: () => boolean,
) {
  const candidates = rows.filter(
    (row): row is GeneratedReportRow =>
      row.origin === 'conversation' && isConversationMaterialKind(row.kind),
  );
  if (!candidates.length || !current()) return;
  try {
    const revisions = await readRecentConversationTapRevisions(
      tx,
      candidates,
      current,
    );
    if (!current()) return;
    for (const row of candidates) {
      const revision = revisions.get(row.id);
      if (revision) publishedRevisions.set(row, revision);
    }
  } catch {
    // The actual Conversation row will not get a positive tap certificate.
  }
}
