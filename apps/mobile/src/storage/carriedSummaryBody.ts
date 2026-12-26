import type { SqlExecutor } from '@orot/storage';
import { readOpenBasis } from './carriedSummaryBasis';
import {
  CARRIED_SUMMARY_TABLE as summary,
  carriedSourcesOpen,
  eraseCarriedSummaryStatements,
} from './carriedSummarySchema';
import type { CarriedTurnPosition } from './carriedSummaryTurns';
import { PROTECTED_PROMPT_COMMITTED_SQL } from './protectedPromptHistory';

export type CarriedSummary = Readonly<{
  token: string;
  claims: readonly string[];
  /** The newest turn that was considered for it. */
  cutoff?: CarriedTurnPosition;
}>;
export type CarriedSummaryBody = CarriedSummary &
  Readonly<{ createdAt: string }>;

const open = carriedSourcesOpen(PROTECTED_PROMPT_COMMITTED_SQL);

export function decodeBody(value: unknown): CarriedSummaryBody | undefined {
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

/** What the sources were built on, or undefined when one of them, or anything
 * that they were built on, is gone or closed to models. */
export async function openBasis(tx: SqlExecutor) {
  const { rows } = await tx.execute(`SELECT ${open} AS open`);
  return rows[0]?.open === 1 ? readOpenBasis(tx) : undefined;
}

/** The body that `select` finds, only while a model may still read everything
 * the summaries were written from. Otherwise all of them are removed. */
export async function readOpenSummary(
  tx: SqlExecutor,
  select = `SELECT body FROM ${summary}`,
  args: readonly number[] = [],
): Promise<CarriedSummary | undefined> {
  const row = (await tx.execute(select, [...args])).rows[0];
  const body = decodeBody(row?.body);
  if (!body) return;
  if (!(await openBasis(tx))) {
    for (const statement of eraseCarriedSummaryStatements)
      await tx.execute(statement);
    return;
  }
  return body;
}
