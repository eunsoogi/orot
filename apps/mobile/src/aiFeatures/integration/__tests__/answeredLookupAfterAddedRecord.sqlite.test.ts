// First: it replaces native modules before anything loads them.
import {
  healthLookupApp,
  lookupQuestion,
} from '../testSupport/healthLookupApp';
import { act, screen } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { shiftedClock } from '../../../ragConversation/testSupport/appleConversationTurns/appleTurnBenchSupport';
import type { DisplayMessage } from '../../../ragConversation/conversationDisplayMessage';
import { installEarlierToolPeriodInserts } from '../../../storage/testSupport/earlierToolPeriodInserts';
import {
  selectableModels,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import {
  addWeight,
  importRestingHeartRate,
  lookupRecords,
} from '../testSupport/healthLookupRecords';
import {
  lookupAnswer,
  withoutRunNames,
} from '../testSupport/healthLookupScript';

const added = {
  'read by the lookup': lookupRecords.measurements.added,
  'not read by the lookup': importRestingHeartRate('first', 11, 60),
};

const minute = 60_000;
// Keep actual elapsed time, but start both independent runs in the same minute.
const comparisonMinute = () =>
  Math.floor(Date.now() / minute) * minute - minute;

type TimestampMetadata = {
  delivery: NonNullable<DisplayMessage['delivery']>;
  answerCreatedAt: string;
};
type RenderNode = {
  type: string;
  props: Record<string, unknown>;
  children: (RenderNode | string)[] | null;
};
type RenderTree = RenderNode | RenderNode[] | null;

function expectOriginalTimestampScreen(
  tree: RenderTree,
  original: TimestampMetadata,
) {
  const format = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const { submittedAt, acceptedAt, readAt } = original.delivery;
  const dates = [submittedAt, acceptedAt!, readAt!, original.answerCreatedAt];
  dates.forEach(date => expect(new Date(date).toISOString()).toBe(date));
  for (let i = 1; i < dates.length; i++)
    expect(Date.parse(dates[i]!)).toBeGreaterThanOrEqual(
      Date.parse(dates[i - 1]!),
    );
  const submitted = format.format(new Date(submittedAt));
  const observed = format.format(new Date(readAt!));
  const answer = format.format(new Date(original.answerCreatedAt));
  const read = t('conversationDelivery.read');
  const receiptText = `${submitted} ${read}${submitted === observed ? '' : ` ${observed}`}`;
  const receiptLabel = `${t('conversationDelivery.submitted')} ${submitted} ${read} ${observed}`;
  const visited: string[] = [];
  function visit(node: RenderNode | string): void {
    if (typeof node === 'string') return;
    const id = node.props.testID;
    if (
      id === 'conversation-message-receipt' ||
      id === 'conversation-answer-timestamp'
    ) {
      visited.push(id);
      const receipt = id === 'conversation-message-receipt';
      expect(node.props.accessibilityLabel).toBe(
        receipt ? receiptLabel : answer,
      );
      expect(node.children).toEqual([receipt ? receiptText : answer]);
    }
    node.children?.forEach(visit);
  }
  if (Array.isArray(tree)) tree.forEach(visit);
  else if (tree) visit(tree);
  expect(visited).toEqual([
    'conversation-message-receipt',
    'conversation-answer-timestamp',
  ]);
}

/** All that the person and the next request get from the answered turn. */
async function afterAddition(
  model: SelectableModel,
  add: keyof typeof added,
  erased: boolean,
  instant: number,
) {
  const restoreClock = shiftedClock(instant);
  try {
    const f = await healthLookupApp(model, { topic: 'measurements' });
    try {
      await addWeight('first')(f);
      const first = await f.launch();
      await first.ask(lookupQuestion);
      const stored = (
        await f.db.execute('SELECT result_json FROM conversation_artifacts')
      ).rows;
      expect(stored).toHaveLength(1);
      const original = JSON.parse(
        String(stored[0]!.result_json),
      ) as TimestampMetadata;
      expect(original.delivery?.submittedAt).toBeDefined();
      expect(original.delivery?.acceptedAt).toBeDefined();
      expect(original.delivery?.readAt).toBeDefined();
      expect(original.answerCreatedAt).toBeDefined();
      first.store.dispose();
      await f.restart();
      // The earlier build erased the saved call here.
      if (erased) await installEarlierToolPeriodInserts(f.db);
      await added[add](f);
      expect(await f.count('conversation_tool_periods')).toBe(erased ? 0 : 1);

      const app = await f.launch();
      const [session] = (
        await f.db.execute('SELECT session_id FROM conversation_requests')
      ).rows;
      const signal = new AbortController().signal;
      // The restored data now keeps the saved call itself, as it does when no
      // record is added. The screen below shows that nobody sees a difference.
      const restored = (
        await app.options.restoreSession!(String(session!.session_id), signal)
      ).map(turn => ({ ...turn, toolEvents: undefined }));
      expect(restored).toHaveLength(1);
      const listed = await app.options.listSessions!();
      const view = await f.show(app);
      const rows = app.store
        .getSnapshot()
        .sessions.flatMap(
          displaySession => displaySession.savedHistoryDisplay ?? [],
        )
        .map(item => item.row);
      expect(rows.filter(row => row.kind === 'answer')).toEqual([
        expect.objectContaining({
          delivery: original.delivery,
          answerCreatedAt: original.answerCreatedAt,
        }),
      ]);
      expect(screen.getByText(lookupAnswer, { exact: false })).toBeTruthy();
      const reopened = view.toJSON() as RenderTree;
      expectOriginalTimestampScreen(reopened, original);
      for (const timestamp of [
        original.delivery.submittedAt,
        original.delivery.readAt!,
        original.answerCreatedAt,
      ])
        expect(Math.floor(Date.parse(timestamp) / minute) * minute).toBe(
          instant,
        );
      const from = f.bodies.length;
      await act(() => app.ask('고마워요. 다음 질문이에요.'));
      const sent = f.sentSince(from);
      await view.unmount();
      app.store.dispose();
      return { restored, listed, reopened, sent, original };
    } finally {
      f.close();
    }
  } finally {
    restoreClock();
  }
}
const same = (value: unknown) => withoutRunNames(JSON.stringify(value));

test.each(
  selectableModels.flatMap(model =>
    (Object.keys(added) as (keyof typeof added)[]).map(
      add => [model, add] as const,
    ),
  ),
)(
  'an answer of %s stays as it was after a record %s',
  async (model, add) => {
    const instant = comparisonMinute();
    const before = await afterAddition(model, add, true, instant);
    expect(before.sent).toHaveLength(1);
    const now = await afterAddition(model, add, false, instant);
    for (const part of ['listed', 'reopened', 'sent', 'restored'] as const)
      expect(same(now[part])).toBe(same(before[part]));
  },
  60_000,
);

test('clock-owned presentation still rejects an incorrect timestamp or receipt order', async () => {
  const instant = comparisonMinute();
  const { original, reopened } = await afterAddition(
    'apple',
    'read by the lookup',
    false,
    instant,
  );
  const shifted = await afterAddition(
    'apple',
    'read by the lookup',
    false,
    instant + minute,
  );
  expect(same(shifted.reopened)).not.toBe(same(reopened));
  const wrongAnswer = new Date(
    Date.parse(original.answerCreatedAt) + minute,
  ).toISOString();
  expect(() =>
    expectOriginalTimestampScreen(reopened, {
      ...original,
      answerCreatedAt: wrongAnswer,
    }),
  ).toThrow();
  expect(() =>
    expectOriginalTimestampScreen(reopened, {
      ...original,
      delivery: {
        ...original.delivery,
        readAt: new Date(
          Date.parse(original.delivery.submittedAt) - minute,
        ).toISOString(),
      },
    }),
  ).toThrow();
}, 60_000);
