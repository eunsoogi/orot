import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { suspendScreenReads } from '../../../storage/committedScreenRead';
import { createNativeProtectedDataWitness } from '../../../storage/nativeProtectedData';
import * as answerReads from '../../../storage/overviewAnswerReads';
import { scope } from '../conversationBackgroundProvider';
import { storedRows } from '../testSupport/savedFileConversationFixture';
import {
  fileTurnModels,
  type FileTurnModel,
} from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import { recordViews } from '../testSupport/viewAnswerRecords';

jest.setTimeout(30_000);
afterEach(() => jest.restoreAllMocks());

type Step = (typeof recordViews)[number];
type Conversation = Awaited<ReturnType<typeof viewConversation>>;
type Change = (
  turn: Conversation & {
    app: Awaited<ReturnType<Conversation['launch']>>;
    lock(): Promise<void>;
    suspend(): Promise<void>;
  },
) => Promise<unknown>;

/** These two views read the main database, not the At a Glance reader. */
const elsewhere = ['next_appointment', 'workout_heart_rate'];
const steps = recordViews.filter(({ view }) => !elsewhere.includes(view));
const daily = steps.find(({ view }) => view === 'overview_steps')!;

/** Every run draws new IDs, which its stored digests contain and by which
 * some tables are ordered. */
const withoutRunIds = (value: unknown) =>
  JSON.stringify(value).replace(
    /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{32,}|ai-feature-\d+-\d+|(?<=contextIdentity[\\":]+)[0-9a-f]+/gu,
    '#',
  );
/** `storedRows` writes bytes, such as a run's checkpoint, as numbered fields. */
const readable = (_key: string, value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value) && '0' in value
    ? new TextDecoder().decode(new Uint8Array(Object.values(value as object)))
    : value;
const storedContent = async ({ database }: Conversation) =>
  (JSON.parse(await storedRows(database), readable) as unknown[][]).map(table =>
    table.map(withoutRunIds).sort(),
  );

/** One question answered from a view. `apart` gives every read a connection of
 * its own, which is how the app read before answers shared one. */
async function answer(
  kind: FileTurnModel,
  step: Step,
  {
    apart = false,
    during,
  }: {
    apart?: boolean;
    during?: Change;
  } = {},
) {
  const begin = jest.spyOn(answerReads, 'beginOverviewAnswerReads');
  if (apart) begin.mockReturnValue(() => {});
  const conversation = await viewConversation(kind);
  const losses = new Set<() => void>();
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    ...createNativeProtectedDataWitness()!,
    subscribeToLoss(onLoss) {
      losses.add(onLoss);
      return () => losses.delete(onLoss);
    },
  });
  /** Connections still open right after a change that has to close them. */
  let left = 0;
  const lock = async () => {
    conversation.device.lock();
    for (const lose of [...losses]) lose();
    await new Promise<void>(resolve => setImmediate(resolve));
    left = conversation.glance.opened - conversation.glance.closed;
    conversation.device.unlock();
  };
  const suspend = () =>
    suspendScreenReads(async () => {
      left = conversation.glance.opened - conversation.glance.closed;
    });
  try {
    const app = await conversation.launch();
    if (during)
      conversation.runAt('model answers', () =>
        during({ ...conversation, app, lock, suspend }),
      );
    const { read, requests } = await app.askView(step);
    expect(read).toBe(true);
    const result = {
      error: app.session().error,
      shown: withoutRunIds(app.shown()),
      requests: requests.map(withoutRunIds),
      stored: await storedContent(conversation),
      sentAfterChange: conversation.sentAfterChange(),
      reads: conversation.glance.reads,
    };
    const { opened, closed } = conversation.glance;
    // The next answer has a connection of its own.
    await app.askView();
    await app.askView(step);
    const later = conversation.glance;
    app.store.dispose();
    return {
      result,
      opened,
      closed,
      left,
      later: {
        opened: later.opened - opened,
        open: later.opened - later.closed,
      },
    };
  } finally {
    await conversation.close();
    begin.mockRestore();
  }
}

// Every model answers from the daily steps; the other views take turns.
test.each(
  steps.flatMap((step, index) =>
    fileTurnModels
      .filter((_, model) => step === daily || index % 3 === model)
      .map(kind => [step.view, kind, step] as const),
  ),
)(
  'an answer from %s opens one connection and changes nothing else: %s',
  async (_view, kind, step) => {
    const apart = await answer(kind, step, { apart: true });
    const shared = await answer(kind, step);
    expect(apart.result.error).toBe('');
    expect(apart.result.reads).toBeGreaterThan(1);
    expect(apart.opened).toBe(apart.result.reads);
    // The same number of checks, screen, stored rows and model requests.
    expect(shared.result).toEqual(apart.result);
    expect(shared).toMatchObject({
      opened: 1,
      closed: 1,
      later: { opened: 1, open: 0 },
    });
  },
);

test('the views of one answer share its connection until the turn ends', async () => {
  const conversation = await viewConversation('on-device');
  try {
    const { data, store } = await conversation.launch();
    // A new question and one that goes on after a restart both run in a scope.
    const turn = scope();
    const { signal } = turn.controller;
    const active = () => true;
    const sources = await Promise.all([
      data.readOverviewStepSource!(signal, active),
      data.readOverviewStepChangeSource!(signal, active),
      data.readOverviewBodyMassSource!(signal, active),
      data.readOverviewSleepEpisodeSource!(signal, active),
      data.readOverviewWorkoutDurationSource!(signal, active),
      data.readOverviewHeartRateSource!(signal, active),
    ]);
    // The model run has its own signal; the connection belongs to the turn.
    const check = () =>
      Promise.all(
        sources.map(source => source!.revalidate(new AbortController().signal)),
      );
    expect(await check()).toEqual(sources.map(() => true));
    expect(conversation.glance).toEqual({ opened: 1, closed: 0, reads: 12 });
    turn.dispose();
    // A press on a source after the answer reads through its own connection.
    expect(await check()).toEqual(sources.map(() => true));
    expect(conversation.glance).toEqual({ opened: 7, closed: 7, reads: 18 });
    store.dispose();
  } finally {
    await conversation.close();
  }
});

const changes: Record<string, Change> = {
  'the record is deleted': turn => turn.changeView(daily.view, 'delete'),
  'the record is edited': turn => turn.changeView(daily.view, 'edit'),
  'the person stops it': async ({ app: { store } }) =>
    store.cancel(store.getSnapshot().activeId),
  'the device locks and unlocks': turn => turn.lock(),
  'the person leaves and returns': async ({ device }) => {
    device.leave();
    device.comeBack();
  },
  'data is cleared, restored or backed up': turn => turn.suspend(),
};
test.each(
  fileTurnModels.flatMap(kind =>
    Object.entries(changes).map(([name, run]) => [name, kind, run] as const),
  ),
)(
  'an answer ends as before, with its connection closed, when %s: %s',
  async (name, kind, during) => {
    const apart = await answer(kind, daily, { apart: true, during });
    const shared = await answer(kind, daily, { during });
    expect(shared.result).toEqual(apart.result);
    // Work that needs the file alone ends the connection; the checks after it
    // are still made, through one new connection.
    expect(shared.opened).toBe(name.startsWith('data') ? 2 : 1);
    expect(shared).toMatchObject({
      closed: shared.opened,
      left: 0,
      later: { open: 0 },
    });
  },
);
