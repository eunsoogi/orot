import {
  recordStartupTimeline,
  type StartupTimelineScenario,
} from '../test-support/startupSavedReportTimeline';
import { revealIndex } from '../test-support/startupTimelineObservers';
import { startupSplashCeilingMs } from '../src/appEntry/StartupOverviewCanonicalEntry';

jest.setTimeout(60_000);

/** One host start over the same synthetic archive. Each start needs its own
 * modules, because the record belongs to a process and is kept once. */
async function start(record: StartupTimelineScenario['record']) {
  const timeline = await recordStartupTimeline({
    name: `startup-record-${record}`,
    seed: 'possibility',
    startupPossibilityMs: 400,
    record,
  });
  try {
    await timeline.settle(startupSplashCeilingMs + 10_000);
  } finally {
    await timeline.finish();
  }
  const reveal = revealIndex(timeline.events);
  return {
    receipts: timeline.receipts.map(
      receipt => JSON.parse(receipt) as { stage: string; elapsedMs: number },
    ),
    // Everything up to the first moment at which the thread is free.
    untilUsable: timeline.events
      .slice(
        0,
        timeline.events.findIndex(
          ({ event }, index) => index > reveal && event === 'thread free',
        ) + 1,
      )
      .map(({ event }) => event),
  };
}

test('the first display and first usable come at the same step of the start with and without the record', async () => {
  const kept = await start('kept');
  // The kept record has ended, so this start of the same modules writes none.
  const none = await start('none');
  expect(none.receipts).toEqual([]);
  expect(kept.untilUsable.at(-1)).toBe('thread free');
  expect(kept.untilUsable).toEqual(none.untilUsable);

  const stages = kept.receipts.map(({ stage }) => stage);
  expect(stages.filter(stage => stage === 'reveal')).toHaveLength(1);
  // JavaScript answers after the first display, exactly once.
  expect(stages.filter(stage => stage === 'answer')).toHaveLength(1);
  expect(stages.indexOf('answer')).toBeGreaterThan(stages.indexOf('reveal'));
  for (const { elapsedMs } of kept.receipts)
    expect(elapsedMs).toBeGreaterThan(0);
});
