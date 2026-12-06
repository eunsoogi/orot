import { recordStartupTimeline } from '../test-support/startupSavedReportTimeline';
import {
  revealIndex,
  statesAfter,
} from '../test-support/startupTimelineObservers';

/** Saved Visit Questions built on Calendar show only with calendar access.
 * The launch observes access before the first display reads, so the first
 * display already applies it: nothing is hidden at first display, and the
 * later access observation never sends a shown card back to loading. A real
 * withdrawal still replaces the card, and its body never shows again. */
async function launch(name: string, calendar: 'fullAccess' | 'denied') {
  const timeline = await recordStartupTimeline({
    name,
    seed: 'possibility',
    visit: { calendarBuilt: true, startupMs: 300 },
    calendar,
  });
  await timeline.settle();
  return timeline;
}

/** The last state each card committed before the splash hid. */
function firstDisplay(events: readonly { event: string }[], card: string) {
  const pattern = new RegExp(`^card ${card} (startup|live) (\\w+) shown$`);
  return events
    .slice(0, revealIndex(events))
    .map(({ event }) => pattern.exec(event)?.[2])
    .filter(Boolean)
    .at(-1);
}

jest.setTimeout(60_000);

test('calendar-built Visit Questions show at first display and never return to loading', async () => {
  const timeline = await launch('calendar-built-visit-full-access', 'fullAccess');
  await timeline.finish();
  const { events } = timeline;
  // (a) The first display shows the saved questions, not a hidden card.
  expect(firstDisplay(events, 'visit')).toBe('shown');
  // (b) The access observation after the reveal changes nothing on screen.
  expect(statesAfter(events, 'visit')).not.toContain('loading');
  expect(statesAfter(events, 'visit')).not.toContain('empty');
  expect(statesAfter(events, 'daily')).not.toContain('loading');
  expect(statesAfter(events, 'possibility')).not.toContain('loading');
});

test('withdrawn calendar access hides calendar-built questions from first display on', async () => {
  const timeline = await launch('calendar-built-visit-denied', 'denied');
  await timeline.finish();
  const { events } = timeline;
  expect(firstDisplay(events, 'visit')).not.toBe('shown');
  expect(statesAfter(events, 'visit')).not.toContain('shown');
  expect(statesAfter(events, 'visit')).not.toContain('loading');
});

test('a withdrawal after first display replaces the questions and never shows them again', async () => {
  const timeline = await launch('calendar-built-visit-withdrawn', 'fullAccess');
  try {
    await timeline.withdrawCalendarAccess();
  } finally {
    await timeline.finish();
  }
  const { events } = timeline;
  expect(firstDisplay(events, 'visit')).toBe('shown');
  const withdrawn = events.findIndex(
    e => e.event === 'calendar access withdrawn',
  );
  const after = statesAfter(events, 'visit', withdrawn);
  expect(after.length).toBeGreaterThan(0);
  expect(after).not.toContain('shown');
  expect(after.at(-1)).not.toBe('loading');
});
