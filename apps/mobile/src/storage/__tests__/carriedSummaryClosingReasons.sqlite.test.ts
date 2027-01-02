import '../../../test-support/mocks/deviceKeychain';
import { pairRows } from '../../../test-support/pairRows';
import {
  publishCarriedSummary,
  readCarriedSummary,
} from '../carriedSummaryStore';
import {
  answersBefore,
  closingReasonNames,
  places,
  turnAt,
  type ClosingReason,
} from '../testSupport/closedAnswers';
import { changesThatKeepAnswers } from '../testSupport/closingReasonsThroughReports';

/** These add the link to the closed result only after the summary was stored,
 * which no save does. Nothing can watch it, so only the read finds it. */
const linkedLater: readonly ClosingReason[] = [
  'built on an answer of a deleted conversation',
  'built on an answer of a removed conversation',
  'summary closed',
  'summary tombstone',
  'summary removed from memory',
  'research tombstone',
  'research missing',
  'earlier answer tombstone',
  'earlier answer invalid',
  'earlier answer marked deleted',
  'earlier answer missing, no mark',
];

/** A summary that was written from the last answer only, as when the answers
 * before it did not fit into the request. */
async function summaryOfLast(...of: Parameters<typeof answersBefore>) {
  const f = await answersBefore(...of);
  const published = await publishCarriedSummary(f.db, {
    claims: ['Zaubernuss 요약입니다.'],
    sources: [{ kind: 'turn', id: 'own', revision: '', sessionId: 'selected' }],
    settled: [],
    createdAt: turnAt(4),
  });
  expect(published).toBe(true);
  return f;
}
const stored = async (f: Awaited<ReturnType<typeof summaryOfLast>>) =>
  (
    await f.db.execute(
      "SELECT 1 FROM carried_summary WHERE body LIKE '%Zaubernuss%'",
    )
  ).rows.length;

test.each(pairRows(closingReasonNames, places))(
  '%s: closing the %s answer removes the summary',
  async (reason, place) => {
    const f = await summaryOfLast(reason, place);
    try {
      expect(await stored(f)).toBe(1);
      await f.closeNow();
      // Before anything reads the summary.
      if (!linkedLater.includes(reason)) expect(await stored(f)).toBe(0);
      expect(await readCarriedSummary(f.db)).toBeUndefined();
      expect(await stored(f)).toBe(0);
    } finally {
      f.close();
    }
  },
);

test.each(Object.entries(changesThatKeepAnswers))(
  'the summary stays when %s',
  async (_name, change) => {
    const f = await summaryOfLast('record of the cited period edited', 'far');
    try {
      await change(f);
      expect((await readCarriedSummary(f.db))?.claims).toHaveLength(1);
    } finally {
      f.close();
    }
  },
);
