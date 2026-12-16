import { useLayoutEffect } from 'react';
import * as splashScreen from '../src/appEntry/StartupLoadingScreen';
import * as reports from '../src/routes/overview/OverviewReportNavigation';
import * as artifactWidget from '../src/routes/overview/OverviewArtifactWidget';
import * as possibilityRead from '../src/generatedReports/readLatestOwnedPossibility';

/** `task` numbers the synchronous JavaScript run that logged the event:
 * events of one run share it, so no frame can be drawn between them. */
export type TimelineEvent = { at: number; event: string; task: number };
export type Card = 'possibility' | 'daily' | 'visit';
type Restorable = { mockRestore(): void };
export type SavedReadDelays = {
  /** Delay (ms) of the first saved Possibility read, during startup. */
  readonly startupPossibilityMs?: number;
  /** The first (startup) saved Possibility read fails. */
  readonly failStartup?: 'possibility';
  /** Delay (ms) of each later Possibility read, after first display. */
  readonly livePossibilityMs?: number;
};

export const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
const normalize = (state: string) =>
  state === 'settled' || state === 'ready' ? 'shown' : state;
const cardName: Record<string, Card | undefined> = {
  'daily-report': 'daily',
  'visit-questions': 'visit',
};

/** Labels and elapsed milliseconds only; no report text or health value. */
export function createTimelineLog(now: () => number) {
  const origin = now();
  const events: TimelineEvent[] = [];
  let task = 0;
  let closing = false;
  const log = (event: string) => {
    events.push({ at: Math.round(now() - origin), event, task });
    if (closing) return;
    // The run ends at the next microtask checkpoint; later events are new.
    closing = true;
    queueMicrotask(() => {
      task += 1;
      closing = false;
    });
  };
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
    reports,
    'OverviewReportLauncher',
    (props: React.ComponentProps<typeof reports.OverviewReportLauncher>) => {
      const state =
        props.receipt === 'verified-empty'
          ? 'empty'
          : props.receipt === 'unavailable'
            ? 'error'
            : props.receipt === 'ready'
              ? 'shown'
              : 'loading';
      return `card possibility ${phase(props.startupPreview)} ${state}`;
    },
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

/** Record (and optionally slow or fail) the saved Possibility reads. The
 * first read is the startup read. */
export function observeSavedReads(
  log: (event: string) => void,
  delays: SavedReadDelays,
) {
  let reads = 0;
  // Capture the actual read before the spy replaces it.
  const actual = possibilityRead.readLatestOwnedPossibility;
  return [
    jest
      .spyOn(possibilityRead, 'readLatestOwnedPossibility')
      .mockImplementation(async (...args) => {
        const first = reads++ === 0;
        log('possibility saved read started');
        try {
          await wait(
            first ? delays.startupPossibilityMs : delays.livePossibilityMs,
          );
          if (first && delays.failStartup === 'possibility')
            throw new Error('Synthetic saved read failure');
          return await actual(...args);
        } finally {
          log('possibility saved read completed');
        }
      }),
  ];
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
