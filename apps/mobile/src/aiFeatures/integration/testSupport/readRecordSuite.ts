// First: it replaces native modules before anything loads them.
import { continueButton, healthLookupApp } from './healthLookupApp';
import { act } from '@testing-library/react-native';
import {
  installEarlierToolPeriodInserts,
  installedToolPeriodInserts,
} from '../../../storage/testSupport/earlierToolPeriodInserts';
import type { SelectableModel } from './closedAnswerRoutes';
import { lookupRecords, lookupTopics } from './healthLookupRecords';

type Topic = (typeof lookupTopics)[number];

/** A question stopped after its lookup, then a record that the lookup would
 * have read. Returns what the model gets with the next question. */
async function nextRequest(
  model: SelectableModel,
  topic: Topic,
  more: { earlierBuild?: boolean; erased?: boolean } = {},
) {
  const f = await healthLookupApp(model, { topic });
  try {
    await lookupRecords[topic].found(f);
    const ended = await f.launch();
    await f.askAndStop(ended);
    ended.store.dispose();
    await f.restart(more.earlierBuild);
    expect(await installedToolPeriodInserts(f.db)).toEqual([]);
    const unchanged = await f.launch();
    expect(await f.ready(unchanged)).toBe(true);
    unchanged.store.dispose();
    // The earlier build erased the saved call here.
    if (more.erased) await installEarlierToolPeriodInserts(f.db);
    await lookupRecords[topic].added(f);
    expect(await f.count('conversation_tool_periods')).toBe(
      more.erased ? 0 : 1,
    );

    const app = await f.launch();
    expect(await f.ready(app)).toBe(false);
    const view = await f.show(app);
    expect(continueButton()).toBeNull();
    const from = f.bodies.length;
    await act(() => app.ask('고마워요. 다음 질문이에요.'));
    expect(continueButton()).toBeNull();
    const sent = f.sentSince(from);
    await view.unmount();
    app.store.dispose();
    return sent;
  } finally {
    f.close();
  }
}

export function refusesAfterReadRecord(models: readonly SelectableModel[]) {
  test.each(
    models.flatMap(model => lookupTopics.map(topic => [model, topic] as const)),
  )(
    '%s gets no saved %s lookup that a new record outdated',
    async (model, topic) => {
      const before = await nextRequest(model, topic, { erased: true });
      expect(before).toHaveLength(1);
      expect(await nextRequest(model, topic)).toEqual(before);
      expect(await nextRequest(model, topic, { earlierBuild: true })).toEqual(
        before,
      );
    },
    60_000,
  );
}
