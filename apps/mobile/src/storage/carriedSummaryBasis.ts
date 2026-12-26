import type { SqlExecutor } from '@orot/storage';
import {
  CARRIED_SUMMARY_SOURCES_TABLE as sources,
  callInBasis,
  replacedDailyVersion,
} from './carriedSummaryCitations';
import { citingMarkedRecord } from './carriedSummaryMarkedRecords';
import { closedApartFromEdits } from './closedToModelUse';
import {
  memoryNode,
  researchNode,
  savedResultLine,
  summaryId,
  summaryNode,
} from './savedResultLine';
import { voiceDeliveryNode } from './voiceCallLineage';
import { isVoiceCallPromptId } from './voiceCallPromptTurns';

/** A result of the line as a `basis` row. The parts of a call are its one row,
 * and a delivery is named like the mark that closes it. */
function basisRow(id: string) {
  if (id.startsWith(summaryNode) || id.startsWith(researchNode)) return id;
  if (id.startsWith(voiceDeliveryNode)) return `voice_delivery:${id}`;
  return isVoiceCallPromptId(id)
    ? `${callInBasis}:${id.slice(0, id.indexOf('#'))}`
    : `generated_conversation:${id}`;
}

/**
 * The turns, calls and Daily versions that the stored summary was written
 * from, and all saved results that they were built on, each as `kind:id`.
 * Undefined when a model may no longer read one of them. A call counts as far
 * as it was read, so a result that it received after that is not in the list.
 *
 * It is the rule of readClosedIn with one exception: making a Daily Summary
 * again closes the replaced version and everything built on it to new use, but
 * does not remove the summary. Only the receipts that this explains are passed
 * over. Any other reason counts for every result, also for one that was built
 * on a replaced version. So does a cited record that is marked as deleted.
 */
export async function readOpenBasis(
  sql: SqlExecutor,
): Promise<readonly string[] | undefined> {
  const results = await savedResultLine(sql);
  const { line, found } = await results.check(
    `SELECT CASE kind WHEN 'daily' THEN '${summaryNode}' || id WHEN 'call' THEN id || revision ELSE id END
      FROM ${sources} WHERE pending = 0 AND kind IN ('turn', 'call', 'daily')`,
    [],
    {
      ...closedApartFromEdits(results),
      replaced: `l.id GLOB '${summaryNode}*' AND ${replacedDailyVersion(summaryId)}`,
    },
  );
  if (found.closed.length) return;
  if (found.edited.length) {
    if (!found.replaced.length) return;
    const explained = new Set(await results.builtOn(line, found.replaced));
    if (found.edited.some(id => !explained.has(id))) return;
  }
  if ((await citingMarkedRecord(sql, results, line)).length) return;
  // A cited memory closes the results over it by their own marks.
  return line.filter(id => !id.startsWith(memoryNode)).map(basisRow);
}
