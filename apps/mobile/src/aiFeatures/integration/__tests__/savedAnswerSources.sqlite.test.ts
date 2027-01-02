import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/deviceKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { sourcesOpen } from '../testSupport/sourcesOpen';
import { storeCalendarAccess } from '../../../storage/calendarAccessRecord';
import {
  newestTurn,
  reopenedConversation,
} from '../testSupport/reopenedConversation';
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
const steps = [
  ...recordViews,
  ...Object.entries(earlierResultViews).map(([view, { tool }]) => ({
    view,
    tool,
  })),
  // Records that no Overview figure shows: the lock holds for them too.
  { view: 'health_overview', tool: 'local-personal-records' },
];

test.each(
  kinds.flatMap(kind =>
    steps.map(({ view, tool }) => [view, kind, tool] as const),
  ),
)(
  'after a restart the source of a saved answer opens on the same content, and reads nothing while locked: %s, %s',
  async (view, kind, tool) => {
    const conversation = await viewConversation(kind, {
      earlierResults: Object.hasOwn(earlierResultViews, view),
    });
    const { device } = conversation;
    try {
      const first = await conversation.launch();
      expect((await first.askView({ tool, view })).read).toBe(true);
      expect(first.session().error).toBe('');
      const before = await first.press(first.shown().at(-1)!.citations![0]!);
      expect(before).toContain('sourceKind');
      const turn = newestTurn(first);

      const { app, open, press } = await reopenedConversation(
        conversation,
        first,
        [turn],
      );
      const shown = JSON.stringify(app.shown());
      expect(await press(turn)).toBe(before);
      const { reference } = await open(turn);
      for (let locks = 0; locks < 2; locks++) {
        device.lock();
        const statements = jest.spyOn(DatabaseSync.prototype, 'prepare');
        expect(await press(turn)).toBe('unavailable');
        expect(statements).not.toHaveBeenCalled();
        statements.mockRestore();
        device.unlock();
        expect(await press(turn)).toBe(before);
      }
      expect(JSON.stringify(app.shown())).toBe(shown);
      // Showing it to the person does not let a model use it.
      expect(await sourcesOpen(app.registry, [reference], signal)).toBe(false);
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);

test.each(kinds)(
  'a saved calendar source opens after the calendar permission is withdrawn: %s',
  async kind => {
    const conversation = await viewConversation(kind);
    try {
      await storeCalendarAccess(conversation.database, 'fullAccess');
      const first = await conversation.launch();
      const view = 'next_appointment';
      await first.askView({ tool: 'local-personal-records', view });
      const before = await first.press(first.shown().at(-1)!.citations![0]!);
      expect(before).toContain('synthetic-calendar');
      const turn = newestTurn(first);
      const { app, press } = await reopenedConversation(conversation, first, [
        turn,
      ]);
      await storeCalendarAccess(conversation.database, 'denied');
      expect(await press(turn)).toBe(before);
      app.store.dispose();
    } finally {
      await conversation.close();
    }
  },
);
