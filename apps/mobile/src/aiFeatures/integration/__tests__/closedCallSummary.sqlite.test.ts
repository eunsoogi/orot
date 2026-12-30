import '../testSupport/remoteConversationKeychain';
import '../../../voiceConversation/testSupport/allowedLiveReads';
import {
  shownAnswers,
  storedRows,
  turnText,
} from '../../../storage/testSupport/closedAnswers';
import {
  callLines,
  callThatReads,
  exchanges,
  linesIn,
} from '../testSupport/callOverAnswers';
import {
  isSummaryRequest,
  longConversation,
  modelsWithSummary,
} from '../testSupport/longClosedConversation';
import { pairRows } from '../../../../test-support/pairRows';

/** The call is the oldest turn, so every model's summary covers it. */
const beforeOtherTurns = '2026-10-05T00:00:30.000Z';

test.each([
  ...pairRows(modelsWithSummary, exchanges),
  // Only in this row is the summary request measured against the Apple window.
  ['apple', 1] as const,
])(
  '%s: a stored summary of a call that received a closed answer in exchange %i',
  async (model, exchange) => {
    let marker = '';
    const f = await longConversation(
      'cited record edited',
      model,
      async prepared => {
        // The older turns are too long to be read aloud, this one is short.
        await prepared.save('brief', {
          sessionId: 'foreign',
          ...turnText('brief'),
          sources: [prepared.personal],
          citations: [prepared.personal.reference],
        });
        const call = await callThatReads(prepared, exchange, 'brief');
        await call.hangUp(undefined, beforeOtherTurns);
        marker = call.marker;
      },
      linesIn,
    );
    try {
      // A small model condenses the older turns in more than one step.
      const first = (await f.send()).filter(isSummaryRequest);
      expect(linesIn(first.join())).toEqual(callLines);
      const [summary] = await f.stored();
      expect(linesIn(summary!.payload)).toEqual(callLines);
      expect(summary!.covers).toContain(`${marker}#1`);

      await f.closeNow();
      const rows = await storedRows(f.db);
      const shown = await shownAnswers(f);
      const bodies = await f.send();
      const open = callLines.slice(0, 2 * exchange - 1);
      expect(bodies.join()).not.toContain(summary!.payload);
      // Also the request that writes the new summary holds only open lines.
      for (const body of bodies)
        expect(open).toEqual(expect.arrayContaining(linesIn(body)));
      expect(linesIn(bodies.join())).toEqual(open);
      expect(bodies.at(-1)).toMatch(/priorDialogueOmitted\\*":true/u);
      for (const { row, covers } of await f.stored()) {
        expect(row).not.toContain(summary!.payload);
        expect(open).toEqual(expect.arrayContaining(linesIn(row)));
        expect(covers).not.toContain(`${marker}#1`);
      }
      expect(await storedRows(f.db)).toBe(rows);
      expect(await shownAnswers(f)).toEqual(shown);
    } finally {
      f.end();
    }
  },
);
