import {
  recordStartupTimeline,
  type StartupTimelineScenario,
} from '../test-support/startupSavedReportTimeline';
import {
  revealIndex,
  statesAfter as statesAfterReveal,
} from '../test-support/startupTimelineObservers';
import { startupSplashCeilingMs } from '../src/appEntry/StartupOverviewCanonicalEntry';

/** On an ordinary cold launch the splash stays until the At a Glance saved
 * report cards show their first result (shown, verified empty or error),
 * however slow the saved read. After that first display, the live widgets
 * read again, possibly from another conversation; until their own result
 * settles the first display stays, never an initial loading state. */
async function startup(scenario: StartupTimelineScenario) {
  const timeline = await recordStartupTimeline(scenario);
  try {
    await timeline.settle(startupSplashCeilingMs + 10_000);
  } finally {
    await timeline.finish();
  }
  const { events } = timeline;
  const at = (event: string) => events.findIndex(e => e.event === event);
  const reveal = revealIndex(events);
  return { events, at, reveal };
}

/** The first display, and no initial loading state after it. */
function expectRevealedWithout(
  events: readonly { event: string; task: number }[],
  reveal: number,
  first: { summary: string; possibility: string },
) {
  // The appearance splash hands over to the At a Glance splash within one
  // synchronous commit, so no frame shows the scene before the reveal.
  events.slice(0, reveal).forEach((event, index) => {
    if (event.event !== 'splash hidden') return;
    const next = events
      .slice(index + 1)
      .find(({ event: name }) => name.startsWith('splash '));
    expect(next).toMatchObject({ event: 'splash shown', task: event.task });
  });
  for (const card of ['summary', 'possibility'] as const) {
    // Each card committed its first display before the splash hid.
    const before = events
      .slice(0, reveal)
      .map(({ event }) => event)
      .filter(event => event.startsWith(`card ${card} startup `));
    expect(before.at(-1)).toBe(`card ${card} startup ${first[card]} shown`);
    expect(statesAfterReveal(events, card)).not.toContain('loading');
  }
  expect(statesAfterReveal(events, 'daily')).not.toContain('loading');
}

jest.setTimeout(60_000);

test('a slow saved Summary read keeps the splash, and the live widget never shows loading after it', async () => {
  const { events, at, reveal } = await startup({
    name: 'slow-saved-summary',
    seed: 'summary',
    startupSummaryMs: 1_500,
    liveSummaryOpenMs: 300,
  });
  expect(at('summary saved read completed')).toBeLessThan(reveal);
  expectRevealedWithout(events, reveal, {
    summary: 'shown',
    possibility: 'empty',
  });
  // The shown Summary is never replaced by a provisional empty state either.
  expect(statesAfterReveal(events, 'summary')).toEqual(['shown']);
});

test('a slow saved Possibility read from another conversation stays shown while the live widget reads again', async () => {
  const { events, at, reveal } = await startup({
    name: 'slow-saved-possibility-other-conversation',
    seed: 'possibility',
    liveModelId: 'synthetic-live-model',
    startupPossibilityMs: 1_500,
    livePossibilityMs: 500,
  });
  expect(at('possibility saved read completed')).toBeLessThan(reveal);
  expectRevealedWithout(events, reveal, {
    summary: 'empty',
    possibility: 'shown',
  });
  expect(statesAfterReveal(events, 'possibility').at(-1)).toBe('shown');
});

test('a verified empty archive releases the splash and stays empty without loading', async () => {
  const { events, reveal } = await startup({
    name: 'empty-archive',
    seed: 'no conversation',
    livePossibilityMs: 300,
    liveSummaryOpenMs: 300,
  });
  expectRevealedWithout(events, reveal, {
    summary: 'empty',
    possibility: 'empty',
  });
  expect(statesAfterReveal(events, 'summary').at(-1)).toBe('empty');
  expect(statesAfterReveal(events, 'possibility').at(-1)).toBe('empty');
});

test('a failed saved Summary read releases the splash with its error and recovers without loading', async () => {
  const { events, reveal } = await startup({
    name: 'failed-saved-summary',
    seed: 'summary',
    failStartup: 'summary',
    liveSummaryOpenMs: 300,
  });
  expectRevealedWithout(events, reveal, {
    summary: 'error',
    possibility: 'empty',
  });
  // The live widget reads again and shows the saved Summary.
  expect(statesAfterReveal(events, 'summary').at(-1)).toBe('shown');
});

test('a live re-read after first display keeps the displayed reports', async () => {
  const { events, at, reveal } = await startup({
    name: 'live-reread-after-display',
    seed: 'possibility',
    liveModelId: 'synthetic-live-model',
    livePossibilityMs: 800,
    liveSummaryOpenMs: 300,
  });
  // The live re-read starts only after the first display.
  const reread = events.findIndex(
    (e, index) =>
      index > reveal && e.event === 'possibility saved read started',
  );
  expect(reread).toBeGreaterThan(reveal);
  expect(at('live conversation attach started')).toBeGreaterThan(reveal);
  expectRevealedWithout(events, reveal, {
    summary: 'empty',
    possibility: 'shown',
  });
  expect(statesAfterReveal(events, 'possibility')).toEqual(['shown']);
});

test('a saved read that outlasts the ceiling releases the splash, and its late result shows without loading', async () => {
  const { events, at, reveal } = await startup({
    name: 'startup-past-ceiling',
    seed: 'possibility',
    startupPossibilityMs: startupSplashCeilingMs + 1_000,
    liveSummaryOpenMs: 300,
  });
  // The ceiling, not the read, released the splash.
  expect(reveal).toBeLessThan(at('possibility saved read completed'));
  expect(events[reveal]!.at).toBeGreaterThanOrEqual(startupSplashCeilingMs);
  // Live widgets activate only once the first display settles.
  expect(at('live conversation attach started')).toBeGreaterThan(
    at('possibility saved read completed'),
  );
  const late = events
    .slice(at('possibility saved read completed'))
    .map(({ event }) => event);
  expect(late).not.toContainEqual(expect.stringMatching(/ loading shown$/));
  expect(statesAfterReveal(events, 'possibility').at(-1)).toBe('shown');
});
