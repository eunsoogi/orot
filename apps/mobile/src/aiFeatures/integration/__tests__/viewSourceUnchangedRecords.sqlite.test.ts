import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { saveOverviewMetricSelection } from '../../../routes/overview/metricSelection';
import { syntheticObservation } from '../../../storage/testSupport/conversationToolLoadFixture';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import {
  recordViews,
  viewClock,
  viewFixtures,
} from '../testSupport/viewAnswerRecords';

afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];
type Records = Awaited<ReturnType<typeof viewConversation>>['records'];
const hour = 3_600_000;
/** None of these edits or deletes a record that an answer used. */
const changes: Record<string, (records: Records) => Promise<unknown>> = {
  'the cards of Overview are arranged again': records =>
    saveOverviewMetricSelection(records, [
      'bloodPressure',
      'steps',
      'workouts',
      'sleep',
      'heartRate',
      'bodyMass',
    ]),
  async 'a record of the same kind is added'(records) {
    for (const { view } of recordViews) {
      const { id, appointment } = viewFixtures[view]!.source!;
      if (appointment) continue;
      const row = (await records.get('health_observation', id))!;
      await records.put('health_observation', { ...row, id: 'added-' + id });
    }
  },
  'another record is edited': records =>
    records.put('health_observation', {
      ...syntheticObservation,
      value: { kind: 'quantity', amount: 99, unit: 'count/min' },
    }),
  async 'a nearer visit is added'(records) {
    const visit = (await records.get('appointment', 'visit-1'))!;
    const at = viewClock.getTime() + hour;
    await records.put('appointment', {
      ...visit,
      id: 'visit-0',
      effectiveAt: new Date(at).toISOString(),
      endsAt: new Date(at + hour).toISOString(),
      calendarEventIdentifier: 'synthetic-calendar-0',
    });
  },
  async 'more than a day passes'() {
    jest.setSystemTime(new Date(viewClock.getTime() + 26 * hour));
  },
};

test.each(
  kinds.flatMap(kind =>
    Object.keys(changes).map(change => [change, kind] as const),
  ),
)(
  'every source opens with the records its answer used when %s: %s',
  async (change, kind) => {
    const conversation = await viewConversation(kind);
    try {
      const app = await conversation.launch();
      const pressed = [];
      for (const step of recordViews) {
        await app.askView(step);
        const [cited] = app.shown().at(-1)!.citations!;
        const opened = await app.press(cited!);
        expect(opened).toContain('personal_record');
        pressed.push({ ...step, cited: cited!, opened });
      }
      await changes[change]!(conversation.records);
      for (const { view, cited, opened } of pressed)
        expect({ view, opened: await app.press(cited) }).toEqual({
          view,
          opened,
        });
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
  60_000,
);

test.each(kinds)(
  'an edited record closes its source as changed: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    try {
      const app = await conversation.launch();
      const cited = [];
      for (const step of recordViews) {
        await app.askView(step);
        cited.push(app.shown().at(-1)!.citations![0]!);
      }
      const edited = new Set<string>();
      for (const { view } of recordViews) {
        const { id } = viewFixtures[view]!.source!;
        // Some views share a record, and a second edit would not change it.
        if (!edited.has(id)) await conversation.changeView(view, 'edit');
        edited.add(id);
      }
      for (const [index, { view }] of recordViews.entries())
        expect({ view, opened: await app.press(cited[index]!) }).toEqual({
          view,
          opened: 'changed',
        });
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
  60_000,
);
