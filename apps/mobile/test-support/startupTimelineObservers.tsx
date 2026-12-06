import { useLayoutEffect } from 'react';
import * as splashScreen from '../src/appEntry/StartupLoadingScreen';
import * as possibilityCard from '../src/routes/overview/OverviewPossibilityArtifact';
import * as artifactWidget from '../src/routes/overview/OverviewArtifactWidget';
import * as possibilityRead from '../src/generatedReports/readLatestOwnedPossibility';
import * as summaryRead from '../src/routes/overview/overviewHealthSummaryRead';
import type {
  CalendarAccessState,
  CalendarBridge,
} from '../src/calendar/types';

export type TimelineEvent = { at: number; event: string };
export type Card = 'summary' | 'possibility' | 'daily' | 'visit';
type Restorable = { mockRestore(): void };
export type SavedReadDelays = {
  /** Delay (ms) of the first saved read of each card, during startup. */
  readonly startupSummaryMs?: number;
  readonly startupPossibilityMs?: number;
  /** The first (startup) saved read of this card fails. */
  readonly failStartup?: 'summary' | 'possibility';
  /** Delay (ms) of the live Summary storage open and of each later
   * Possibility read, after first display. */
  readonly liveSummaryOpenMs?: number;
  readonly livePossibilityMs?: number;
};

export const wait = (ms = 0) =>
  new Promise(resolve => setTimeout(resolve, ms));
const normalize = (state: string) =>
  state === 'settled' || state === 'ready' ? 'shown' : state;
const cardName: Record<string, Card | undefined> = {
  'health-summary': 'summary',
  'daily-report': 'daily',
  'visit-questions': 'visit',
};

/** Labels and elapsed milliseconds only; no report text or health value. */
export function createTimelineLog(now: () => number) {
  const origin = now();
  const events: TimelineEvent[] = [];
  const log = (event: string) =>
    events.push({ at: Math.round(now() - origin), event });
  return { events, log };
}

/** Record each commit of the splash and of the At a Glance saved cards. */
export function observeStartupScreens(log: (event: string) => void) {
  const spies: Restorable[] = [];
  const observe = <M extends object, K extends keyof M>(
    module: M,
    key: K,
    label: (props: never) => string | undefined,
  ) => {
    const Original = module[key] as unknown as (props: object) => never;
    spies.push(
      jest.spyOn(module, key as never).mockImplementation(((props: never) => {
        const name = label(props);
        useLayoutEffect(() => {
          if (!name) return;
          log(name + ' shown');
          return () => log(name + ' hidden');
        }, [name]);
        return <Original {...(props as object)} />;
      }) as never),
    );
  };
  const phase = (displayOnly?: boolean) => (displayOnly ? 'startup' : 'live');
  observe(splashScreen, 'StartupLoadingScreen', () => 'splash');
  observe(
    possibilityCard,
    'OverviewPossibilityArtifact',
    (props: { displayOnly?: boolean; artifact: { state: string } }) =>
      `card possibility ${phase(props.displayOnly)} ${normalize(props.artifact.state)}`,
  );
  observe(
    artifactWidget,
    'OverviewArtifactWidget',
    (props: {
      intent: string;
      displayOnly?: boolean;
      state: { status: string };
    }) => {
      const card = cardName[props.intent];
      return card
        ? `card ${card} ${phase(props.displayOnly)} ${normalize(props.state.status)}`
        : undefined;
    },
  );
  return spies;
}

/** Record (and optionally slow or fail) the saved Summary and Possibility
 * reads. The first read of each card is the startup read. */
export function observeSavedReads(
  log: (event: string) => void,
  delays: SavedReadDelays,
) {
  const reads = { summary: 0, possibility: 0 };
  const slowRead =
    <A extends unknown[], R>(
      card: 'summary' | 'possibility',
      actual: (...args: A) => Promise<R>,
    ) =>
    async (...args: A) => {
      const first = reads[card]++ === 0;
      log(`${card} saved read started`);
      try {
        await wait(
          first
            ? card === 'summary'
              ? delays.startupSummaryMs
              : delays.startupPossibilityMs
            : card === 'possibility'
              ? delays.livePossibilityMs
              : 0,
        );
        if (first && delays.failStartup === card)
          throw new Error('Synthetic saved read failure');
        return await actual(...args);
      } finally {
        log(`${card} saved read completed`);
      }
    };
  // Capture the actual reads before the spies replace them.
  const summary = slowRead('summary', summaryRead.readOverviewHealthSummary);
  const possibility = slowRead(
    'possibility',
    possibilityRead.readLatestOwnedPossibility,
  );
  const open = summaryRead.openOverviewHealthSummaryStorage;
  return [
    jest
      .spyOn(summaryRead, 'readOverviewHealthSummary')
      .mockImplementation(summary),
    jest
      .spyOn(possibilityRead, 'readLatestOwnedPossibility')
      .mockImplementation(possibility),
    jest
      .spyOn(summaryRead, 'openOverviewHealthSummaryStorage')
      .mockImplementation(async (...args) => {
        await wait(delays.liveSummaryOpenMs);
        return open(...args);
      }),
  ];
}

/** A synthetic EventKit bridge with this access and no events. */
export function syntheticCalendarBridge(
  access: CalendarAccessState,
  log: (event: string) => void,
): CalendarBridge {
  const upcoming = async () => ({ access, events: [] });
  return {
    readEventSourceState: async () => {
      log('calendar access status read');
      return { access, generation: 'synthetic-generation' };
    },
    listUpcomingEvents: async () => {
      log('calendar sync read');
      return upcoming();
    },
    requestAccessAndListUpcomingEvents: upcoming,
    findEvent: async () => ({ access, event: null }),
    addEventStoreListener: () => ({ remove: () => {} }),
  };
}

/** The splash hides for the last time: the first display is revealed. */
export function revealIndex(events: readonly { event: string }[]) {
  return events.map(({ event }) => event).lastIndexOf('splash hidden');
}

/** Each committed state of a card after the given event index (by default
 * the reveal of the first display). */
export function statesAfter(
  events: readonly { event: string }[],
  card: Card,
  from = revealIndex(events),
) {
  const pattern = new RegExp(`^card ${card} (startup|live) (\\w+) shown$`);
  return events
    .slice(from + 1)
    .map(({ event }) => pattern.exec(event)?.[2])
    .filter((state): state is string => state !== undefined);
}
