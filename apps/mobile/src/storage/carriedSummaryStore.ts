import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readOpenBasis } from './carriedSummaryBasis';
import { CARRIED_SUMMARY_SOURCES_TABLE as sources } from './carriedSummaryCitations';
import {
  CARRIED_SUMMARY_BODY_BYTES,
  CARRIED_SUMMARY_TABLE as summary,
  carriedSourcesOpen,
  eraseCarriedSummaryStatements,
  setupCarriedSummary,
} from './carriedSummarySchema';
import { carriedSourceUnchanged } from './carriedSummarySourceCheck';
import type { CarriedTurnPosition } from './carriedSummaryTurns';
import { createConversationArtifactStorage } from './conversationArtifactStorage';
import { utf8Length } from './conversationPromptTurns';
import { ensureDailyReportSchema } from './dailyReportSchema';
import { PROTECTED_PROMPT_COMMITTED_SQL } from './protectedPromptHistory';
import { createResearchArtifactStorage } from './researchArtifactStorage';

export type CarriedSummarySource = Readonly<{
  kind: 'turn' | 'question' | 'call' | 'daily' | 'recap' | 'visit';
  id: string;
  /** Tells versions of one row apart. Empty where the id already does. Of a
   * call it says how far it was read (see `CarriedTurn`). */
  revision: string;
  sessionId?: string;
}>;
/** A saved report that waits for the next summary. It holds no text. */
export type PendingCarriedReport = CarriedSummarySource &
  Readonly<{ kind: 'turn' | 'daily' | 'recap'; notedAt: string }>;
export type CarriedSummary = Readonly<{
  token: string;
  claims: readonly string[];
  /** The newest turn that was considered for it. */
  cutoff?: CarriedTurnPosition;
}>;

const open = carriedSourcesOpen(PROTECTED_PROMPT_COMMITTED_SQL);
const prepared = new WeakMap<SqlDatabase, Promise<void>>();

/** The app installs the tables at startup. A database opened without it gets
 * them here once, after the tables they watch. */
export function ensureCarriedSummary(database: SqlDatabase): Promise<void> {
  const existing = prepared.get(database);
  if (existing) return existing;
  const ready = (async () => {
    const { rows } = await database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [sources],
    );
    if (rows.length) return;
    await createConversationArtifactStorage(database).currentGeneration();
    await ensureDailyReportSchema(database);
    await createResearchArtifactStorage(database).currentGeneration();
    await database.transaction(setupCarriedSummary);
  })();
  prepared.set(database, ready);
  ready.catch(() => prepared.delete(database));
  return ready;
}

const erase = async (tx: SqlExecutor) => {
  for (const statement of eraseCarriedSummaryStatements)
    await tx.execute(statement);
};

/** Note a report that was just saved. Saving the same version again adds nothing. */
export async function noteCarriedReport(
  database: SqlDatabase,
  report: Pick<PendingCarriedReport, 'kind' | 'id' | 'revision'>,
  notedAt: string,
) {
  await ensureCarriedSummary(database);
  await database.execute(
    `INSERT OR IGNORE INTO ${sources} (kind, id, revision, pending, noted_at) VALUES (?, ?, ?, 1, ?)`,
    [report.kind, report.id, report.revision, notedAt],
  );
}

/** Reports that wait for a summary, newest first. */
export async function readPendingCarriedReports(
  database: SqlDatabase,
): Promise<readonly PendingCarriedReport[]> {
  await ensureCarriedSummary(database);
  const { rows } = await database.execute(
    `SELECT kind, id, revision, noted_at FROM ${sources} WHERE pending = 1 ORDER BY noted_at DESC, id DESC`,
  );
  return rows.map(row => ({
    kind: row.kind as PendingCarriedReport['kind'],
    id: String(row.id),
    revision: String(row.revision),
    notedAt: String(row.noted_at),
  }));
}

type Body = CarriedSummary & Readonly<{ createdAt: string }>;

function decodeBody(value: unknown): Body | undefined {
  try {
    const body = JSON.parse(String(value));
    if (
      typeof body?.token === 'string' &&
      Array.isArray(body.claims) &&
      body.claims.length &&
      body.claims.every(
        (claim: unknown) => typeof claim === 'string' && claim.trim(),
      )
    )
      return body;
  } catch {
    // An empty body holds no summary.
  }
}

/** The fixed-size body, or undefined when the claims do not fit into it. */
function encodeBody(body: Body) {
  const json = JSON.stringify(body);
  const padding = CARRIED_SUMMARY_BODY_BYTES - utf8Length(json);
  return padding < 0 ? undefined : json + ' '.repeat(padding);
}

/** What the sources were built on, or undefined when one of them, or anything
 * that they were built on, is gone or closed to models. */
async function openBasis(tx: SqlExecutor) {
  const { rows } = await tx.execute(`SELECT ${open} AS open`);
  return rows[0]?.open === 1 ? readOpenBasis(tx) : undefined;
}

async function readOpenSummary(
  tx: SqlExecutor,
): Promise<CarriedSummary | undefined> {
  const row = (await tx.execute(`SELECT body FROM ${summary}`)).rows[0];
  const body = decodeBody(row?.body);
  if (!body) return;
  if (!(await openBasis(tx))) {
    await erase(tx);
    return;
  }
  return body;
}

/** The stored summary, only while a model may still read everything it was
 * written from. A stale one is removed and never returned. */
export async function readCarriedSummary(
  database: SqlDatabase,
): Promise<CarriedSummary | undefined> {
  await ensureCarriedSummary(database);
  let result: CarriedSummary | undefined;
  await database.transaction(async tx => {
    result = await readOpenSummary(tx);
  });
  return result;
}

const changed = new Error('A source of the carried summary changed.');

/** Replace the summary in one transaction. Every source, old and new, is
 * checked again here, so a deletion while the request ran stores nothing. */
export async function publishCarriedSummary(
  database: SqlDatabase,
  input: Readonly<{
    previousToken?: string;
    claims: readonly string[];
    cutoff?: CarriedTurnPosition;
    sources: readonly CarriedSummarySource[];
    /** Waiting reports this request settled, used or not. */
    settled: readonly PendingCarriedReport[];
    createdAt: string;
  }>,
): Promise<boolean> {
  await ensureCarriedSummary(database);
  try {
    await database.transaction(async tx => {
      const { rows } = await tx.execute(`SELECT body FROM ${summary}`);
      if (decodeBody(rows[0]?.body)?.token !== input.previousToken)
        throw changed;
      const token = String(
        (await tx.execute('SELECT lower(hex(randomblob(16))) AS token')).rows[0]
          ?.token,
      );
      const { claims, cutoff, createdAt } = input;
      const body = encodeBody({ token, claims, cutoff, createdAt });
      if (!body) throw changed;
      for (const source of input.settled)
        await tx.execute(
          `DELETE FROM ${sources} WHERE kind = ? AND id = ? AND revision = ? AND pending = 1`,
          [source.kind, source.id, source.revision],
        );
      for (const source of input.sources) {
        if (!(await carriedSourceUnchanged(tx, source))) throw changed;
        await tx.execute(
          `INSERT OR REPLACE INTO ${sources} (kind, id, revision, session_id, pending, noted_at) VALUES (?, ?, ?, ?, 0, ?)`,
          [
            source.kind,
            source.id,
            source.revision,
            source.sessionId ?? null,
            input.createdAt,
          ],
        );
      }
      const basis = await openBasis(tx);
      if (!basis) throw changed;
      await tx.execute(
        `INSERT OR IGNORE INTO ${sources} (kind, id, revision, pending, noted_at)
          SELECT 'basis', value, '', 0, ? FROM json_each(?)`,
        [createdAt, JSON.stringify(basis)],
      );
      // One write over the earlier body, which keeps nothing of it. The
      // earlier sources stay, because the new summary was written from it too.
      await tx.execute(
        rows.length
          ? `UPDATE ${summary} SET body = ?`
          : `INSERT INTO ${summary} (singleton, body) VALUES (1, ?)`,
        [body],
      );
    });
    return true;
  } catch (error) {
    if (error !== changed) throw error;
    return false;
  }
}
