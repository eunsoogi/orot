import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import { unrelatedChanges } from '../testSupport/unrelatedRecordChanges';
import { recordViews, viewFixtures } from '../testSupport/viewAnswerRecords';
import { pairRows } from '../../../../test-support/pairRows';

afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];
test.each(pairRows(Object.keys(unrelatedChanges), kinds))(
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
      await unrelatedChanges[change]!(conversation.records);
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
