import '../../../test-support/mocks/localAndMemoryStorage';
import '../testSupport/mockSelectedProvider';
import '../testSupport/mockReviewPermission';
import '../../../test-support/mocks/conversationExecution';
import { rowsOf } from '../../../test-support/rowsOf';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindTranscriptCorrectionVisibility } from '../../storage/transcriptCorrectionVisibility';
import { fixture, recordingId } from '../testSupport/longReviewHarness';
import {
  expectStatus,
  lanes,
  lengths,
  openReviewPanel,
  requestFails,
  unreadable,
  wrongQuote,
} from '../testSupport/reviewPanelStart';

type Panel = Awaited<ReturnType<typeof openReviewPanel>>;
async function reopenWithoutSending(panel: Panel) {
  const sent = panel.sends();
  await panel.reopen();
  expect(panel.sends()).toBe(sent);
}
/** A real correction, as the transcript editor saves it. */
async function correctTranscript(panel: Panel) {
  const { transcripts } = bindTranscriptCorrectionVisibility(
    panel.repository,
    agentMemoryDatabaseFacade(await openLocalAgentMemoryDatabase()),
  );
  const { id, recordedAt } = panel.final;
  await transcripts.correct(id, 'Corrected synthetic line.', recordedAt);
  const rows = await transcripts.listForRecording(recordingId);
  expect(rows.some(({ revision }) => revision === 2)).toBe(true);
}

const corrected = lengths.flatMap(count => [
  [count, 'a usable answer', undefined] as const,
  [count, 'a failed request', requestFails] as const,
  [count, 'an unreadable answer', unreadable] as const,
]);

describe.each(lanes)('opening a recording again with %s', lane => {
  test.each(
    rowsOf(lanes, lane, [
      ['a failed request', requestFails],
      ['an unreadable answer', unreadable],
    ] as const),
  )('a short one names %s again', async (_, reply) => {
    const panel = await openReviewPanel(lane, 8);
    try {
      panel.answerWith(reply);
      await panel.press('start');
      await reopenWithoutSending(panel);
      expectStatus('request-failed');
      expect(await fixture.rows()).toEqual([]);
    } finally {
      await panel.close();
    }
  });

  test('an attempt stored before the named error keeps the general text', async () => {
    const panel = await openReviewPanel(lane, 8);
    try {
      panel.answerWith(requestFails);
      await panel.press('start');
      // Earlier versions stored the same row with the plain error name.
      const { rowsAffected } = await fixture
        .database()
        .execute(
          "UPDATE langgraph_checkpoint_writes SET value = CASE typeof(value) WHEN 'blob' THEN CAST(replace(CAST(value AS TEXT), 'EncounterRequestFailed', 'Error') AS BLOB) ELSE replace(value, 'EncounterRequestFailed', 'Error') END WHERE channel = '__error__' AND instr(CAST(value AS TEXT), 'EncounterRequestFailed') > 0",
        );
      expect(rowsAffected).toBe(1);
      await reopenWithoutSending(panel);
      expectStatus('unavailable');
    } finally {
      await panel.close();
    }
  });

  test('a long one stores nothing and opens as before', async () => {
    const panel = await openReviewPanel(lane, 9);
    try {
      panel.answerWith(requestFails);
      await panel.press('start');
      expectStatus('request-failed');
      await reopenWithoutSending(panel);
      expectStatus('idle');
    } finally {
      await panel.close();
    }
  });

  // Every lane opens both lengths: each reads its saved review in its own way.
  test.each([
    [8, 'unavailable'],
    [9, 'saved'],
  ] as const)(
    'an earlier saved review keeps its reopened state (%i segments)',
    async (count, reopened) => {
      const panel = await openReviewPanel(lane, count);
      try {
        await panel.press('start');
        await panel.press('save');
        expectStatus('saved');
        const saved = await fixture.rows();
        panel.answerWith(requestFails);
        await panel.press('start');
        expectStatus('request-failed');
        await reopenWithoutSending(panel);
        expectStatus(reopened);
        expect(await fixture.rows()).toEqual(saved);
      } finally {
        await panel.close();
      }
    },
  );

  test.each(rowsOf(lanes, lane, lengths))(
    'candidates that do not match the transcript keep their text (%i segments)',
    async count => {
      const panel = await openReviewPanel(lane, count);
      try {
        panel.answerWith(wrongQuote);
        await panel.press('start');
        expectStatus('invalid-candidates');
        await reopenWithoutSending(panel);
        expectStatus(count === 8 ? 'unavailable' : 'idle');
      } finally {
        await panel.close();
      }
    },
  );

  describe('a corrected transcript', () => {
    test.each(rowsOf(lanes, lane, corrected))(
      '%i segments: a transcript corrected during %s keeps the general text',
      async (count, _, reply) => {
        const panel = await openReviewPanel(lane, count);
        try {
          panel.answerWith(async (_call, normal) => {
            const answer = await (reply ?? normal)();
            await correctTranscript(panel);
            return answer;
          });
          await panel.press('start');
          expectStatus('unavailable');
          await reopenWithoutSending(panel);
          expectStatus(count === 8 ? 'unavailable' : 'idle');
          expect(await fixture.rows()).toEqual([]);
        } finally {
          await panel.close();
        }
      },
    );
  });
});
