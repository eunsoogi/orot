import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { sourcesOpen } from '../testSupport/sourcesOpen';
import type { FileTurnModel } from '../testSupport/selectedFileTurnModels';
import { viewConversation } from '../testSupport/viewAnswerFixture';
import {
  earlierResultViews,
  recordViews,
} from '../testSupport/viewAnswerRecords';

const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: { prototype: { prepare(sql: string): unknown } };
};
afterEach(() => jest.restoreAllMocks());

const kinds: readonly FileTurnModel[] = [
  'on-device',
  'cloud without documents',
];

const signal = new AbortController().signal;
const earlier = Object.entries(earlierResultViews).map(([view, { tool }]) => ({
  view,
  tool,
}));
const cases = kinds.flatMap(kind =>
  [...recordViews, ...earlier].map(
    step => [step.view, kind, step.tool] as const,
  ),
);

test.each(cases)(
  'the source of an answer from %s opens on the same content after every lock: %s',
  async (view, kind, tool) => {
    const conversation = await viewConversation(kind, {
      earlierResults: Object.hasOwn(earlierResultViews, view),
    });
    const { device } = conversation;
    try {
      const app = await conversation.launch();
      const { read } = await app.askView({ tool, view });
      expect(read).toBe(true);
      expect(app.session().error).toBe('');
      const [cited] = app.shown().at(-1)!.citations!;
      const opened = await app.press(cited!);
      expect(opened).toContain('sourceKind');
      device.leave();
      device.comeBack();
      expect(await app.press(cited!)).toBe(opened);
      await app.askView();
      expect(app.session().error).toBe('');
      expect(await app.press(cited!)).toBe(opened);

      const shown = JSON.stringify(app.shown());
      for (let locks = 0; locks < 2; locks++) {
        device.lock();
        const statements = jest.spyOn(DatabaseSync.prototype, 'prepare');
        expect(await app.press(cited!)).toBe('unavailable');
        expect(statements).not.toHaveBeenCalled();
        statements.mockRestore();
        device.unlock();
        expect(await app.press(cited!)).toBe(opened);
      }
      expect(JSON.stringify(app.shown())).toBe(shown);
      // Showing it to the person does not let a model use it again.
      expect(await sourcesOpen(app.registry, [cited!], signal)).toBe(false);

      await conversation.changeView(view, 'delete');
      expect(await app.press(cited!)).toBe('missing');
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
