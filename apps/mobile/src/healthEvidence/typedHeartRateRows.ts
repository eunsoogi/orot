import type { SqlExecutor, SqlValue } from '@orot/storage';
import { checkHealthEvidenceAbort } from './healthEvidenceRecordRow';

const pageSize = 100;
type Selection = {
  readonly condition: string;
  readonly at: string;
  readonly parameters: readonly SqlValue[];
};

/** Keep only one page of strictly decoded source payloads at a time. The
 * enclosing owner must still reject generation changes across statements. */
export async function visitTypedHeartRateRows(
  tx: SqlExecutor,
  { condition, at, parameters }: Selection,
  signal: AbortSignal | undefined,
  maximumCandidates: number | undefined,
  visit: (row: Record<string, unknown>) => void,
): Promise<boolean> {
  let cursor: readonly [string, string] | undefined;
  let visited = 0;
  let failure: { readonly error: unknown } | undefined;
  for (;;) {
    checkHealthEvidenceAbort(signal);
    const left =
      maximumCandidates === undefined
        ? pageSize
        : Math.min(pageSize, maximumCandidates + 1 - visited);
    const remaining = cursor
      ? `AND (${at}) >= ? AND ((${at}), r.id) > (?, ?)`
      : '';
    const { rows } = await tx.execute(
      `SELECT r.id, r.payload_json, length(CAST(r.payload_json AS BLOB)) AS payload_bytes,
        (${at}) AS cursor_time
        FROM health_observations r WHERE ${condition} ${remaining}
        ORDER BY (${at}), r.id LIMIT ?`,
      [...parameters, ...(cursor ? [cursor[0], ...cursor] : []), left],
    );
    checkHealthEvidenceAbort(signal);
    visited += rows.length;
    if (maximumCandidates !== undefined && visited > maximumCandidates)
      return false;
    for (const row of rows) {
      if (failure) break;
      try {
        visit(row);
      } catch (error) {
        // Preserve the prior whole-selection refusal before reporting malformed
        // payload in a page; later rows still establish whether it fits.
        failure = { error };
      }
    }
    if (rows.length < left) {
      if (failure) throw failure.error;
      return true;
    }
    const last = rows.at(-1);
    if (typeof last?.cursor_time !== 'string' || typeof last.id !== 'string')
      throw new Error('Invalid typed heart-rate page cursor.');
    cursor = [last.cursor_time, last.id];
    // Allow Stop/navigation at the same transport boundary as before.
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
}
