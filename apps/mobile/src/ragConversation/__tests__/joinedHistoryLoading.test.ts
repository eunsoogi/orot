import type { DisplayMessage } from '../conversationDisplayMessage';
import type { ConversationHistoryReaderOwner } from '../conversationHistoryPage';
import type { ConversationSession } from '../conversationSessionTypes';
import {
  prependJoinedHistory,
  type JoinedHistoryEntry,
  type JoinedHistoryPage,
} from '../joinedHistoryDisplay';
import { joinedHistoryTranscript } from '../joinedHistoryTranscript';
import { createOwnedSavedHistoryDisplay } from '../loadOwnedSavedHistoryDisplay';

const turn = (
  id: string,
  owner: string,
  extra: Partial<JoinedHistoryEntry> = {},
  version = 0,
) =>
  ({
    kind: 'turn',
    conversation: { id: owner, version },
    earlier: owner !== 'current',
    row: {
      kind: 'answer',
      id,
      createdAt: '2026-11-14T00:00:00.000Z',
      question: `Question ${id}`,
      answer: `Answer ${id}`,
    },
    ...extra,
  }) as JoinedHistoryEntry;
const begins = { begins: 'session' } as Partial<JoinedHistoryEntry>;
const cursor = {} as NonNullable<JoinedHistoryPage['nextCursor']>;
const live = [
  { id: 1, role: 'user', content: 'Live question' },
  { id: 2, role: 'assistant', content: 'Live answer' },
] as DisplayMessage[];
let id = 0;
const drawn = (entries: JoinedHistoryEntry[], messages = live) =>
  joinedHistoryTranscript(
    prependJoinedHistory(entries, [], () => --id),
    messages,
  ).flatMap(message =>
    message.timelineMark
      ? [
          message.timelineMark.kind === 'session-start' &&
          !message.timelineMark.words
            ? 'plain-start'
            : message.timelineMark.kind,
        ]
      : message.role === 'assistant'
        ? [message.content]
        : [],
  );

test('the divider is above the first live turns of a conversation that stored nothing yet', () => {
  const earlier = [turn('a', 'first'), turn('b', 'second', begins)];
  expect(drawn(earlier)).toEqual([
    'Answer a',
    'session-start',
    'Answer b',
    'session-start',
    'Live answer',
  ]);
  // Without a new turn there is nothing to divide from.
  expect(drawn(earlier, [])).toEqual(['Answer a', 'session-start', 'Answer b']);
  expect(drawn([...earlier, turn('c', 'current', begins)])).toEqual([
    'Answer a',
    'session-start',
    'Answer b',
    'session-start',
    'Answer c',
    'Live answer',
  ]);
  // The current conversation began with a row that cannot be read.
  expect(
    drawn([...earlier, { kind: 'unreadable', begins: 'session' }]),
  ).toEqual([
    'Answer a',
    'session-start',
    'Answer b',
    'session-start',
    'unreadable',
    'Live answer',
  ]);
  // The same conversation, after the app started again.
  const past = { pastSession: true } as Partial<JoinedHistoryEntry>;
  expect(drawn([turn('c', 'current', past)])).toEqual([
    'Answer c',
    'session-start',
    'Live answer',
  ]);
  expect(
    drawn([turn('c', 'current', past), turn('d', 'current', begins)]),
  ).toEqual(['Answer c', 'session-start', 'Answer d', 'Live answer']);
  // Only the change of conversation is known from before starts were recorded.
  expect(
    drawn([
      turn('a', 'first'),
      turn('c', 'current', { begins: 'conversation' } as typeof begins),
    ]),
  ).toEqual(['Answer a', 'plain-start', 'Answer c', 'Live answer']);
  expect(drawn([])).toEqual(['Live answer']);
});

function loader(pages: JoinedHistoryPage[]) {
  let session = { id: 7 } as ConversationSession;
  const single = jest.fn(async () => ({
    rows: [turn('own', 'current')].map(
      entry => (entry as Extract<typeof entry, { kind: 'turn' }>).row,
    ),
    nextCursor: null,
  }));
  const readJoined = jest.fn(async () => pages.shift()!);
  const owner = { durableId: 'current' } as ConversationHistoryReaderOwner;
  const display = createOwnedSavedHistoryDisplay({
    readPresentation: single as never,
    readJoined,
    presentationLease: () => ({ id: 'current', version: 0 }),
    find: () => session,
    update: (_, change) => {
      session = { ...session, ...change };
    },
  })!;
  return {
    single,
    readJoined,
    owner,
    session: () => session,
    load: () =>
      display.load(7, owner, new AbortController().signal, () => true),
  };
}
const answers = (session: ConversationSession) =>
  session.joinedHistory?.map(({ entry }) =>
    entry.kind === 'turn' ? entry.row.id : entry.kind,
  );

test('one load reads one page, and the next load continues above it', async () => {
  const f = loader([
    {
      entries: [turn('b', 'earlier'), turn('c', 'current', begins)],
      nextCursor: cursor,
      currentId: 'current',
    },
    { entries: [turn('a', 'earlier')], nextCursor: null, currentId: 'current' },
  ]);
  await f.load();
  expect(f.readJoined).toHaveBeenCalledTimes(1);
  expect(answers(f.session())).toEqual(['b', 'c']);
  expect(f.session().historyHasMore).toBe(true);
  // Only the rows of the current conversation take part in its own actions.
  expect(f.session().savedHistoryDisplay?.map(item => item.row.id)).toEqual([
    'c',
  ]);
  const shown = f.session().joinedHistory!;
  await f.load();
  expect(f.readJoined).toHaveBeenLastCalledWith(
    expect.any(AbortSignal),
    cursor,
    'current',
  );
  expect(answers(f.session())).toEqual(['a', 'b', 'c']);
  // A mounted row keeps its identity when an older page is put above it.
  expect(f.session().joinedHistory!.slice(1)).toEqual(shown);
  expect(f.session().historyHasMore).toBe(false);
  expect(f.single).not.toHaveBeenCalled();
});

test('a conversation that is not the current one is read on its own', async () => {
  const f = loader([{ entries: [], nextCursor: null, currentId: 'other' }]);
  await f.load();
  expect(f.session().joinedHistory).toBeUndefined();
  expect(f.session().savedHistoryDisplay?.map(item => item.row.id)).toEqual([
    'own',
  ]);
});

test('a hidden or deleted conversation leaves with its rows and the rest stays', async () => {
  const watched: Parameters<NonNullable<JoinedHistoryPage['watch']>>[] = [];
  const f = loader([
    {
      entries: [
        turn('a', 'first'),
        turn('b', 'second', begins),
        turn('c', 'current', begins),
      ],
      nextCursor: null,
      currentId: 'current',
      watch: (...args) => watched.push(args),
    },
  ]);
  await f.load();
  // The current conversation is not watched here: its own actions remove it.
  expect(watched[0]![0].map(item => item.id)).toEqual(['first', 'second']);
  watched[0]![2](new Set(['first']));
  expect(answers(f.session())).toEqual(['b', 'c']);
  expect(watched[0]![1].aborted).toBe(true);
  expect(watched[1]![0].map(item => item.id)).toEqual(['second']);
  // A late report of the ended watch changes nothing.
  watched[0]![2](new Set(['second']));
  expect(answers(f.session())).toEqual(['b', 'c']);
});

test.each([
  ['the conversation changed', turn('x', 'current', {}, 1), 'current'],
  ['another conversation became current', turn('x', 'earlier'), 'other'],
])(
  'an older page is refused and the shown rows stay when %s',
  async (_, entry, currentId) => {
    const f = loader([
      {
        entries: [turn('c', 'current')],
        nextCursor: cursor,
        currentId: 'current',
      },
      { entries: [entry], nextCursor: null, currentId },
    ]);
    await f.load();
    await expect(f.load()).rejects.toThrow('changed during restoration');
    expect(answers(f.session())).toEqual(['c']);
    expect(f.single).not.toHaveBeenCalled();
  },
);
