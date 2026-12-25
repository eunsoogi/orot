import type { SqlExecutor } from '@orot/storage';
import {
  CARRIED_SUMMARY_SOURCES_TABLE as sources,
  replacedDailyVersion,
} from './carriedSummaryCitations';
import { closedApartFromEdits } from './closedToModelUse';
import {
  researchNode,
  savedResultLine,
  summaryId,
  summaryNode,
} from './savedResultLine';

/**
 * The turns and Daily versions that the stored summary was written from, and
 * all saved results that they were built on, each as `kind:id`. Undefined when
 * a model may no longer read one of them.
 *
 * It is the rule of readClosedIn with one exception: making a Daily Summary
 * again closes the replaced version and everything built on it to new use, but
 * does not remove the summary. Only the receipts that this explains are passed
 * over. Any other reason counts for every result, also for one that was built
 * on a replaced version.
 */
export async function readOpenBasis(
  sql: SqlExecutor,
): Promise<readonly string[] | undefined> {
  const results = await savedResultLine(sql);
  const { line, found } = await results.check(
    `SELECT CASE kind WHEN 'daily' THEN '${summaryNode}' || id ELSE id END FROM ${sources}
      WHERE pending = 0 AND kind IN ('turn', 'daily')`,
    [],
    {
      ...closedApartFromEdits(results.research),
      replaced: `l.id GLOB '${summaryNode}*' AND ${replacedDailyVersion(summaryId)}`,
    },
  );
  if (found.closed.length) return;
  if (found.edited.length) {
    if (!found.replaced.length) return;
    const explained = new Set(await results.builtOn(line, found.replaced));
    if (found.edited.some(id => !explained.has(id))) return;
  }
  return line.map(id =>
    id.startsWith(summaryNode) || id.startsWith(researchNode)
      ? id
      : `generated_conversation:${id}`,
  );
}
