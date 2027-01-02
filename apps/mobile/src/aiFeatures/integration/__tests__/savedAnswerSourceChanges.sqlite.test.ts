import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import {
  newestTurn,
  reopenedConversation,
} from '../testSupport/reopenedConversation';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { unrelatedChanges } from '../testSupport/unrelatedRecordChanges';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import {
  earlierResultViews,
  putMeasuredWorkout,
  recordViews,
  viewFixtures,
} from '../testSupport/viewAnswerRecords';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

type Conversation = Awaited<ReturnType<typeof viewConversation>>;
const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];

/** A reopened conversation first shows its newest ten answers. */
const halves = {
  'first sources': recordViews.slice(0, 7),
  'other sources': recordViews.slice(7),
};
/** Some views share a record, so each record is changed once. */
async function changeShownRecords(
  { changeView, database }: Conversation,
  how: 'delete' | 'edit',
  staged = true,
) {
  const changed = new Set<string>();
  for (const { view } of recordViews) {
    const { id } = viewFixtures[view]!.source!;
    if (changed.has(id)) continue;
    changed.add(id);
    // The app marks a record as deleted before its row goes.
    if (how === 'delete' && staged)
      await database.execute(
        'INSERT OR IGNORE INTO source_deletion_tombstones (source_id) VALUES (?)',
        [id],
      );
    await changeView(view, how);
  }
}
const cases: Record<
  string,
  readonly [
    change: (conversation: Conversation) => Promise<unknown>,
    shows?: 'changed' | 'missing',
  ]
> = {
  ...Object.fromEntries(
    Object.entries(unrelatedChanges).map(([name, change]) => [
      name,
      [({ records }: Conversation) => change(records)] as const,
    ]),
  ),
  'the shown records are edited': [
    conversation => changeShownRecords(conversation, 'edit'),
    'changed',
  ],
  'the shown records are deleted': [
    conversation => changeShownRecords(conversation, 'delete'),
    'missing',
  ],
};

test.each(
  pairRows(
    Object.keys(cases).flatMap(name =>
      (['first sources', 'other sources'] as const).map(
        half => [half, name] as const,
      ),
    ),
    kinds,
  ).map(([row, kind]) => [...row, kind] as const),
)(
  'the %s of saved answers after a restart when %s: %s',
  async (half, name, kind) => {
    const conversation = await viewConversation(kind);
    try {
      // Each half changes the records of both.
      await putMeasuredWorkout(conversation.records);
      const first = await conversation.launch();
      const saved = [];
      for (const step of halves[half]) {
        await first.askView(step);
        const [cited] = first.shown().at(-1)!.citations!;
        saved.push({
          view: step.view,
          opened: await first.press(cited!),
          turn: newestTurn(first),
        });
      }
      const { app, press } = await reopenedConversation(
        conversation,
        first,
        saved.map(({ turn }) => turn),
      );
      const [change, shows] = cases[name]!;
      await change(conversation);
      for (const { view, turn, opened } of saved)
        expect({ view, opened: await press(turn) }).toEqual({
          view,
          opened: shows ?? opened,
        });
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
  60_000,
);

/** Every shipped record view retains its original citation, even when the
 * edit or deletion took place before the later archive owner was launched. */
test.each(
  (['first sources', 'other sources'] as const).flatMap(half =>
    (['edit', 'delete'] as const).flatMap(how =>
      kinds.map(kind => [half, how, kind] as const),
    ),
  ),
)(
  'the %s of saved answers are still linked when %s precedes reopening: %s',
  async (half, how, kind) => {
    const conversation = await viewConversation(kind);
    try {
      await putMeasuredWorkout(conversation.records);
      const first = await conversation.launch();
      const saved = [];
      for (const step of halves[half]) {
        await first.askView(step);
        saved.push({ view: step.view, turn: newestTurn(first) });
      }
      await changeShownRecords(conversation, how, false);
      const { app, answer, press } = await reopenedConversation(
        conversation,
        first,
        saved.map(({ turn }) => turn),
      );
      for (const { view, turn } of saved) {
        expect(answer(turn)?.savedCitations).toHaveLength(1);
        expect({ view, opened: await press(turn) }).toEqual({
          view,
          opened: how === 'edit' ? 'changed' : 'missing',
        });
      }
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
  60_000,
);

test.each(
  pairRows(
    Object.entries(earlierResultViews).flatMap(([view, { tool }]) =>
      (['edit', 'delete'] as const).map(how => [view, how, tool] as const),
    ),
    kinds,
  ).map(([[view, how, tool], kind]) => [view, how, kind, tool] as const),
)(
  'an earlier AI result opens after a restart as the answer used it, and is missing once deleted: %s, %s, %s',
  async (view, how, kind, tool) => {
    const conversation = await viewConversation(kind, { earlierResults: true });
    try {
      const first = await conversation.launch();
      await first.askView({ tool, view });
      const before = await first.press(first.shown().at(-1)!.citations![0]!);
      const turn = newestTurn(first);
      const { app, press } = await reopenedConversation(conversation, first, [
        turn,
      ]);
      await conversation.changeView(view, how);
      expect(await press(turn)).toBe(how === 'edit' ? before : 'missing');
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
