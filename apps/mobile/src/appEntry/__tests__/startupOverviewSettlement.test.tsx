import { act, render, screen } from '@testing-library/react-native';
import { useLayoutEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  createStartupOverviewSettlement,
  StartupOverviewSettlementContext,
  type StartupOverviewFrame,
  useStartupOverviewSettlement,
  useStartupOverviewSplash,
} from '../startupOverviewSettlement';

const populated: StartupOverviewFrame = {
  selection: {
    state: 'resolved',
    expects: new Set(['workoutHeart', 'possibility']),
  },
  groups: {
    nextVisit: 'ready',
    savedVisitQuestions: 'ready',
    dailySummary: 'ready',
    ordinary: 'ready',
    workoutHeart: 'ready',
    possibility: 'verified-empty',
  },
};

/** The app passes no minimum time: only the settlement holds the splash. */
function Fixture({
  frame,
  target = 'overview',
}: {
  frame: StartupOverviewFrame;
  target?: 'overview' | 'link' | 'recovery' | 'onboarding';
}) {
  const [coordinator] = useState(createStartupOverviewSettlement);
  const holding = useStartupOverviewSplash(
    target === 'onboarding' ? undefined : coordinator,
    false,
  );
  useLayoutEffect(() => {
    if (target === 'link' || target === 'recovery') coordinator.bypass();
  }, [target, coordinator]);
  return (
    <StartupOverviewSettlementContext.Provider value={coordinator}>
      {target === 'overview' && <RouteCommit frame={frame} />}
      <Text>{holding ? 'startup-splash' : target}</Text>
    </StartupOverviewSettlementContext.Provider>
  );
}

function RouteCommit({ frame }: { frame: StartupOverviewFrame }) {
  const owner = useStartupOverviewSettlement();
  useLayoutEffect(() => {
    const lease = owner?.claim();
    lease?.commit(frame);
    return () => lease?.retire();
  }, [owner, frame]);
  return null;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
const advance = (ms: number) => act(() => jest.advanceTimersByTime(ms));

test.each([
  'workoutHeart',
  'possibility',
  'ordinary',
  'dailySummary',
  'nextVisit',
  'savedVisitQuestions',
] as const)(
  'a selected or required %s receipt keeps the splash however long it takes, then reveals on commit, not a timer',
  async group => {
    const frame = { ...populated, groups: { ...populated.groups } };
    delete frame.groups[group];
    const view = await render(<Fixture frame={frame} />);
    await advance(4500);
    expect(screen.getByText('startup-splash')).toBeVisible();
    await view.rerender(<Fixture frame={populated} />);
    expect(screen.getByText('overview')).toBeVisible();
  },
);

test('explicit unavailable selection unblocks only after actionable states are committed', async () => {
  const unavailable: StartupOverviewFrame = {
    selection: { state: 'unavailable', expects: new Set(['possibility']) },
    groups: {
      nextVisit: 'verified-empty',
      savedVisitQuestions: 'verified-empty',
      dailySummary: 'unavailable',
      ordinary: 'unavailable',
    },
  };
  const emptyUnknown: StartupOverviewFrame = {
    ...unavailable,
    selection: { state: 'pending' },
  };
  const view = await render(<Fixture frame={emptyUnknown} />);
  await advance(2000);
  expect(screen.getByText('startup-splash')).toBeVisible();
  await view.rerender(<Fixture frame={unavailable} />);
  expect(screen.getByText('startup-splash')).toBeVisible();
  await view.rerender(
    <Fixture
      frame={{
        ...unavailable,
        groups: { ...unavailable.groups, possibility: 'unavailable' },
      }}
    />,
  );
  expect(screen.getByText('overview')).toBeVisible();
});

test('an unavailable selection waits for the ordinary area to display its error', () => {
  const coordinator = createStartupOverviewSettlement();
  const lease = coordinator.claim();
  // All required and selected groups have committed; the ordinary receipt
  // must specifically be an error before the unavailable selection can settle.
  const frame: StartupOverviewFrame = {
    ...populated,
    selection: {
      state: 'unavailable',
      expects: new Set(['workoutHeart', 'possibility']),
    },
  };
  for (const ordinary of ['ready', 'verified-empty'] as const) {
    lease?.commit({ ...frame, groups: { ...frame.groups, ordinary } });
    expect(coordinator.getSnapshot()).toBe('waiting');
  }
  lease?.commit({
    ...frame,
    groups: { ...frame.groups, ordinary: 'unavailable' },
  });
  expect(coordinator.getSnapshot()).toBe('settled');
});

test.each(['link', 'recovery', 'onboarding'] as const)(
  '%s does not require mounting or waiting on a stock Overview reporter',
  async target => {
    await render(<Fixture frame={populated} target={target} />);
    expect(screen.getByText(target)).toBeVisible();
  },
);

test('route replacement retires the old receipt even before another route mounts', () => {
  const coordinator = createStartupOverviewSettlement();
  const first = coordinator.claim();
  expect(first).toBeDefined();
  expect(coordinator.claim()).toBeUndefined();
  first?.retire();
  const next = coordinator.claim();
  first?.commit(populated);
  expect(coordinator.getSnapshot()).toBe('waiting');
  next?.commit(populated);
  expect(coordinator.getSnapshot()).toBe('settled');
  expect(coordinator.claim()).toBeUndefined();
});

test('only a confirmed selection can skip every optional group', async () => {
  const frame: StartupOverviewFrame = {
    selection: { state: 'resolved', expects: new Set() },
    groups: {
      nextVisit: 'verified-empty',
      savedVisitQuestions: 'verified-empty',
      dailySummary: 'verified-empty',
      ordinary: 'verified-empty',
    },
  };
  await render(<Fixture frame={frame} />);
  expect(screen.getByText('overview')).toBeVisible();
});
