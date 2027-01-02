import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { storedRows } from '../testSupport/savedFileConversationFixture';
import {
  fileTurnModels,
  type FileTurnModel,
} from '../testSupport/selectedFileTurnModels';
import {
  viewConversation,
  type ChangePoint,
} from '../testSupport/viewAnswerFixture';
import { viewAnswer } from '../testSupport/viewAnswerReplies';
import { viewClock } from '../testSupport/viewAnswerRecords';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

const view = 'workout_heart_rate';
const step = { tool: 'local-health-context', view };
const later = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const start = async (kind: FileTurnModel) => {
  const conversation = await viewConversation(kind);
  const app = await conversation.launch();
  return {
    conversation,
    app,
    saved: async () => (await app.storage.listCompletionIdentities()).length,
    /** What the model received from the view. */
    received: (requests: readonly string[]) =>
      requests
        .join()
        .match(
          /overview_workout_heart_rate: \{[^}]*?\\*"mean\\*":\\*"(\d+) 회\/분\\*"/,
        )?.[1],
  };
};
type Conversation = Awaited<ReturnType<typeof start>>['conversation'];
/** A sample inside the workout, as Apple Health has it and as the app stored it. */
const sample = { id: 'sample-in-workout', amount: 130 };
async function putSample({ records }: Conversation, amount = sample.amount) {
  const row = (await records.get('health_observation', 'heart-1'))!;
  const at = new Date(viewClock.getTime() - 3_590_000).toISOString();
  await records.put('health_observation', {
    ...row,
    id: sample.id,
    effectiveAt: at,
    value: { kind: 'quantity', amount, unit: 'count/min' },
  });
}
const samplesNow = ({ device }: Conversation, mean: number, revision: string) =>
  Object.assign(device.samples, { mean, revision });

/** The value that a read after the change returns; none without the workout. */
const changes: Record<
  string,
  { mean?: string; run: (conversation: Conversation) => Promise<unknown> }
> = {
  'the workout is edited': {
    mean: '120',
    run: conversation => conversation.changeView(view, 'edit'),
  },
  'the workout is deleted': {
    run: conversation => conversation.changeView(view, 'delete'),
  },
  'a sample is added': {
    mean: '125',
    async run(conversation) {
      samplesNow(conversation, 125, '1');
      await putSample(conversation, 150);
    },
  },
  'a sample is edited': {
    mean: '118',
    async run(conversation) {
      samplesNow(conversation, 118, '2');
      await putSample(conversation, 110);
    },
  },
  'a sample is deleted': {
    mean: '115',
    async run(conversation) {
      samplesNow(conversation, 115, '3');
      await conversation.records.delete('health_observation', sample.id);
    },
  },
};
const cases = pairRows(Object.keys(changes), fileTurnModels);

// The turn stores its own progress while the app's source reads. No order is
// forced: either side can be the slow one.
test.each(
  pairRows(['nothing', 'Apple Health', 'the read'] as const, fileTurnModels),
)(
  'an answer is given, saved and opens when %s is slow: %s',
  async (slow, kind) => {
    const { conversation, app, saved, received } = await start(kind);
    const { device } = conversation;
    try {
      if (slow === 'Apple Health') device.samples.beforeReply = () => later(50);
      if (slow === 'the read') {
        const read = app.data.readOverviewWorkoutHeartRateSource!;
        const slowRead: typeof read = async (...args) => {
          await later(150);
          return read(...args);
        };
        Object.assign(app.data, {
          readOverviewWorkoutHeartRateSource: slowRead,
        });
      }
      const before = await saved();
      const { requests } = await app.askView(step);
      expect(received(requests)).toBe('120');
      expect(app.session().error).toBe('');
      expect(await saved()).toBe(before + 1);
      const [cited] = app.shown().at(-1)!.citations!;
      const opened = await app.press(cited!);
      expect(opened).toContain('workout_duration');
      device.leave();
      device.comeBack();
      expect(await app.press(cited!)).toBe(opened);
      device.lock();
      device.unlock();
      expect(await app.press(cited!)).toBe(opened);
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

test.each(cases)(
  'the answer holds only values from after the change when %s during the read: %s',
  async (name, kind) => {
    const { mean, run } = changes[name]!;
    const { conversation, app, received } = await start(kind);
    try {
      await putSample(conversation);
      conversation.device.samples.beforeReply = async query => {
        if (query === 1) await run(conversation);
      };
      const { requests } = await app.askView(step);
      expect(received(requests)).toBe(mean);
      expect(app.session().error).toBe('');
      const cited = app.shown().at(-1)!.citations ?? [];
      expect(cited).toHaveLength(mean ? 1 : 0);
      if (name === 'the workout is edited')
        expect(await app.press(cited[0]!)).toContain('73.4');
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

const points: readonly ChangePoint[] = [
  'next request',
  'model answers',
  'save',
  'write',
];
test.each(cases)(
  'nothing is saved when %s after the read: %s',
  async (name, kind) => {
    for (const point of points) {
      // The transaction that saves compares the stored workout once more. It
      // cannot ask Apple Health; the check just before it does.
      if (point === 'write' && name.includes('sample')) continue;
      const { conversation, app } = await start(kind);
      try {
        await putSample(conversation);
        conversation.runAt(point, () => changes[name]!.run(conversation));
        await app.askView(step);
        expect({ point, sent: conversation.sentAfterChange() }).toEqual({
          point,
          sent: 0,
        });
        expect(app.session().error).not.toBe('');
        expect(await storedRows(conversation.database)).not.toContain(
          viewAnswer,
        );
        app.store.dispose();
      } finally {
        await conversation.close();
      }
    }
  },
  30_000,
);

const unrelated: Record<string, (c: Conversation) => Promise<unknown>> = {
  'another kind of record is written': ({ records }) =>
    records
      .get('health_observation', 'steps-1')
      .then(row =>
        records.put('health_observation', { ...row!, id: 'steps-added' }),
      ),
  'a row that is not a health record is written': ({ records }) =>
    saveOverviewMetricSelection(records, ['steps', 'heartRate']),
};
test.each(pairRows(Object.keys(unrelated), fileTurnModels))(
  'the read goes on when %s during it: %s',
  async (name, kind) => {
    const { conversation, app, saved, received } = await start(kind);
    try {
      const before = await saved();
      let written = 0;
      conversation.device.samples.beforeReply = async query => {
        // The read, and the one that repeats it.
        if (query > 2) return;
        await unrelated[name]!(conversation);
        written++;
      };
      const { requests } = await app.askView(step);
      expect(written).toBe(2);
      expect(received(requests)).toBe('120');
      expect(app.session().error).toBe('');
      expect(app.shown().at(-1)!.citations).toHaveLength(1);
      expect(await saved()).toBe(before + 1);
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
