import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import type { EvidenceReference } from '@orot/agent-runtime';
import {
  deletionMarkTables,
  markDeleted,
  type DeletionMarkTable,
} from '../testSupport/deletionMarks';
import {
  newestTurn,
  reopenedConversation,
} from '../testSupport/reopenedConversation';
import { saveQuestionOnAnswer } from '../testSupport/savedQuestionOnAnswer';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import {
  earlierResultViews,
  recordViews,
  viewFixtures,
} from '../testSupport/viewAnswerRecords';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];
const eachMark = pairRows(deletionMarkTables, kinds);
/** A reopened conversation first shows its newest ten answers. */
const halves = {
  'first sources': recordViews.slice(0, 7),
  'other sources': recordViews.slice(7),
};

/** The same answers in the app that gave them and in the one opened later,
 * and what a press on each of their first sources shows in both. */
async function savedAnswers(
  conversation: Awaited<ReturnType<typeof viewConversation>>,
  steps: readonly { readonly tool: string; readonly view: string }[],
) {
  const first = await conversation.launch();
  const saved: { view: string; cited: EvidenceReference; turn: string }[] = [];
  for (const step of steps) {
    await first.askView(step);
    const [cited] = first.shown().at(-1)!.citations!;
    saved.push({
      view: step.view,
      cited: cited as EvidenceReference,
      turn: newestTurn(first),
    });
  }
  const { app, press } = await reopenedConversation(
    conversation,
    first,
    saved.map(({ turn }) => turn),
  );
  return {
    first,
    saved,
    press,
    async pressAll() {
      const shown = [];
      for (const { view, cited, turn } of saved)
        shown.push({
          view,
          before: await first.press(cited),
          after: await press(turn),
        });
      return shown;
    },
    close: () => app.store.dispose(),
  };
}

const markViews = (
  { database }: Awaited<ReturnType<typeof viewConversation>>,
  table: DeletionMarkTable,
  typed?: 'its own kind' | 'another kind',
) =>
  Promise.all(
    [
      ...new Map(
        recordViews.map(({ view }) => {
          const { id, appointment } = viewFixtures[view]!.source!;
          return [id, appointment ? 'appointment' : 'health_observation'];
        }),
      ),
    ].map(([id, kind]) =>
      markDeleted(
        database,
        table,
        id!,
        typed &&
          (typed === 'another kind'
            ? 'symptom_entry'
            : (kind as 'appointment' | 'health_observation')),
      ),
    ),
  );

test.each(
  pairRows(
    deletionMarkTables.flatMap(table =>
      (['first sources', 'other sources'] as const).flatMap(half =>
        (['any kind', 'one kind'] as const).map(
          mark => [half, mark, table] as const,
        ),
      ),
    ),
    kinds,
  ).map(([row, kind]) => [...row, kind] as const),
)(
  'the %s of an answer are missing before and after a restart once marked as deleted, while their rows are still there: %s, %s, %s',
  async (half, mark, table, kind) => {
    const conversation = await viewConversation(kind);
    try {
      const answers = await savedAnswers(conversation, halves[half]);
      const opened = await answers.pressAll();
      for (const { before, after } of opened) {
        expect(before).toContain('"sourceKind":"personal_record"');
        expect(after).toBe(before);
      }
      if (mark === 'one kind') {
        // A record of another kind can have the same ID.
        await markViews(conversation, table, 'another kind');
        expect(await answers.pressAll()).toEqual(opened);
        await markViews(conversation, table, 'its own kind');
      } else await markViews(conversation, table);
      expect(await answers.pressAll()).toEqual(
        halves[half].map(({ view }) => ({
          view,
          before: 'missing',
          after: 'missing',
        })),
      );
      const { rows } = await conversation.database.execute(
        "SELECT (SELECT count(*) FROM health_observations WHERE id = 'steps-1') + (SELECT count(*) FROM appointments WHERE id = 'visit-1') AS kept",
      );
      expect(rows).toEqual([{ kept: 2 }]);
      answers.close();
    } finally {
      await conversation.close();
    }
  },
  60_000,
);

test.each(eachMark)(
  'any other record of an answer shows nothing before and after a restart once marked as deleted: %s, %s',
  async (table, kind) => {
    const conversation = await viewConversation(kind);
    try {
      const answers = await savedAnswers(conversation, [
        { tool: 'local-personal-records', view: 'health_overview' },
      ]);
      const [{ cited, turn }] = answers.saved as [
        (typeof answers.saved)[number],
      ];
      expect(await answers.first.press(cited)).toContain('"id":"mass-1"');
      await markDeleted(conversation.database, table, 'mass-1');
      expect(await answers.first.press(cited)).toBe('missing');
      // The original chip stays, but the legacy raw marker cannot identify
      // which stored record was removed. The archive must not read it.
      expect(await answers.press(turn)).toBe('unavailable');
      answers.close();
    } finally {
      await conversation.close();
    }
  },
);

test.each(
  pairRows(
    deletionMarkTables.flatMap(table =>
      Object.entries(earlierResultViews).map(
        ([view, { tool }]) => [view, table, tool] as const,
      ),
    ),
    kinds,
  ).map(([[view, table, tool], kind]) => [view, table, kind, tool] as const),
)(
  'an earlier AI result shows nothing before and after a restart once marked as removed: %s, %s, %s',
  async (view, table, kind, tool) => {
    const conversation = await viewConversation(kind, { earlierResults: true });
    try {
      const answers = await savedAnswers(conversation, [{ tool, view }]);
      const [{ cited, turn }] = answers.saved as [
        (typeof answers.saved)[number],
      ];
      const { evidenceId } = answers.first.registry.resolve(cited)!;
      const daily = view === 'overview_daily_report';
      await markDeleted(
        conversation.database,
        table,
        `generated-artifact:${daily ? 'generated_summary' : 'generated_conversation'}:${evidenceId}`,
      );
      expect(await answers.first.press(cited)).toBe('missing');
      const after = answers.press(turn);
      if (daily && table === 'agent_memory_removed_sources')
        expect(await after).toBe('missing');
      // The answer built on a removed result is out of view itself.
      else await expect(after).rejects.toThrow('The link did not open.');
      answers.close();
    } finally {
      await conversation.close();
    }
  },
);

test.each(kinds)(
  'an earlier AI result that a saved visit question uses still opens before and after a restart once only its source was edited: %s',
  async kind => {
    const view = 'prepared_visit_questions';
    const conversation = await viewConversation(kind, { earlierResults: true });
    const { database, records } = conversation;
    try {
      const answers = await savedAnswers(conversation, [
        { tool: earlierResultViews[view].tool, view },
      ]);
      const [{ cited }] = answers.saved as [(typeof answers.saved)[number]];
      const { evidenceId } = answers.first.registry.resolve(cited)!;
      await saveQuestionOnAnswer(records, evidenceId);
      const opened = await answers.pressAll();
      expect(opened[0]!.before).toContain('"sourceKind":"generated_artifact"');
      await conversation.changeView(view, 'edit');
      // The edit stops the memory of the answer. Nothing was deleted.
      const { rows } = await database.execute(
        `SELECT (SELECT count(*) FROM agent_memory_removed_sources WHERE source_id = ?1) AS memory,
           (SELECT count(*) FROM source_deletion_tombstones WHERE source_id = ?1) AS deleted`,
        ['generated-artifact:generated_conversation:' + evidenceId],
      );
      expect(rows).toEqual([{ memory: 1, deleted: 0 }]);
      expect(await answers.pressAll()).toEqual(opened);
      answers.close();
    } finally {
      await conversation.close();
    }
  },
);
