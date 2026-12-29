// First: it replaces native modules before anything loads them.
import {
  continueButton,
  healthLookupApp,
} from '../testSupport/healthLookupApp';
import {
  lookupRecords,
  lookupTopics,
} from '../testSupport/healthLookupRecords';

test.each(
  lookupTopics.flatMap(topic =>
    (['edited', 'deleted'] as const).map(change => [topic, change] as const),
  ),
)(
  'a %s record that is %s erases the saved lookup and ends Continue',
  async (topic, change) => {
    const f = await healthLookupApp('claude', { topic });
    try {
      await lookupRecords[topic].found(f);
      const ended = await f.launch();
      await f.askAndStop(ended);
      ended.store.dispose();
      await f.restart();
      expect(await f.count('conversation_tool_events')).toBe(1);

      await lookupRecords[topic][change](f);
      for (const table of [
        'conversation_tool_events',
        'conversation_tool_lineage',
        'conversation_tool_periods',
      ])
        expect(await f.count(table)).toBe(0);
      const app = await f.launch();
      expect(await f.ready(app)).toBe(false);
      const view = await f.show(app);
      expect(continueButton()).toBeNull();
      await view.unmount();
      app.store.dispose();
    } finally {
      f.close();
    }
  },
  30_000,
);
