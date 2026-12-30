import '../testSupport/remoteConversationKeychain';
import '../../../voiceConversation/testSupport/allowedLiveReads';
import { writeCarriedSummary } from '../../../carriedSummary/writeCarriedSummary';
import {
  noteCarriedReport,
  readCarriedSummary,
  readPendingCarriedReports,
} from '../../../storage/carriedSummaryStore';
import {
  answersBefore,
  type ClosingReason,
} from '../../../storage/testSupport/closedAnswers';
import {
  answerAfterCall,
  callLines,
  callThatReads,
  exchanges,
  linesIn,
} from '../testSupport/callOverAnswers';
import {
  selectSyntheticModel,
  selectableModels,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import { pairRows } from '../../../../test-support/pairRows';

const summaryText = 'Zaubernuss 요약입니다.';

/** A call that received a saved answer, one typed answer built on the call, and
 * the summary that the app writes when a report is saved after them. */
async function carriedOver(
  model: SelectableModel,
  reason: ClosingReason,
  exchange: number,
  recorded = true,
) {
  const f = await answersBefore(reason);
  const call = await callThatReads(f, exchange);
  await call.hangUp(recorded ? undefined : null);
  await answerAfterCall(f, call.marker);
  const { bodies, restore } = await selectSyntheticModel(model, () =>
    JSON.stringify({ claims: [summaryText] }),
  );
  return {
    ...f,
    async writeAfterReport(id: string, minute: number) {
      const createdAt = `2026-10-05T00:${minute}:00.000Z`;
      // It cites none of the records that close here.
      await f.save(id, {
        createdAt,
        entryIntent: 'possibilities',
        sources: [f.external],
        citations: [f.external.reference],
      });
      const report = { kind: 'turn', id, revision: '' } as const;
      await noteCarriedReport(f.db, report, createdAt);
      const from = bodies.length;
      const written = await writeCarriedSummary(
        f.db,
        await readPendingCarriedReports(f.db),
        { consent: { authorize: async () => 'authorized' } },
        () => true,
        new AbortController().signal,
      );
      expect([written, bodies.length - from]).toEqual([true, 1]);
      const sent = bodies.at(-1)!;
      return {
        lines: linesIn(sent),
        after: sent.includes('ANSWER-AFTERCALL-TEXT'),
        previous: sent.includes(summaryText),
      };
    },
    summary: async () => (await readCarriedSummary(f.db))?.claims,
    end() {
      restore();
      jest.restoreAllMocks();
      f.close();
    },
  };
}

const cases = [
  ...exchanges.map(n => ['cited record edited', n] as const),
  ['cited record deleted', 2] as const,
  ['record of the cited period edited', 2] as const,
];

test.each(
  pairRows(selectableModels, cases).map(
    ([model, row]) => [model, ...row] as const,
  ),
)(
  '%s: the carried summary after a call that received an answer: %s, exchange %i',
  async (model, reason, exchange) => {
    const f = await carriedOver(model, reason, exchange);
    try {
      expect(await f.writeAfterReport('report1', 10)).toEqual({
        lines: callLines,
        after: true,
        previous: false,
      });
      expect(await f.summary()).toEqual([summaryText]);
      await f.closeNow();
      expect(await f.summary()).toBeUndefined();
      expect(await f.writeAfterReport('report2', 11)).toEqual({
        lines: callLines.slice(0, 2 * exchange - 1),
        after: false,
        previous: false,
      });
      expect(await f.summary()).toEqual([summaryText]);
    } finally {
      f.end();
    }
  },
);

test('the carried summary after a call without a recorded origin', async () => {
  const f = await carriedOver('claude', 'cited record edited', 2, false);
  try {
    expect(await f.writeAfterReport('report1', 10)).toEqual({
      lines: callLines.filter(line => line.startsWith('CALL-ASKED')),
      after: true,
      previous: false,
    });
  } finally {
    f.end();
  }
});
